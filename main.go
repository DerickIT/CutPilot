//go:build windows

package main

import (
	"embed"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sync"

	"example.com/cutpilot/internal/kanvis"
	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed all:frontend/dist all:packages/ui/dist
var assets embed.FS

type Desktop struct {
	app    *application.App
	window *application.WebviewWindow
	mu     sync.Mutex
	server *kanvis.Server
}

func (d *Desktop) OpenProject() error {
	selection, err := d.app.Dialog.OpenFile().CanChooseFiles(false).CanChooseDirectories(true).CanCreateDirectories(false).SetTitle("打开已有视频工程").PromptForSingleSelection()
	if err != nil || selection == "" {
		return err
	}
	root, err := filepath.Abs(selection)
	if err != nil {
		return err
	}
	valid := false
	for _, marker := range []string{"visualhyper.project.json", "visualhyper.artifact.json"} {
		if info, statErr := os.Stat(filepath.Join(root, marker)); statErr == nil && info.Mode().IsRegular() {
			valid = true
			break
		}
	}
	if !valid {
		return fmt.Errorf("所选目录不是已有工程（需要 visualhyper.project.json 或 visualhyper.artifact.json）")
	}
	server, err := kanvis.NewServer(assets, root)
	if err != nil {
		return err
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	url, err := server.Start()
	if err != nil {
		return err
	}
	previous := d.server
	d.server = server
	d.window.SetURL(url)
	if previous != nil {
		_ = previous.Close()
	}
	return nil
}

func main() {
	desktop := &Desktop{}
	wailsApp := application.New(application.Options{
		Name: "CutPilot", Description: "Local video editing workbench",
		Services: []application.Service{application.NewService(desktop)},
		Assets:   application.AssetOptions{Handler: application.BundledAssetFileServer(assets)},
		OnShutdown: func() {
			desktop.mu.Lock()
			defer desktop.mu.Unlock()
			if desktop.server != nil {
				_ = desktop.server.Close()
			}
		},
	})
	desktop.app = wailsApp
	desktop.window = wailsApp.Window.NewWithOptions(application.WebviewWindowOptions{
		Title: "CutPilot", Width: 1280, Height: 800,
		BackgroundColour: application.NewRGB(16, 24, 39),
		URL:              "/",
	})
	if err := wailsApp.Run(); err != nil {
		log.Fatal(err)
	}
}
