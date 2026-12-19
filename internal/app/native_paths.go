package app

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
)

// NativePaths keeps writable data separate from the installation directory.
// Executables are resolved beside CutPilot.exe, never using the working directory or PATH.
type NativePaths struct {
	Install, Config, Data, Cache, Projects           string
	Runtime, FFmpeg, FFprobe, Node, Chromium, Worker string
	Development                                      bool
}

// ResolveNativePaths is side-effect free. A developer must explicitly opt in to
// external runtime binaries; production defaults always use the installation tree.
func ResolveNativePaths(executable, configRoot, localRoot string, getenv func(string) string) (NativePaths, error) {
	for _, path := range []string{executable, configRoot, localRoot} {
		if !nativeLocalPath(path) {
			return NativePaths{}, errors.New("CutPilot 需要本地绝对安装路径和用户数据目录")
		}
	}
	p := NativePaths{
		Install: filepath.Dir(executable),
		Config:  filepath.Join(configRoot, "CutPilot"),
		Data:    filepath.Join(localRoot, "CutPilot"),
		Cache:   filepath.Join(localRoot, "CutPilot", "cache"),
	}
	p.Projects = filepath.Join(p.Data, "projects")
	p.Runtime = filepath.Join(p.Install, "runtime")
	if getenv != nil {
		p.Development = getenv("CUTPILOT_DEV_MODE") == "1"
		override := getenv("CUTPILOT_DEV_RUNTIME_DIR")
		if override != "" {
			if !p.Development || !nativeLocalPath(override) {
				return NativePaths{}, errors.New("外部运行时目录需要 CUTPILOT_DEV_MODE=1 和本地绝对 CUTPILOT_DEV_RUNTIME_DIR")
			}
			info, err := os.Stat(override)
			if err != nil || !info.IsDir() {
				return NativePaths{}, errors.New("开发运行时目录不存在或不可访问")
			}
			p.Runtime = filepath.Clean(override)
		}
	}
	p.FFmpeg = filepath.Join(p.Runtime, "ffmpeg.exe")
	p.FFprobe = filepath.Join(p.Runtime, "ffprobe.exe")
	p.Node = filepath.Join(p.Runtime, "node.exe")
	p.Chromium = filepath.Join(p.Runtime, "chromium")
	p.Worker = filepath.Join(p.Install, "worker", "dist", "main.mjs")
	return p, nil
}

// Prepare creates only application-owned directories. Missing bundled runtime
// components do not prevent opening Settings, which reports their real status.
func (p NativePaths) Prepare() error {
	for _, dir := range []string{p.Config, p.Data, p.Cache, p.Projects} {
		if !nativeLocalPath(dir) {
			return errors.New("用户数据目录无效")
		}
		if err := os.MkdirAll(dir, 0700); err != nil {
			return errors.New("无法创建 CutPilot 用户数据目录，请检查存储位置和权限")
		}
	}
	return nil
}

func nativeLocalPath(path string) bool {
	volume := filepath.VolumeName(path)
	return filepath.IsAbs(path) && len(volume) <= 2 && !strings.ContainsAny(path[len(volume):], ":\x00")
}
