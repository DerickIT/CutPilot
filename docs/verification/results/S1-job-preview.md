# S1 job transport and revision-aware preview evidence

Status: **PROPOSAL / PENDING INTEGRATION VERIFICATION**

This evidence records the transport shape and fixture for the S1 job and preview facade. It does not claim a working Wails binding, a real renderer, durable job storage, restart recovery, or preview/export frame equivalence.

## Baseline and scope

- Baseline requested for this slice: integration branch `feat/wails-integration-s0-final`, HEAD `e2af2a1`.
- Affected contract/evidence paths:
  - `docs/contracts/job-transport.protocol.md`
  - `docs/contracts/job-preview.fixture.json`
  - `docs/verification/results/S1-job-preview.md`
- The fixture uses the existing `fixture-project` shape and decimal string revisions/times.
- The transport preserves the `{ok,data?,warnings?,error?}` envelope and documents the existing in-memory registry lifecycle.
- The proposal keeps project identity and source revision on every job and preview operation.

## Evidence provided

`job-transport.protocol.md` documents:

- DTOs for creation, observation, events, cancellation, retry, artifacts, and preview.
- Fixed statuses: `pending`, `running`, `completed`, `failed`, and `cancelled`.
- Allowlisted kinds: `media_probe`, `analysis`, `render_preview`, `render_export`, and `tts`.
- Stable error codes including `stale_revision`, `renderer_unavailable`, `artifact_stale`, `late_worker`, `idempotency_conflict`, and bounded payload errors.
- Project/revision binding and decimal-string wire rules for revisions and times.
- Idempotent creation/cancellation, retry eligibility, and the rule that jobs never mutate canonical state directly.
- Active worker lease/token protection against late progress and terminal callbacks.
- Event hints with polling fallback and bounded event batches.
- Revision-aware preview request/response with standard base64 PNG, stale revision handling, renderer-unavailable handling, and no fabricated image.
- Request, event, message, image, dimension, and base64 limits, plus log/error redaction.
- The explicit limitation that the current registry is in memory and provides no restart recovery.

`job-preview.fixture.json` contains one parseable fixture set with:

- `project_summary` at revision `"3"`.
- `pending`, `running`, `completed` with artifact, `failed` retryable, and `cancelled` jobs.
- A successful PNG preview response with base64 image bytes.
- A stale revision failure response with no `data`.

## Required checks

The following remain **PENDING** until the integration owner connects the facade, regenerates official bindings, and runs the repository checks:

| Check | Status | Owner action |
| --- | --- | --- |
| JSON fixture parse and contract-shape validation | PENDING | Validate `docs/contracts/job-preview.fixture.json` against the reviewed transport shape. |
| Go unit and race checks | PENDING | Run `go test ./...` and `go test -race ./...` after integration. |
| Go vet/lint | PENDING | Run `go vet ./...` and the repository lint command after integration. |
| Wails/official generated binding compatibility | PENDING | Regenerate bindings from the official Wails setup and inspect wire fields/envelopes. |
| Job lifecycle contract tests | PENDING | Cover idempotent create, status transitions, retry/cancel behavior, project mismatch, and late worker callbacks. |
| Preview contract tests | PENDING | Cover decimal-string revision/time fields, base64 PNG decoding, stale revision, renderer unavailable, and size limits. |
| Event/poll fallback tests | PENDING | Verify duplicated/missed events lead to authoritative polling and bounded batches. |
| Real renderer and preview/export parity evidence | PENDING | Run the applicable renderer spike and S0-08 parity check; this fixture is not evidence of rendering. |
| Restart/recovery evidence | PENDING / NOT PROMISED BY THIS SLICE | Add only with a reviewed persistence contract; the current registry is explicitly in memory. |

## Risks and integration notes

The contract intentionally separates transport evidence from implementation evidence. A generated binding or a renderer must not be inferred from this document or fixture. The integration owner should preserve the decimal-string wire representation when mapping Go values to generated DTOs and should keep the current envelope invariant: success has no `error`, failure has no `data`. Any persistence or restart-recovery change requires a separate reviewed contract and evidence update.
