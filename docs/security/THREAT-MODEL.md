# Security review baseline

Assets: source personal recordings, API credentials, project history, filesystem, browsing/network, paid templates, licensed BGM/fonts.

Threats: malicious archive traversal/bombs/symlinks, template JS network exfiltration, browser local file access, prompt injection through transcript/Skills, unauthorized media cloud upload, API key leak, command injection, stale render cache, duplicate job commit, malicious font/media decoder inputs.

Controls: enumerate packages before extraction; strict limits and normalized path checks; trust/capability labels; isolated worker with explicit limited assets, temp output dir and network deny; install/update signatures; renderer read-only input; allowlisted FFmpeg argv; OS credential store; opt-in cloud upload; staged typed operations; cache digest checks. Windows Job Object and macOS process isolation need platform-specific verification. A signed package is not considered safe automatically.

No third-party package is auto-run merely because it contains `SKILL.md` or `motion.json`. MotionGit Pro templates: no bypass of app_only policies.
