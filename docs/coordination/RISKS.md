# Risk and blocker register

| ID | Risk or blocker | Impact | Owner | Mitigation / exit evidence | Status |
| --- | --- | --- | --- | --- | --- |
| R-001 | Canonical project schema is still a starter subset | Go, client, and persistence can diverge | Integration owner | Schema v2 RFC, migration fixtures, contract tests | Open |
| R-002 | Wails 3/WebView2 versions and generated shell are unverified | Client integration may require structural changes | Wails integration owner | S0-01 result with clean Windows evidence | Open |
| R-003 | Remotion runtime packaging and licensing are unverified | Preview/export and distribution risk | Renderer owner | S0-02/S0-09 results and pinned runtime | Open |
| R-004 | Media fixtures for VFR, rotation, Unicode paths, and PTS gaps are absent | M1 sync and recovery claims cannot be proven | Media owner | S0-06 result and labeled tests | Open |
| R-005 | SQLite/job recovery is not implemented | Interrupted exports may not recover | Backend owner | transactional store, migration, replay, and kill/retry tests | Open |
| R-006 | Remote branch protection may not enforce documented Git rules | Accidental main history rewrite remains possible | Integration owner | GitHub protection, required CI, CODEOWNERS | Open |

An agent must update this register when it discovers a new blocker, changes severity, or closes one with evidence.
