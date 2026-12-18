//go:build windows

package main

import (
	"bufio"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"example.com/cutpilot/internal/kanvis"
	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed all:packages/ui/dist all:bin/cutpilot-runtime all:bin/cutpilot-shell
var assets embed.FS

type Desktop struct {
	app            *application.App
	launcherAssets fs.FS
	window         *application.WebviewWindow
	mu             sync.RWMutex
	server         *exec.Cmd
	serverURL      *url.URL
	projectAPI     *kanvis.Server
	projectAPIURL  *url.URL
	startMu        sync.Mutex
	uiAssets       fs.FS
	runtimeAssets  fs.FS
}

func (d *Desktop) OpenDemo() error {
	appRuntime, err := installRuntime(d.runtimeAssets)
	if err != nil {
		return fmt.Errorf("无法准备内置预览演示：%w", err)
	}
	return d.openProjectDirectory(filepath.Join(appRuntime, "demo", "50fx-showcase"), false)
}

func (d *Desktop) CreateProject() error {
	root, err := d.app.Dialog.OpenFile().CanChooseFiles(false).CanChooseDirectories(true).CanCreateDirectories(true).SetTitle("选择新工程文件夹").PromptForSingleSelection()
	if err != nil || root == "" {
		return err
	}
	root, err = filepath.Abs(root)
	if err != nil {
		return err
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		return fmt.Errorf("无法读取工程目录：%w", err)
	}
	if len(entries) != 0 {
		return fmt.Errorf("新工程需要选择一个空文件夹，不会覆盖现有文件")
	}
	return d.openProjectDirectory(root, true)
}

func (d *Desktop) OpenProject() error {
	root, err := d.app.Dialog.OpenFile().CanChooseFiles(false).CanChooseDirectories(true).CanCreateDirectories(false).SetTitle("打开视频工程文件夹").PromptForSingleSelection()
	if err != nil || root == "" {
		return err
	}
	root, err = filepath.Abs(root)
	if err != nil {
		return err
	}
	info, err := os.Stat(root)
	if err != nil || !info.IsDir() {
		return fmt.Errorf("所选工程文件夹不可访问")
	}
	return d.openProjectDirectory(root, false)
}

func installRuntime(runtimeAssets fs.FS) (string, error) {
	cacheRoot, err := os.UserCacheDir()
	if err != nil {
		return "", fmt.Errorf("无法定位客户端运行环境缓存：%w", err)
	}
	version, err := fs.ReadFile(runtimeAssets, "bundle-version")
	if err != nil {
		return "", fmt.Errorf("内置运行环境缺少版本标识：%w", err)
	}
	versionHash := sha256.Sum256(version)
	runtimeDir := filepath.Join(cacheRoot, "CutPilot", "runtime-"+hex.EncodeToString(versionHash[:8]))
	if err := os.MkdirAll(filepath.Join(cacheRoot, "CutPilot"), 0o700); err != nil {
		return "", fmt.Errorf("无法创建运行环境缓存目录：%w", err)
	}
	marker := filepath.Join(runtimeDir, ".bundled-runtime-version")
	if cachedVersion, err := os.ReadFile(marker); err == nil && string(cachedVersion) == string(version) {
		return runtimeDir, nil
	}
	temporary := runtimeDir + ".installing-" + fmt.Sprintf("%d", os.Getpid())
	if err := os.Mkdir(temporary, 0o700); err != nil {
		if os.IsExist(err) {
			return "", fmt.Errorf("客户端运行环境安装目录已被占用")
		}
		return "", err
	}
	if err := fs.WalkDir(runtimeAssets, ".", func(rel string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if rel == "." || entry.IsDir() {
			return nil
		}
		source, err := runtimeAssets.Open(rel)
		if err != nil {
			return err
		}
		defer source.Close()
		file := filepath.Join(temporary, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
			return err
		}
		destination, err := os.OpenFile(file, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if err != nil {
			return err
		}
		_, copyErr := io.Copy(destination, source)
		closeErr := destination.Close()
		if copyErr != nil {
			return copyErr
		}
		return closeErr
	}); err != nil {
		_ = os.RemoveAll(temporary)
		return "", fmt.Errorf("提取内置运行环境失败：%w", err)
	}
	if err := os.WriteFile(filepath.Join(temporary, ".bundled-runtime-version"), version, 0o600); err != nil {
		_ = os.RemoveAll(temporary)
		return "", err
	}
	if err := os.Rename(temporary, runtimeDir); err != nil {
		_ = os.RemoveAll(temporary)
		return "", fmt.Errorf("安装运行环境失败：%w", err)
	}
	return runtimeDir, nil
}

func sameProjectPath(left, right string) bool {
	leftAbs, leftErr := filepath.Abs(left)
	rightAbs, rightErr := filepath.Abs(right)
	if leftErr != nil || rightErr != nil {
		return false
	}
	return strings.EqualFold(filepath.Clean(leftAbs), filepath.Clean(rightAbs))
}

func (d *Desktop) openProjectDirectory(root string, create bool) error {
	d.startMu.Lock()
	defer d.startMu.Unlock()

	root, err := filepath.Abs(root)
	if err != nil {
		return err
	}
	d.mu.RLock()
	activeServer, activeURL := d.server, d.serverURL
	d.mu.RUnlock()
	if activeServer != nil && activeServer.Process != nil && activeURL != nil {
		var health struct {
			ProjectDir string `json:"projectDir"`
		}
		client := &http.Client{Timeout: time.Second}
		response, probeErr := client.Get(activeURL.ResolveReference(&url.URL{Path: "/healthz"}).String())
		if probeErr == nil {
			_ = json.NewDecoder(response.Body).Decode(&health)
			_ = response.Body.Close()
			if response.StatusCode == http.StatusOK && sameProjectPath(health.ProjectDir, root) {
				d.window.SetURL("/")
				return nil
			}
		}
	}
	appRuntime, err := installRuntime(d.runtimeAssets)
	if err != nil {
		return fmt.Errorf("无法准备完整视频工作台运行环境：%w", err)
	}
	serverScript := filepath.Join(appRuntime, "server", "desktop-entry.mjs")
	if _, err := os.Stat(serverScript); err != nil {
		return fmt.Errorf("完整视频工作台服务文件缺失：%w", err)
	}
	nodePath := filepath.Join(appRuntime, "runtime", "node.exe")
	if _, err := os.Stat(nodePath); err != nil {
		nodePath = "node"
	}
	mode := "open"
	if create {
		mode = "create"
	}
	cmd := exec.Command(nodePath, serverScript, root, mode)
	cmd.Dir = filepath.Dir(serverScript)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	runtimeDir := filepath.Join(appRuntime, "runtime")
	showcaseRoots := strings.Join([]string{
		filepath.Join(appRuntime, "demo", "50fx-showcase", "outputs"),
		filepath.Join(appRuntime, "demo", "50fx-showcase", "media"),
		filepath.Join(appRuntime, "demo", "workbuddy-wechat-autoedit", "outputs"),
		filepath.Join(appRuntime, "demo", "workbuddy-wechat-autoedit", "media"),
		filepath.Join(appRuntime, "assets", "demos"),
	}, string(os.PathListSeparator))
	cmd.Env = append(os.Environ(), "CUTPILOT_UI_DIR="+filepath.Join(appRuntime, "ui"), "CUTPILOT_SHOWCASE_ROOT="+showcaseRoots, "PATH="+runtimeDir+string(os.PathListSeparator)+filepath.Join(runtimeDir, "node_modules", "npm", "bin")+string(os.PathListSeparator)+os.Getenv("PATH"))
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return fmt.Errorf("无法连接视频工作台服务：%w", err)
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return fmt.Errorf("无法连接视频工作台日志：%w", err)
	}
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("启动视频工作台服务失败：%w", err)
	}
	go func() { _, _ = io.Copy(os.Stderr, stderr) }()
	urlResult := make(chan string, 1)
	go func() {
		scanner := bufio.NewScanner(stdout)
		var panelURL string
		for scanner.Scan() {
			line := scanner.Text()
			if panelURL == "" && strings.HasPrefix(line, "CUTPILOT_PANEL_URL=") {
				panelURL = strings.TrimPrefix(line, "CUTPILOT_PANEL_URL=")
				urlResult <- panelURL
				continue
			}
			log.Print(line)
		}
		if panelURL == "" {
			urlResult <- ""
		}
	}()
	processDone := make(chan error, 1)
	go func() { processDone <- cmd.Wait() }()
	var panelURL string
	select {
	case panelURL = <-urlResult:
	case err := <-processDone:
		return fmt.Errorf("视频工作台服务启动失败：%w", err)
	case <-time.After(20 * time.Second):
		stopProcessTree(cmd)
		return errors.New("等待视频工作台服务启动超时")
	}
	target, err := url.Parse(panelURL)
	if err != nil || target.Scheme != "http" || !strings.HasPrefix(target.Host, "127.0.0.1:") {
		stopProcessTree(cmd)
		return fmt.Errorf("视频工作台返回了无效的本地服务地址")
	}
	client := &http.Client{Timeout: time.Second}
	ready := false
	for range 50 {
		response, probeErr := client.Get(target.ResolveReference(&url.URL{Path: "/healthz"}).String())
		if probeErr == nil {
			var health struct {
				ProjectDir string `json:"projectDir"`
			}
			decodeErr := json.NewDecoder(response.Body).Decode(&health)
			_ = response.Body.Close()
			if response.StatusCode == http.StatusOK && decodeErr == nil && sameProjectPath(health.ProjectDir, root) {
				ready = true
				break
			}
		}
		select {
		case err := <-processDone:
			return fmt.Errorf("视频工作台服务启动后退出：%w", err)
		case <-time.After(100 * time.Millisecond):
		}
	}
	if !ready {
		stopProcessTree(cmd)
		return errors.New("视频工作台服务未通过本机健康检查")
	}
	projectAPI, err := kanvis.NewServer(d.uiAssets, root)
	if err != nil {
		stopProcessTree(cmd)
		return fmt.Errorf("无法启动 Go 工程服务：%w", err)
	}
	projectAPIAddress, err := projectAPI.Start()
	if err != nil {
		stopProcessTree(cmd)
		return fmt.Errorf("无法启动 Go 工程服务：%w", err)
	}
	projectAPIURL, err := url.Parse(projectAPIAddress)
	if err != nil {
		_ = projectAPI.Close()
		stopProcessTree(cmd)
		return fmt.Errorf("Go 工程服务返回无效地址：%w", err)
	}
	d.mu.Lock()
	previous, previousProjectAPI := d.server, d.projectAPI
	d.server, d.serverURL = cmd, target
	d.projectAPI, d.projectAPIURL = projectAPI, projectAPIURL
	d.mu.Unlock()
	if previousProjectAPI != nil {
		_ = previousProjectAPI.Close()
	}
	if previous != nil && previous.Process != nil {
		stopProcessTree(previous)
	}
	windowURL := "/"
	if filepath.Clean(root) == filepath.Clean(filepath.Join(appRuntime, "demo", "50fx-showcase")) {
		windowURL += "?showcase=1"
	}
	d.window.SetURL(windowURL)
	return nil
}

func stopProcessTree(cmd *exec.Cmd) {
	if cmd == nil || cmd.Process == nil {
		return
	}
	killer := exec.Command("taskkill.exe", "/PID", fmt.Sprint(cmd.Process.Pid), "/T", "/F")
	killer.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	if err := killer.Run(); err != nil {
		_ = cmd.Process.Kill()
	}
}

func executableDirectory() string {
	executable, err := os.Executable()
	if err != nil {
		return "."
	}
	base := filepath.Dir(executable)
	if _, err := os.Stat(filepath.Join(base, "cutpilot-runtime", "server", "desktop-entry.mjs")); err == nil {
		return filepath.Join(base, "cutpilot-runtime")
	}
	return base
}

func (d *Desktop) assetMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/desktop-shell/") {
			http.StripPrefix("/desktop-shell/", http.FileServer(http.FS(d.launcherAssets))).ServeHTTP(w, r)
			return
		}
		d.mu.RLock()
		target := d.serverURL
		d.mu.RUnlock()
		if target == nil {
			next.ServeHTTP(w, r)
			return
		}
		d.mu.RLock()
		projectAPIURL := d.projectAPIURL
		d.mu.RUnlock()
		if kanvis.OwnsDesktopGETRoute(r.Method, r.URL.Path) && projectAPIURL != nil {
			proxy := httputil.NewSingleHostReverseProxy(projectAPIURL)
			proxy.FlushInterval = -1
			proxy.ErrorHandler = func(w http.ResponseWriter, _ *http.Request, err error) {
				http.Error(w, "Go 工程服务暂时不可用："+err.Error(), http.StatusBadGateway)
			}
			proxy.ServeHTTP(w, r)
			return
		}
		if kanvis.IsDesktopProxyRoute(r.URL.Path) {
			proxy := httputil.NewSingleHostReverseProxy(target)
			originalDirector := proxy.Director
			proxy.Director = func(request *http.Request) {
				originalDirector(request)
				request.Header.Set("Origin", target.Scheme+"://"+target.Host)
				request.Header.Del("Sec-Fetch-Site")
			}
			proxy.FlushInterval = -1
			proxy.ErrorHandler = func(w http.ResponseWriter, _ *http.Request, err error) {
				http.Error(w, "视频工作台服务暂时不可用："+err.Error(), http.StatusBadGateway)
			}
			proxy.ServeHTTP(w, r)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func webViewDataPath() string {
	configDir, err := os.UserConfigDir()
	if err != nil {
		log.Fatalf("无法定位 CutPilot 配置目录：%v", err)
	}
	dataDir := filepath.Join(configDir, "CutPilot", "WebView2")
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		log.Fatalf("无法创建 CutPilot WebView2 配置目录：%v", err)
	}
	return dataDir
}

func main() {
	uiAssets, err := fs.Sub(assets, "packages/ui/dist")
	if err != nil {
		log.Fatal(err)
	}
	runtimeAssets, err := fs.Sub(assets, "bin/cutpilot-runtime")
	if err != nil {
		log.Fatal(err)
	}
	launcherAssets, err := fs.Sub(assets, "bin/cutpilot-shell")
	if err != nil {
		log.Fatal(err)
	}
	desktop := &Desktop{uiAssets: uiAssets, runtimeAssets: runtimeAssets, launcherAssets: launcherAssets}
	wailsApp := application.New(application.Options{
		Name: "CutPilot", Description: "本地视频创作与编辑工作台",
		Windows:  application.WindowsOptions{WebviewUserDataPath: webViewDataPath()},
		Services: []application.Service{application.NewService(desktop)},
		Assets: application.AssetOptions{
			Handler:    application.AssetFileServerFS(uiAssets),
			Middleware: desktop.assetMiddleware,
		},
		OnShutdown: func() {
			desktop.mu.Lock()
			defer desktop.mu.Unlock()
			if desktop.server != nil && desktop.server.Process != nil {
				stopProcessTree(desktop.server)
			}
			if desktop.projectAPI != nil {
				_ = desktop.projectAPI.Close()
			}
		},
	})
	desktop.app = wailsApp
	desktop.window = wailsApp.Window.NewWithOptions(application.WebviewWindowOptions{
		Title: "CutPilot", Width: 1600, Height: 1000, Zoom: 1.3,
		BackgroundColour: application.NewRGB(16, 24, 39), URL: "/desktop-shell/ui.html?desktop=1",
	})
	if err := wailsApp.Run(); err != nil {
		log.Fatal(err)
	}
}
