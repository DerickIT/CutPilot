//go:build windows && production

package main

import (
	"errors"
	"log/slog"
	"net/http"
	"path/filepath"
	"sync"

	"cutpilot/frontend"
	"cutpilot/internal/app"
	"cutpilot/internal/project"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// desktopHost is the composition root. New services can reuse this library and
// paths and call host.app.RegisterService(application.NewService(service)) in
// configureDesktopServices, before the event loop starts.
type desktopHost struct {
	app       *application.App
	window    *application.WebviewWindow
	paths     app.NativePaths
	library   *project.Library
	projects  *app.ProjectService
	preview   *app.PreviewService
	settings  *app.SettingsService
	cleanup   []func()
	closeOnce sync.Once
}

func (host *desktopHost) close() {
	host.closeOnce.Do(func() {
		for i := len(host.cleanup) - 1; i >= 0; i-- {
			host.cleanup[i]()
		}
	})
}

func newDesktop(paths app.NativePaths, configure func(*desktopHost) error) (*desktopHost, error) {
	if err := paths.Prepare(); err != nil {
		return nil, err
	}
	assets, err := frontend.Assets()
	if err != nil {
		return nil, errors.New("无法加载内置界面资源，请重新安装 CutPilot")
	}
	library, err := project.Open(paths.Projects)
	if err != nil {
		return nil, err
	}
	host := &desktopHost{paths: paths, library: library}
	host.preview = app.NewPreviewService(library)
	host.settings = app.NewSettingsService(paths.FFprobe, paths.FFmpeg)
	host.projects = app.NewProjectService(library, paths.FFprobe, func() (string, error) {
		if host.app == nil || host.window == nil {
			return "", errors.New("主窗口尚未就绪")
		}
		return host.app.Dialog.OpenFile().
			SetTitle("选择口播视频 · 30–60 秒 MP4").
			SetButtonText("选择视频").
			CanChooseFiles(true).
			CanChooseDirectories(false).
			CanCreateDirectories(false).
			AllowsOtherFileTypes(false).
			AddFilter("MP4 视频 (*.mp4)", "*.mp4").
			AttachToWindow(host.window).
			PromptForSingleSelection()
	})

	host.app = application.New(application.Options{
		Name: "CutPilot", Description: "本地口播视频制作助手",
		LogLevel: slog.LevelWarn,
		Services: []application.Service{
			application.NewService(host.projects),
			application.NewService(host.preview),
			application.NewService(host.settings),
		},
		Windows: application.WindowsOptions{
			WebviewUserDataPath: filepath.Join(paths.Data, "webview2"),
		},
		Assets: application.AssetOptions{
			Handler:        application.BundledAssetFileServer(assets),
			DisableLogging: true,
			Middleware: func(next http.Handler) http.Handler {
				return app.PreviewAssets(host.preview, next)
			},
		},
	})
	host.window = host.app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name: "main", Title: "CutPilot", URL: "/",
		Width: 1512, Height: 982, MinWidth: 960, MinHeight: 640,
		BackgroundColour: application.NewRGB(248, 249, 251),
		DevToolsEnabled:  paths.Development,
		Permissions: map[application.PermissionType]application.Permission{
			application.PermissionMicrophone:    application.PermissionDeny,
			application.PermissionCamera:        application.PermissionDeny,
			application.PermissionGeolocation:   application.PermissionDeny,
			application.PermissionNotifications: application.PermissionDeny,
			application.PermissionClipboardRead: application.PermissionDeny,
		},
	})
	if configure != nil {
		if err := configure(host); err != nil {
			host.close()
			return nil, err
		}
	}
	host.app.OnShutdown(host.close)
	return host, nil
}
