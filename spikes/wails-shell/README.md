# Windows Wails 3 smoke test

This is an isolated binding/event test, not the product frontend. Derived from `wails3 init -n shellprobe -t svelte -skipgomodtidy` with Wails v3.0.0. Uses the generated module name, binding IDs and frontend lockfile; excludes stock artwork, font, platform tasks and packaging. Do not ship this shell or its opt-in debugging code.

## Reproduce (Git Bash, interactive Windows desktop)

Prerequisites: Go, Wails 3, Bun, Node 24, WebView2, FFmpeg with libx264 and AAC. Start in `spikes/wails-shell`. The template's existing `bun.lock` contains `registry.npmmirror.com` URLs; inspect and approve sources before any fresh dependency install. The test run reused dependencies already installed by the official template build, not a fresh install in this directory. After approval, a clean checkout needs `go mod download` and `(cd frontend && bun install --frozen-lockfile)` first. Do not use the sample lock as an approved product supply chain.

```bash
set -e
export GOWORK=off GOTOOLCHAIN=local GOPROXY=off
cd frontend
./node_modules/.bin/tsc --noEmit
bun run check --fail-on-warnings
bun run build
cd ..
# Go embeds the built frontend. Compare new bindings in a fresh directory.
work=$(mktemp -d)
wails3 generate bindings -ts -i -d "$work/bindings"
diff -qr --strip-trailing-cr frontend/bindings "$work/bindings"
go test -mod=readonly ./...  # compile only, no Go test files here
go vet -mod=readonly ./...
go build -mod=readonly -tags production -o bin/shellprobe.exe .
ffmpeg -nostdin -n -hide_banner -f lavfi -i testsrc2=size=320x180:rate=24 -f lavfi -i sine=frequency=440 -t 2 -c:v libx264 -pix_fmt yuv420p -c:a aac -movflags +faststart "$work/probe.mp4"
node smoke.mjs "$work/probe.mp4"
```

The driver creates a fresh WebView2 profile in the OS temp directory, uses only its loopback debugger endpoint and stops only its own application. No default browser profile is needed. It enters `ShellProbe`, clicks Greet, checks the reply and two distinct Go times, and tests a small muted video loaded as a data URL. Inspect `evidence/foundation/wails/minimal.png` at the repo root for visible text. This does not test user file URLs, range requests, seeking, speaker output or other Windows installations.
