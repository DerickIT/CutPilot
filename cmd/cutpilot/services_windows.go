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
		return p.SourceHash, nil
	})
	if err != nil {
		return err
	}
	host.cleanup = append(host.cleanup, func() { _ = app.CloseAIService(ai) })
	host.app.RegisterService(application.NewService(ai))
	// The coordinator will register NewRunService(host.library) once its
	// real snapshot/review implementation lands; no workflow is faked here.
	return nil
}
