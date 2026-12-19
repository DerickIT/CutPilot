//go:build windows && production

package main

import (
	"fmt"
	"os"

	"cutpilot/internal/app"
	"golang.org/x/sys/windows"
)

func main() {
	if err := run(); err != nil {
		// A -H windowsgui executable has no console. Show a native error even
		// when startup fails before Wails can create the main window.
		fmt.Fprintln(os.Stderr, err)
		text, _ := windows.UTF16PtrFromString(err.Error())
		title, _ := windows.UTF16PtrFromString("CutPilot 启动失败")
		_, _ = windows.MessageBox(0, text, title, windows.MB_OK|windows.MB_ICONERROR)
		os.Exit(1)
	}
}

func run() error {
	executable, err := os.Executable()
	if err != nil {
		return fmt.Errorf("无法定位 CutPilot 安装目录: %w", err)
	}
	config, err := os.UserConfigDir()
	if err != nil {
		return fmt.Errorf("无法定位用户配置目录: %w", err)
	}
	// On Windows UserCacheDir resolves LOCALAPPDATA; persistent projects
	// deliberately live outside roaming configuration and the installation.
	local, err := os.UserCacheDir()
	if err != nil {
		return fmt.Errorf("无法定位本地用户数据目录: %w", err)
	}
	paths, err := app.ResolveNativePaths(executable, config, local, os.Getenv)
	if err != nil {
		return err
	}
	host, err := newDesktop(paths, configureDesktopServices)
	if err != nil {
		return err
	}
	defer host.close()
	return host.app.Run()
}
