package app

import (
	"context"
	"database/sql"
	"io"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

type RuntimeItem struct {
	Name      string `json:"name"`
	Available bool   `json:"available"`
	Detail    string `json:"detail"`
}

type SettingsService struct {
	ffprobe, ffmpeg string
	runs            *RunService
}

func NewSettingsService(ffprobe, ffmpeg string) *SettingsService {
	return &SettingsService{ffprobe: ffprobe, ffmpeg: ffmpeg}
}

// AttachRuntime checks the same worker used by the scheduler, not a second process.
func AttachRuntime(settings *SettingsService, runs *RunService) { settings.runs = runs }

func sqliteRegistered() bool { return slices.Contains(sql.Drivers(), "sqlite") }

func (s *SettingsService) RuntimeStatus(ctx context.Context) []RuntimeItem {
	dbStatus := RuntimeItem{"SQLite", false, errDatabase.Error()}
	if sqliteRegistered() {
		dbStatus.Detail = "无法打开内存数据库"
		if db, err := sql.Open("sqlite", ":memory:"); err == nil {
			var version string
			if db.QueryRowContext(ctx, "SELECT sqlite_version()").Scan(&version) == nil {
				dbStatus.Available = true
				dbStatus.Detail = "内存读写引擎 · " + version
			}
			db.Close()
		}
	}
	pi := RuntimeItem{"Pi", false, "未检测到可用的规划组件"}
	render := RuntimeItem{"Remotion", false, "尚未验证渲染组件、浏览器和字体"}
	if r := s.runs; r != nil {
		r.commands.Lock()
		if !r.busy() {
			_ = r.connect(ctx)
		}
		if r.client != nil {
			select {
			case <-r.client.Done():
			default:
				if r.capable("guided_review_v1") {
					pi.Available, pi.Detail = true, "已协商规划工具，不代表模型已通过测试"
				}
				if r.capable("remotion_chapter_v1") && regular(r.browser()) && regular(r.font()) {
					render.Available, render.Detail = true, "组件已载入，浏览器和字体存在；未试渲染"
				}
			}
		}
		r.commands.Unlock()
	}
	return []RuntimeItem{dbStatus, version(ctx, "ffprobe", s.ffprobe), version(ctx, "ffmpeg", s.ffmpeg), pi, render}
}

// Only a short prefix of trusted tools' -version output is needed. Never echo it to the UI.
type prefix string

func (p *prefix) Write(b []byte) (int, error) {
	n := min(len(b), 128-len(*p))
	*p += prefix(b[:n])
	return len(b), nil
}

func version(ctx context.Context, name, path string) RuntimeItem {
	item := RuntimeItem{name, false, "未找到随包组件或版本检查失败"}
	if !filepath.IsAbs(path) {
		return item
	}
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, path, "-version")
	var out prefix
	cmd.Dir = filepath.Dir(path)
	cmd.Env = []string{}
	cmd.Stdout = &out
	cmd.Stderr = io.Discard
	cmd.WaitDelay = time.Second
	if cmd.Run() == nil && strings.HasPrefix(string(out), name+" version ") {
		item.Available = true
		item.Detail = "版本命令已验证，未检查全部编解码器"
	}
	return item
}
