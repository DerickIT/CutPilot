package main

import (
	"context"
	"embed"
	"errors"
	"io/fs"
	"log"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"syscall"

	"example.com/cutpilot/internal/a4"
	"example.com/cutpilot/internal/media"
	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed player/*
var desktopAssets embed.FS

func main() {
	if err := run(); err != nil {
		log.Printf("A4 spike failed: %v", err)
		os.Exit(1)
	}
}

// run has no imports or calls into B1 app/store packages by design.
func run() (runErr error) {
	ffmpeg, err := lookupTool("ffmpeg")
	if err != nil {
		return err
	}
	ffprobe, err := lookupTool("ffprobe")
	if err != nil {
		return err
	}
	renderer := a4.Renderer{FFmpegPath: ffmpeg, FFprobePath: ffprobe, Runner: media.ExecRunner{}}
	workspace, err := a4.NewWorkspace()
	if err != nil {
		return err
	}
	defer func() {
		if e := workspace.Close(); e != nil {
			runErr = errors.Join(runErr, e)
		}
	}()
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	source, err := renderer.GenerateSyntheticSource(ctx, workspace)
	if err != nil {
		return err
	}
	plan := a4.Plan{
		SourcePath: source, SourceDurationUS: a4.SyntheticDurationUS,
		// Drop seconds 2–4 from the generated test pattern, then join the remaining
		// [0,2) and [4,8) ranges into a six-second edited timeline.
		Segments: []a4.Segment{
			{Source: a4.Range{StartUS: 0, EndUS: 2_000_000}},
			{Source: a4.Range{StartUS: 4_000_000, EndUS: 8_000_000}},
		},
		CardText:    "视频片段已经真实拼接\n这是实际渲染的重点句卡",
		CardDisplay: a4.Range{StartUS: 1_000_000, EndUS: 3_500_000},
	}
	previewWindow := a4.Range{StartUS: 500_000, EndUS: 5_500_000}
	outputs, err := renderer.Render(ctx, workspace, plan, previewWindow)
	if err != nil {
		return err
	}
	log.Printf("A4 outputs ready; plan SHA-256=%s", outputs.PlanDigest)

	assets, err := fs.Sub(desktopAssets, "player")
	if err != nil {
		return err
	}
	assetServer := application.AssetFileServerFS(assets)
	// Wails serves its bundled shell on the app origin; media URLs resolve to the
	// generated outputs and Go's ServeContent handles HTTP byte ranges for seeking.
	assetsHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/full.mp4" || r.URL.Path == "/preview.mp4" {
			playerHandler(outputs.FullMP4, outputs.PreviewMP4).ServeHTTP(w, r)
			return
		}
		assetServer.ServeHTTP(w, r)
	})
	app := application.New(application.Options{
		Name:        "CutPilot A4 Spike",
		Description: "Isolated synthetic video render and WebView2 playback verification",
		Assets:      application.AssetOptions{Handler: assetsHandler, DisableLogging: true},
		Windows: application.WindowsOptions{
			WebviewUserDataPath: workspace.Root() + string(os.PathSeparator) + "webview",
		},
	})
	go func() {
		<-ctx.Done()
		app.Quit()
	}()
	app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title: "CutPilot · A4 真实拼接验收",
		Width: 1120, Height: 820,
		BackgroundColour: application.NewRGB(16, 24, 39),
		URL:              "/",
	})
	if err := app.Run(); err != nil && !errors.Is(err, context.Canceled) {
		return err
	}
	return nil
}

func lookupTool(name string) (string, error) {
	path, err := exec.LookPath(name)
	if err != nil {
		return "", errors.New("A4 requires ffmpeg and ffprobe on PATH")
	}
	return path, nil
}
