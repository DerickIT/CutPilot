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
	service, err := app.NewB1Service("")
	if err != nil {
		log.Fatal(err)
	}
	wailsApp := application.New(application.Options{
		Name:        "CutPilot",
		Description: "Local educational video editor",
		Services: []application.Service{
			application.NewServiceWithOptions(service, application.ServiceOptions{Route: "/media"}),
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
