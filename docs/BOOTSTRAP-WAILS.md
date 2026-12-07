# Wails 3 official bootstrap: do not overwrite project contracts

1. Verify current https://v3.wails.io/getting-started/installation/ and https://v3.wails.io/getting-started/your-first-app/ .
2. Install supported Go (currently official docs say Go >=1.26), Node 22+, pnpm via corepack, FFmpeg only from verified sources.
3. `go install github.com/wailsapp/wails/v3/cmd/wails3@v3.0.0`, `wails3 doctor`.
4. In a **separate empty temp folder**, run `wails3 init -n cutpilot-wails-spike -t vanilla` then `wails3 dev` to verify Windows/WebView2.
5. Review generated `build/`, `cmd` and app entrypoint. Create an integration PR migrating shell files into CutPilot; preserve `internal/domain`, docs, schemas and CLI. Do not wholesale copy a generated `go.mod` over the repository. Pin versions after actual successful build.
6. Then add React/TS Wails integration as a second PR. Avoid guessing Wails v3 API based on v2 docs.

Why: this starter deliberately does not claim a working desktop app prior to running the official generator and platform smoke test.
