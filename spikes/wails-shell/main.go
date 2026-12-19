package main

import (
	"embed"
	"log"
	"os"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed all:frontend/dist
var assets embed.FS

func init() {
	application.RegisterEvent[string]("time")
}

func main() {
	// Only the smoke driver supplies an isolated, fresh profile for this sample.
	var windows application.WindowsOptions
	if profile := os.Getenv("SHELLPROBE_PROFILE"); profile != "" {
		windows.WebviewUserDataPath = profile
		windows.AdditionalBrowserArgs = []string{"--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1"}
	}
	app := application.New(application.Options{
		Name:     "shellprobe",
		Windows:  windows,
		Services: []application.Service{application.NewService(&GreetService{})},
		Assets:   application.AssetOptions{Handler: application.AssetFileServerFS(assets)},
	})
	app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title: "Wails binding and event probe", Width: 700, Height: 400, URL: "/",
	})
	go func() {
		for now := range time.Tick(time.Second) {
			app.Event.Emit("time", now.Format(time.RFC1123))
		}
	}()
	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
