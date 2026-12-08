# SQLite persistence RFC

- RFC ID / status / requester / issue: `RFC-SQLITE-001` / `DRAFT` / Codex backend workstream / unblock `ARCH-05` and the first persistent editing slice
- Integration owner / approver / decision date: Repository coordinator / integration owner / pending
- Affected owners and reserved paths: Persistence and Go backend owners; proposed implementation paths are `internal/store/**` and the dependency declaration in `go.mod`; this RFC changes only this coordination document. The integration owner must reserve and review those paths before implementation.
- Current contract and concrete limitation: Go owns canonical project state and append-only Turn history. ADR-0005 requires persistent atomic Turns, revisions, snapshot pointers, idempotency, and crash recovery, but `internal/store/**` is empty and there is no approved SQLite driver, migration, or recovery contract. The current product baseline is `0.2.0` and the clean integration baseline is `origin/main` at `4cf05de`.
- Proposed additive or breaking change: Add a minimal local SQLite store with four application tables (`projects`, `snapshots`, `turns`, and `jobs`), a versioned migration at store schema version 1, WAL-mode single-writer transactions, deterministic snapshot replay, and revision-bound idempotent jobs. This is an additive persistence capability; the exact Go API and dependency still require integration review.
- Compatibility impact and supported old/new versions: Read/write project snapshot schema version 1. Store schema version 1 supports project schema version 1 and rejects unknown project schema versions without mutating the database. Existing in-memory or fixture-only callers remain usable through a store interface. There is no Wails, worker, or frontend protocol change in this RFC.
- Migration path, rollback path, and version bump: Apply migration `0001` from SQLite `user_version=0` to `1` inside a transaction after a verified backup. Migrations are forward-only; rollback restores a verified backup while the application is closed. Increment the store schema version for incompatible database layout changes, the project schema version for incompatible snapshot payload changes, and a transport/protocol version only when a peer can no longer parse the old message. No product version bump is claimed by this design document.
- Affected frontend, Go, worker, persistence, and renderer code: Go persistence (`internal/store/**`) and its callers in `internal/app/**` and `internal/jobs/**` after integration approval. Frontend, Wails generated files, renderer, worker protocol, and shared JSON schemas are unchanged by this RFC. Jobs persist operational state but never become a source of canonical project state.
- Sample fixtures and contract tests: The named fixtures and exact acceptance tests are specified below. They are implementation deliverables; this RFC does not claim that they exist or that any test has passed.
- Security, license, performance, and privacy impact: Recommend the pure-Go `modernc.org/sqlite` driver to avoid CGO and simplify reproducible Windows builds. The driver is published under BSD-3-Clause; SQLite itself is public-domain software. The integration PR must pin a reviewed version and record all transitive license notices before dependency approval. Database access uses parameterized statements, user-profile ACLs, redacted diagnostics, and no credential storage. WAL permits concurrent reads while one writer commits. Performance numbers below are targets for measurement, not achieved results.
- Decision: UNKNOWN pending integration approval

## Scope and design goals

The store is a local durability boundary for the canonical Go project. It must preserve the state needed to reopen a project, show the latest committed edits, replay later Turns, and expose interrupted jobs for retry or discard. A staged operation is not durable project state until its Turn transaction commits.

The minimal design uses SQLite's transactional guarantees and a single application writer per database. The domain reducer remains IO-free and is called through a store/application port; SQL does not interpret Ops or edit project state directly. The initial implementation may write a complete canonical snapshot for every committed Turn. Later compaction can retain a valid full snapshot and replay subsequent Turns without changing the Turn contract.

The store does not persist source media, render caches, credentials, raw SQL supplied by the UI, or arbitrary template code. Source assets remain external and are referenced by canonical project data under the existing provenance rules. A job record describes work against a revision; it never rolls back or replaces user edits.

## Recommended driver and licensing

Recommend `modernc.org/sqlite` at an integration-approved pinned version. It is a pure-Go SQLite implementation, so the Windows build does not require a CGO toolchain or a platform-specific SQLite DLL. That reduces packaging and cross-compilation risk for the Windows-first desktop build and keeps the database engine version in the Go dependency graph.

The principal alternative, `github.com/mattn/go-sqlite3`, is mature and MIT-licensed but requires CGO and a compatible C toolchain for the supported build matrix. It remains a viable fallback if a required SQLite capability is unavailable in the selected pure-Go version. The integration owner must compare the selected driver against the required SQLite version, WAL behavior, backup behavior, cancellation behavior, and Windows file locking before changing the recommendation.

The driver recommendation is a licensing input, not a license approval. Before merging the dependency, record the driver's BSD-3-Clause notice, SQLite's public-domain notice, and the licenses of every transitive module in the repository's release inventory. Do not claim that a bundled application is cleared for distribution until that review is complete. The dependency version and `go.mod` change are intentionally outside this RFC's allowed file scope.

## Migration versions

Use SQLite `PRAGMA user_version` as the store schema version. Each migration runs in a transaction, verifies the current version, applies all DDL and indexes, then sets the next version. There is no down migration; a rollback is a verified database restore.

| Migration | From | To | Contents | Reversible in place |
| --- | ---: | ---: | --- | --- |
| `0001-minimal-store` | 0 | 1 | Create `projects`, `snapshots`, `turns`, and `jobs`; add foreign keys, checks, uniqueness constraints, indexes, and the initial pragmas documented below | No; restore a pre-migration backup |

A future migration must state its data transformation, compatibility with the supported project snapshot version, backup requirement, and rollback procedure in an amended RFC or an integration decision. A fresh database must be created with the same schema and pragmas as a migrated database.

## Minimal schema

The following is the contract shape for the first implementation. Exact Go names and SQL column affinity may be reviewed during implementation, but removing a key or constraint requires an integration decision. Identifiers and canonical JSON are UTF-8. Integer timestamps are Unix microseconds; timeline values and revisions remain signed 64-bit integers. Payloads use canonical, stable JSON bytes so equal state produces equal bytes and a digest.

### `projects`

One row identifies one local project and points to the latest committed canonical state.

| Column | Required constraint / meaning |
| --- | --- |
| `project_id TEXT` | Primary key; non-empty opaque ID generated by Go |
| `schema_version INTEGER` | Positive project snapshot schema version; supported value is `1` |
| `current_revision INTEGER` | `>= 0`; starts at `0` and advances by one per committed Turn |
| `current_snapshot_id TEXT` | Nullable only while creating the initial project; after initialization it points to a snapshot in the same project |
| `created_at_us INTEGER` | Required signed 64-bit UTC timestamp |
| `updated_at_us INTEGER` | Required signed 64-bit UTC timestamp, monotonic for store writes |

Enforce a foreign key from `(project_id, current_snapshot_id)` to the snapshot table and a uniqueness key on `(project_id, snapshot_id)`. The initial project creation inserts the row and initial snapshot in one transaction, then sets the pointer before commit. Deleting a project cascades to its snapshots, Turns, and jobs only through an explicit project-deletion operation; ordinary Turn and job paths never delete a project.

### `snapshots`

A snapshot is a complete canonical project state at one revision. It is the recovery base and the value addressed by the project pointer.

| Column | Required constraint / meaning |
| --- | --- |
| `snapshot_id TEXT` | Primary key; non-empty opaque ID |
| `project_id TEXT` | Required foreign key to `projects` |
| `revision INTEGER` | `>= 0`; unique per project |
| `schema_version INTEGER` | Required project snapshot schema version |
| `payload BLOB` | Required canonical UTF-8 JSON bytes; implementation may use `TEXT` affinity if bytes are preserved exactly |
| `payload_digest TEXT` | Required lowercase SHA-256 hex digest of `payload` |
| `parent_snapshot_id TEXT` | Nullable provenance/compaction link; must refer to the same project when present |
| `created_at_us INTEGER` | Required UTC timestamp |

Enforce `UNIQUE(project_id, revision)`, `UNIQUE(project_id, snapshot_id)`, a positive revision range, and a digest check in Go before insertion. The store must verify the digest before using a snapshot for recovery. The initial v1 path may create one full snapshot per committed Turn; compaction may later remove only snapshots and Turns that are provably covered by a retained valid snapshot and an approved retention policy.

### `turns`

A Turn is the append-only durable record of one validated user, agent, or import mutation.

| Column | Required constraint / meaning |
| --- | --- |
| `turn_id TEXT` | Primary key; globally unique opaque ID |
| `project_id TEXT` | Required foreign key to `projects` |
| `base_revision INTEGER` | `>= 0`; revision read by the caller before applying Ops |
| `result_revision INTEGER` | `base_revision + 1` for a committed Turn |
| `base_snapshot_id TEXT` | Snapshot used to validate the Turn, when known |
| `result_snapshot_id TEXT` | Required foreign key to the resulting snapshot |
| `ops_json BLOB` | Required canonical ordered typed Ops; never arbitrary executable text |
| `request_digest TEXT` | Required digest of the idempotency-relevant request, including project, Turn ID, base revision, Ops, and provenance |
| `provenance_json BLOB` | Required bounded typed provenance, such as user, agent, or import workflow |
| `committed_at_us INTEGER` | Required UTC timestamp |

Enforce `UNIQUE(project_id, result_revision)`, foreign keys for the project and result snapshot, and `result_revision = base_revision + 1`. The implementation must also verify that the result snapshot revision equals `result_revision`, that the Turn's project matches both snapshots, and that the Ops are valid for the base state before the insert. A duplicate `turn_id` with a different request digest is a typed idempotency conflict and cannot overwrite the existing row.

### `jobs`

Jobs are revision-bound operational records. They can be retried or interrupted independently from canonical project state.

| Column | Required constraint / meaning |
| --- | --- |
| `job_id TEXT` | Primary key; opaque logical job ID |
| `project_id TEXT` | Required foreign key to `projects` |
| `logical_key TEXT` | Required idempotency key; unique per project and job kind |
| `kind TEXT` | Required allowlisted job kind, such as `render`, `probe`, or `tts` |
| `source_revision INTEGER` | `>= 0`; canonical revision requested by the job |
| `status TEXT` | Allowlist: `queued`, `running`, `succeeded`, `failed`, `cancelled`, `interrupted` |
| `progress_bp INTEGER` | Integer basis points in `[0,10000]`; no floating-point persistence |
| `cancel_requested INTEGER` | Boolean encoded as `0` or `1` with a check constraint |
| `retry_count INTEGER` | `>= 0`; increments only when a retry is accepted |
| `artifact_digest TEXT` | Nullable digest; required for `succeeded` when an artifact exists |
| `artifact_ref TEXT` | Nullable opaque local artifact reference; never a source-media path or secret |
| `failure_code TEXT` | Nullable typed failure code |
| `failure_message TEXT` | Nullable redacted bounded diagnostic |
| `created_at_us INTEGER` | Required UTC timestamp |
| `updated_at_us INTEGER` | Required UTC timestamp |
| `started_at_us INTEGER` / `finished_at_us INTEGER` | Nullable UTC timestamps with state-appropriate checks |

Enforce `UNIQUE(project_id, kind, logical_key)`, a valid status transition in Go, and `source_revision <= projects.current_revision` when the job is created. The database cannot safely enforce every state transition with a simple check, so the job registry must validate transitions in a transaction. A successful artifact is current only when its recorded source revision matches the requested view. Job retries reuse the logical key and do not create a second successful result for the same source revision and parameters.

## Transaction boundary for a Turn

The reducer validates a complete Turn before commit and produces the resulting canonical snapshot bytes and digest. Validation may happen before opening the write transaction, but the transaction must re-read the project revision and pointer because another writer may have committed in the meantime.

The store uses one `BEGIN IMMEDIATE` transaction for the following sequence:

1. Check `turn_id`. If it exists with the same `request_digest`, return the stored result without applying Ops or writing rows. If the digest differs, roll back and return an idempotency conflict.
2. Read `projects.current_revision`, `current_snapshot_id`, and `schema_version`. Reject a `base_revision` mismatch as stale without changing any row.
3. Verify that the validated result is based on the current revision and that its canonical snapshot digest is internally consistent. If the precomputed result used an older state, reject it as stale and require revalidation.
4. Insert the resulting `snapshots` row and the `turns` row, including the result revision and request digest.
5. Update `projects.current_revision`, `current_snapshot_id`, `schema_version`, and `updated_at_us` together.
6. Commit. Return the committed revision and snapshot ID only after SQLite reports success.

The Turn, its result snapshot, the project revision, and the project snapshot pointer are one durable unit. A failed validation, constraint failure, process exit before commit, or SQLite error rolls back all of them. Jobs are created or updated in separate transactions after the canonical Turn commits; job failure cannot roll back an edit.

Undo is a new Turn containing inverse Ops. It does not delete or mutate the old Turn. A duplicate request must return the original committed result, and a stale base revision must be rejected even if the requested Turn ID is new.

## Idempotency and replay

Idempotency is keyed by `turn_id` and checked before any reducer result is persisted. The request digest protects against accidental reuse of an ID for different Ops. The returned duplicate result contains the original resulting revision and snapshot ID, so a client retry after an uncertain network or process outcome does not apply the edit twice.

On open, the store lets SQLite recover its WAL, runs `PRAGMA integrity_check`, verifies `user_version`, then loads each requested project through this sequence:

1. Read the project pointer and locate the referenced snapshot in the same project.
2. Verify the snapshot digest and supported project schema version.
3. Load the snapshot as the replay base.
4. Select Turns with `result_revision > snapshot.revision` in ascending revision order.
5. Require contiguous revisions and matching `base_revision`; apply each ordered typed Op through the deterministic reducer.
6. Re-serialize and digest the reconstructed state. A mismatch, missing Turn, invalid Op, foreign project reference, or unsupported schema is a typed recovery error and opens the project read-only for repair or backup restore.

The initial every-Turn snapshot policy normally leaves no Turns to replay after the current pointer. The replay path is still required for compacted histories, backup restoration, and future snapshot cadence changes. Recovery never silently discards a committed Turn or changes canonical state to make a checksum pass.

If the application exits during export, startup marks previously `running` jobs as `interrupted` in a job-only transaction after canonical project recovery. The latest committed edits remain available first; the user can retry or discard the job. A job row is never used to infer a missing Turn.

## SQLite runtime policy

Apply these settings on every connection before use and verify the resulting values where the driver permits:

- `PRAGMA foreign_keys = ON`.
- `PRAGMA journal_mode = WAL` for a file-backed database.
- `PRAGMA synchronous = FULL` for durable Turn commits.
- `PRAGMA busy_timeout = 5000` milliseconds. The application has one writer; a timeout returns a typed retryable busy error rather than looping indefinitely.
- `PRAGMA wal_autocheckpoint = 1000` pages as the starting policy. Checkpoint on orderly close and during maintenance; monitor WAL size and perform a bounded checkpoint when it exceeds the reviewed threshold, initially 64 MiB.
- Keep the database, `-wal`, and `-shm` files in the same application data directory. Never copy only the main file while WAL contains uncheckpointed commits.

Reads may use separate connections under WAL. Writes are serialized through the store writer. A connection error, `SQLITE_BUSY`, `SQLITE_FULL`, `SQLITE_CORRUPT`, or constraint error must map to a typed store error with a redacted message and rollback behavior. Do not issue unbounded retries or change durability pragmas to hide a failure.

## Backup and rollback

Create a backup before migration, compaction, and any explicit user-requested rollback. The implementation must use SQLite's online backup facility when exposed by the approved driver, or an equivalent SQLite-safe copy such as `VACUUM INTO` while the store coordinates a consistent read. A filesystem copy of the main file alone is insufficient while WAL is active.

Write the backup to a temporary file in the project data directory, close or checkpoint it as required by the chosen method, flush it, and atomically rename it to a versioned backup name. Store a small manifest containing project ID, store schema version, project schema version, current revision, snapshot digest, creation time, and database digest. Do not include source media in an automatic database backup.

Rollback is an explicit maintenance action while the application has no open database connections: verify the backup digest and `PRAGMA integrity_check`, move the current database aside, restore the backup and its required sidecars, then reopen and run normal recovery/replay. Report the restored revision to the user. Later edits and jobs after that backup are lost by design and must not be presented as current. Undo of an edit uses an inverse Turn and is unrelated to database rollback.

## Windows and Unicode paths

Store canonical path values as UTF-8 SQLite text and pass them to Go's Windows filesystem APIs as Go strings. Preserve the user's spelling, Unicode characters, and case for display and provenance; use the OS-resolved identity or digest for comparisons where required. Reject embedded NUL and invalid UTF-8. Do not use shell quoting, locale-dependent conversions, or lossy ANSI APIs. Long-path handling belongs at the filesystem adapter boundary and must not change the serialized project path.

The store database itself must be opened through the approved Go driver and an OS path, with the database, WAL, and shared-memory sidecars kept together. Diagnostics redact full paths to a stable path class or digest. The required Windows fixture includes a project and source reference containing Chinese characters, accented characters, emoji, spaces, a moved file, and a long path; reopening and relinking must preserve word IDs and source provenance.

## Security and redaction

- Use prepared statements for every value; no UI, template, or agent input is interpolated into SQL.
- Keep database files under the user's application-data directory with normal per-user ACLs. Do not place them in a shared temporary directory.
- Store credentials and provider tokens in the OS credential store. Never put secrets in `payload`, `ops_json`, `provenance_json`, job diagnostics, backups, or SQL logs.
- Bound Ops, provenance, failure messages, and job metadata before persistence. Reject oversized values before starting a write transaction.
- Redact absolute source paths, artifact paths, transcript excerpts, authorization headers, and SQL parameters from logs. Log stable IDs, error codes, revisions, and digests instead.
- Treat snapshot contents as sensitive project data. File ACLs and user-controlled backup handling provide the v1 at-rest boundary; SQLite encryption is outside this minimal RFC and must receive a separate decision if required.
- Validate all decoded snapshots and Ops through the domain schema and reducer. A valid SQLite row is not permission to execute a template, process, network request, or arbitrary command.

## Performance expectations

These are engineering targets to measure on the repository's stated Win11, 8-core, 16 GB RAM, NVMe baseline. They are not benchmark results:

- A committed Turn with a 10 MiB canonical snapshot should have p95 write latency at or below 250 ms under one writer, excluding media processing and LLM work.
- Opening and recovering a fixture with 10,000 compacted Turns and a valid snapshot should complete within 2 seconds after SQLite WAL recovery, excluding process startup.
- WAL-mode reads should remain available while a short Turn write is in progress; no transaction should hold the writer lock during media probing, rendering, network access, or reducer work that can be done before validation.
- Store work should scale with Ops and snapshot bytes, with indexed project/revision/Turn/job lookups. The initial full-snapshot policy trades disk growth for simple recovery; compaction policy must be measured before enabling it.

Record fixture size, database size, WAL size, driver version, OS, CPU, memory, and exact parameters with any performance result. Do not substitute the project-wide media or renderer targets for store measurements.

## Compatibility and version bump policy

The persistence schema version is separate from the project snapshot, transport, template, renderer, job, and product versions. Store schema `1` reads and writes project snapshot schema `1`. An unknown store or project schema version fails closed with a typed compatibility error and leaves the database unchanged.

Adding an index or a nullable column with a safe default may use a reviewed additive migration while retaining store schema compatibility. Changing key semantics, revision meaning, payload encoding, digest algorithm, or required constraints requires a new store migration and a compatibility note. Changing canonical snapshot encoding incompatibly increments the project schema version and requires a migration plus fixture. No frontend or worker protocol version bump is required by this RFC. The release owner decides the product release number after integration; this RFC does not claim a product-version change or implementation completion.

## Exact acceptance tests and fixtures

The implementation PR must add deterministic fixtures under the store package's testdata directory with these names and contents:

- `store-v1/initial-project.json`: project schema 1, revision 0, empty five-lane project, stable canonical ordering, and its expected SHA-256 digest.
- `store-v1/turn-sequence.jsonl`: three ordered Turns from revisions 0 to 3, including one multi-Op Turn and provenance for user, agent, and import workflow.
- `store-v1/unicode-path-project.json`: source references containing `C:\\Users\\测试\\Cut Pilot\\é🎬\\take 01.mp4`, a moved equivalent path, and immutable source/word IDs.
- `store-v1/jobs.json`: one queued render, one interrupted render, one retryable failure, and one successful artifact bound to a source revision.
- `store-v1/corrupt-snapshot.json`: valid JSON with an intentionally incorrect stored digest for recovery failure testing.
- `store-v1/backup-manifest.json`: expected project ID, store/project schema versions, revision, snapshot digest, and database digest for restore testing.

The exact test cases are:

1. **Fresh migration and reopen:** create an empty database, apply `0001-minimal-store`, verify `user_version=1`, all four tables, foreign keys, checks, indexes, and pragmas; close and reopen without changing the current revision.
2. **Initial project transaction:** create a project and revision-0 snapshot atomically; inject a failure before commit and verify that neither row is visible after reopen.
3. **Turn commit atomicity:** commit the three Turns in `turn-sequence.jsonl`; verify one Turn, one resulting snapshot, one revision increment, and one updated project pointer per commit.
4. **Duplicate Turn idempotency:** submit the first Turn twice with the same request digest; verify one state change, one Turn row, and the original result revision/snapshot on the second call.
5. **Conflicting duplicate:** reuse a committed `turn_id` with different Ops; verify a typed idempotency conflict and byte-for-byte unchanged database state.
6. **Stale revision:** submit a Turn based on revision 0 after revision 1 commits; verify a typed stale-revision error and unchanged project, Turn, and snapshot rows.
7. **Failed multi-Op Turn:** force one invalid Op after earlier Ops validate; verify state, revision, pointer, and append-only history are unchanged.
8. **Inverse Turn:** apply an inverse Turn and verify the canonical snapshot equals the earlier state while both Turns remain in history.
9. **Crash points:** terminate a test process at each write phase (before snapshot insert, after snapshot insert, after Turn insert, after project update, and immediately before commit); reopen and verify either the complete new unit or the complete old unit, never a partial Turn.
10. **Replay and corruption:** load a valid snapshot plus later Turns and verify deterministic reconstruction; load `corrupt-snapshot.json` and verify a typed read-only recovery error without silent repair.
11. **Interrupted job recovery:** persist a running job, simulate process termination, reopen, and verify it becomes `interrupted` while the latest project edits remain intact; retry and discard must not change the project revision.
12. **Job idempotency and revision binding:** submit the same logical job twice and verify one job identity; reject a job whose source revision is ahead of the project; do not report an artifact from an older revision as current.
13. **WAL and busy timeout:** hold a writer transaction in one test connection, verify bounded `SQLITE_BUSY` behavior and a typed retryable error from a second writer, then verify readers can still read the last committed snapshot.
14. **Backup and rollback:** create a verified backup, commit later edits, restore the backup while closed, run integrity and recovery checks, and verify the reported revision and digest equal the manifest while later edits are absent.
15. **Windows Unicode path round trip:** run `unicode-path-project.json` on Windows, close/reopen, relink the moved path, and verify exact Unicode round trip, unchanged word IDs, unchanged source provenance, and redacted diagnostics.
16. **Redaction:** submit values containing a fake token, absolute source path, transcript excerpt, and SQL metacharacters; verify none appear in captured logs or failure messages while the typed error remains actionable.
17. **Performance target:** measure the stated 10 MiB Turn and 10,000-Turn recovery fixtures, recording the required environment and parameters; report pass/fail against the targets without claiming a result in this RFC.

No implementation, dependency update, schema-contract change, or test result is claimed by this RFC. Integration approval, driver review, implementation, and evidence are required before `ARCH-05` can move from `[ ]` or `[~]` to a verified state.
