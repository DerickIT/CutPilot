// Package app exposes narrow host services, never arbitrary filesystem operations.
package app

import (
	"context"
	"crypto/rand"
	"errors"
	"path/filepath"
	"sync"
	"time"

	"cutpilot/internal/media"
	"cutpilot/internal/project"
)

type VideoSelection struct {
	Token      string   `json:"token"`
	Filename   string   `json:"filename"`
	DurationMS int64    `json:"duration_ms"`
	Width      int      `json:"width"`
	Height     int      `json:"height"`
	Warnings   []string `json:"warnings"`
}

type pendingSelection struct {
	token, path, hash string
	expires           time.Time
}

type ProjectService struct {
	library   *project.Library
	pick      func() (string, error)
	probe     func(context.Context, string) (media.Info, error)
	save      func(context.Context, string, string, media.Info) (project.Summary, error)
	mu        sync.Mutex
	selection pendingSelection
}

var (
	errBusy      = errors.New("正在检查或导入视频，请稍候")
	errSelection = errors.New("视频选择已失效，请重新选择文件")
	errDatabase  = errors.New("本地 SQLite 驱动不可用，无法访问项目库")
)

func NewProjectService(l *project.Library, ffprobe string, pick func() (string, error)) *ProjectService {
	return &ProjectService{
		library: l, pick: pick,
		probe: func(ctx context.Context, path string) (media.Info, error) {
			return media.Probe(ctx, ffprobe, path)
		},
		save: func(ctx context.Context, path, name string, info media.Info) (project.Summary, error) {
			if !sqliteRegistered() {
				return project.Summary{}, errDatabase
			}
			return l.Create(ctx, path, name, info)
		},
	}
}

func (s *ProjectService) PickVideo(ctx context.Context) (*VideoSelection, error) {
	if !s.mu.TryLock() {
		return nil, errBusy
	}
	defer s.mu.Unlock()
	path, err := s.pick()
	if err != nil {
		return nil, errors.New("无法打开本地文件选择器")
	}
	if path == "" {
		return nil, nil
	}
	s.selection = pendingSelection{}
	info, err := s.probe(ctx, path)
	if err != nil {
		return nil, err
	}
	if info.Width == info.Height {
		return nil, errors.New("Alpha 仅支持横屏或竖屏视频")
	}
	token := rand.Text()
	s.selection = pendingSelection{token, path, info.SHA256, time.Now().Add(10 * time.Minute)}
	return &VideoSelection{token, filepath.Base(path), info.DurationMS, info.Width, info.Height, append([]string{}, info.Warnings...)}, nil
}

func (s *ProjectService) CreateFromVideo(ctx context.Context, token, name string) (project.Summary, error) {
	if !s.mu.TryLock() {
		return project.Summary{}, errBusy
	}
	defer s.mu.Unlock()
	selected := s.selection
	if token == "" || token != selected.token || !time.Now().Before(selected.expires) {
		return project.Summary{}, errSelection
	}
	if err := project.ValidateName(name); err != nil {
		return project.Summary{}, err
	}
	s.selection = pendingSelection{}
	info, err := s.probe(ctx, selected.path)
	if err != nil {
		return project.Summary{}, err
	}
	if info.SHA256 != selected.hash {
		return project.Summary{}, media.ErrSourceChanged
	}
	return s.save(ctx, selected.path, name, info)
}

func (s *ProjectService) List(ctx context.Context) ([]project.Summary, error) {
	if !sqliteRegistered() {
		return nil, errDatabase
	}
	return s.library.List(ctx)
}

func (s *ProjectService) Get(ctx context.Context, id string) (project.Summary, error) {
	if !sqliteRegistered() {
		return project.Summary{}, errDatabase
	}
	return s.library.Get(ctx, id)
}
