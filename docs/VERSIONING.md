# CutPilot versioning and release policy

CutPilot has several version domains. They must not be collapsed into one number or changed independently without a compatibility note.

| Version domain | Meaning | Compatibility rule |
| --- | --- | --- |
| Product version | User-visible application and release line, currently `0.2.0` starter | SemVer while pre-1.0; breaking behavior may increment minor until `1.0` |
| Project schema version | Canonical snapshot encoding | Increment for incompatible snapshot changes; provide migration and fixture |
| Protocol version | Wails/worker/TTS transport message shape | Increment when peers cannot safely negotiate or parse the old shape |
| Template manifest version | Normalized template manifest contract | Validate independently from provider package versions |
| Template/component version | Visual implementation behavior | Always included in render cache keys and artifact provenance |
| Renderer runtime version | Bundled Remotion/runtime build | Preview and export must use the same pinned value |
| Job/revision | Project state and operation history | Monotonic per project; never substitute an app version |

## Source of truth

The root product version is kept in `VERSION`. `package.json` mirrors it for workspace tooling and `scripts/check-version.mjs` verifies the match. Go binaries expose the product version through build metadata or generated release configuration; they must not invent a separate version. The project schema version remains in the snapshot and Go domain constants.

## Commit and branch rules

- Use one worktree and branch per task.
- Use conventional commits: `feat(domain): ...`, `fix(render): ...`, `docs(governance): ...`.
- Never call a dirty worktree a release candidate.
- A commit is a resumable checkpoint only when its message states the behavior, tests pass, and the checklist points to it.
- Shared schema, protocol, root config, lockfile, CI, or generated Wails changes require an integration PR or RFC as described in `OWNERSHIP.md`.

## Release procedure

Before tagging a product version:

1. verify a clean worktree and record the commit SHA;
2. update `VERSION`, package mirrors, and changelog;
3. review schema/protocol/template/runtime version changes separately;
4. run required checks from the project checklist;
5. run Windows smoke and applicable spike evidence;
6. snapshot `docs/PROJECT-CHECKLIST.md` with all release rows `[x]` or an explicit accepted exception;
7. create an annotated tag and release notes with migration and rollback instructions.

No performance number, license claim, or platform support claim is a release fact until it has linked evidence in `docs/verification/results/`.
