package app

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

// resolveToolPath keeps desktop builds usable when ffmpeg tools are shipped
// beside the executable. An explicit environment variable remains the highest
// priority so development and managed installations can override discovery.
func resolveToolPath(envKey, name string) string {
	if configured := strings.TrimSpace(os.Getenv(envKey)); configured != "" {
		return configured
	}
	if executable, err := os.Executable(); err == nil {
		directory := filepath.Dir(executable)
		packagedName := name
		if runtime.GOOS == "windows" && filepath.Ext(packagedName) == "" {
			packagedName += ".exe"
		}
		candidates := []string{
			filepath.Join(directory, packagedName),
			filepath.Join(directory, "tools", packagedName),
		}
		for _, candidate := range candidates {
			if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
				return candidate
			}
		}
	}
	if discovered, err := exec.LookPath(name); err == nil {
		return discovered
	}
	return name
}
