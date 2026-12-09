# Current integration handoff

- Task ID / user scenario: `BRANCH-CONSOLIDATION-01` — consolidate branch history and establish a trusted main baseline for the persistent editing slice
- Owner / integration owner: Integration owner.
- Branch / worktree / baseline commit / resulting commit: `integration/consolidated` / `D:/Code/OPC/CutPilot-consolidation` / `main@6670e790d3f4004075e1fbcfa954ca98a4a2568e` / documentation update pending commit.
- Owned paths / excluded paths: current checkpoint, handoff, task register, and branch archive references. Product behavior and shared schema remain unchanged.
- Findings: all local implementation branches were audited. Main already contains their effective code results. Repeated parser, jobs, transport, preview, and Wails branches were archived and removed locally without replaying duplicate commits. Remote-tracking refs remain for remote review; archive tags preserve every deleted local branch tip.
- Checks: `go test ./...` PASS (95 tests / 6 packages); `go test -race ./...` PASS (95 tests / 6 packages); `go vet ./...` PASS; `node scripts/check-version.mjs` PASS. Frontend checks were not rerun in this consolidation worktree because dependencies are absent there; prior `6670e79` evidence records the frontend build and Wails build.
- Skipped checks and reason: no SQLite or frontend implementation was changed. The root worktree's existing dirty patch and `project-items.json` are archived at `D:/Code/OPC/CutPilot-branch-archives/2026-12-09/` and remain outside this integration worktree.
- Risks / rollback: local branch tips are recoverable through `archive/branches/*` tags; remote `origin/main` remains at `2ad07a0` and has not been rewritten. SQLite RFC remains `UNKNOWN`; no persistence code was added.
- Next task: approve `RFC-SQLITE-001`, reserve `internal/store/**` and `go.mod`, then implement and test the persistent Turn/reopen slice from `main@6670e79`.

## Frontend integration note

React continues to consume projections through `Transport`. Preview calls now carry exact `projectId`, `revision`, and integer microsecond `timeUs`; wire revisions/times remain decimal strings. The decoder retains image metadata and rejects malformed MIME, encoding, or dimensions. A renderer is not implemented and the service returns `preview_unavailable`; no placeholder frame is presented as rendered output.
