//go:build windows

package main

import (
	"embed"
	"log"

	"example.com/cutpilot/internal/app"
	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	wailsApp := application.New(application.Options{
		Name:        "CutPilot",
		Description: "Local educational video editor",
		Services: []application.Service{
			application.NewService(app.NewService()),
		},
		Assets: application.AssetOptions{Handler: application.AssetFileServerFS(assets)},
		Mac:    application.MacOptions{ApplicationShouldTerminateAfterLastWindowClosed: true},
	})

	wailsApp.Window.NewWithOptions(application.WebviewWindowOptions{
		Title: "CutPilot",
		Width: 1280, Height: 800,
		BackgroundColour: application.NewRGB(16, 24, 39),
		URL:              "/",
	})

	if err := wailsApp.Run(); err != nil {
		log.Fatal(err)
	}
}
