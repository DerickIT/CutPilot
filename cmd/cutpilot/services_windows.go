//go:build windows && production

package main

import (
	"context"
	"errors"
	"os"
	"path/filepath"

	"cutpilot/internal/app"
	"cutpilot/internal/consent"
	"cutpilot/internal/credentials"
	"cutpilot/internal/media"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// Register Run/AI services here before Run, using the same project library.
// This function only assembles dependencies, never starts paid/cloud work.
func configureDesktopServices(host *desktopHost) error {
	secretDir := filepath.Join(host.paths.Config, "credentials")
	if err := os.MkdirAll(secretDir, 0700); err != nil {
		return errors.New("无法创建本机安全凭据目录")
	}
	vault, err := credentials.Open(secretDir)
	if err != nil {
		return err
	}
	host.cleanup = append(host.cleanup, func() { _ = vault.Close() })
	gate, err := consent.Open(host.paths.Config)
	if err != nil {
		return err
	}
	host.cleanup = append(host.cleanup, func() { _ = gate.Close() })
	ai, err := app.NewAIService(host.paths.Config, vault, gate, func(ctx context.Context, projectID string) (string, error) {
		p, err := host.library.Get(ctx, projectID)
		if err != nil {
			return "", err
		}
		if p.MissingSource {
			return "", errors.New("源视频不可访问，请重新定位素材")
		}
		info, err := media.Probe(ctx, host.paths.FFprobe, p.SourcePath)
		if err != nil || info.SHA256 != p.SourceHash || info.DurationMS != p.DurationMS || info.Width != p.Width || info.Height != p.Height {
			return "", errors.New("源视频已变化，请重新导入")
		}
		return info.SHA256, nil
	})
	if err != nil {
		return err
	}
	host.cleanup = append(host.cleanup, func() { _ = app.CloseAIService(ai) })
	host.app.RegisterService(application.NewService(ai))
	runs := app.NewRunService(host.library, host.paths, ai, gate)
	app.AttachRunNotifier(runs, func(id string) { host.app.Event.Emit("cutpilot:run-changed", map[string]string{"run_id": id}) })
	host.cleanup = append(host.cleanup, func() { app.CloseRunService(runs) })
	app.AttachRuntime(host.settings, runs)
	host.app.RegisterService(application.NewService(runs))
	return nil
}
