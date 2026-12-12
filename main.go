//go:build windows

package main

import (
	"embed"
	"log"
	"os"
	"path/filepath"

	"example.com/cutpilot/internal/app"
	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	configDir, err := os.UserConfigDir()
	if err != nil {
		log.Fatal(err)
	}
	service, err := app.NewPersistentService(filepath.Join(configDir, "CutPilot", "project"))
	if err != nil {
		log.Fatal(err)
	}
	wailsApp := application.New(application.Options{
		Name:        "CutPilot",
		Description: "Local educational video editor",
		Services: []application.Service{
			application.NewServiceWithOptions(service, application.ServiceOptions{Route: "/media"}),
		},
		OnShutdown: func() {
			if err := service.ServiceShutdown(); err != nil {
				log.Printf("close CutPilot project: %v", err)
			}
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
