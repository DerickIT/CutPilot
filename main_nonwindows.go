//go:build !windows

package main

// CutPilot is currently distributed only for Windows. Keeping a tiny
// non-Windows entrypoint lets cross-platform CI compile the domain packages
// without importing the Wails WebView implementation or platform toolkits.
func main() {}
