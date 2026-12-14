package main

import (
	"embed"
	"io/fs"
	"net/http"
	"os"
)

//go:embed player/*
var playerAssets embed.FS

// playerHandler exposes only the two verified synthetic outputs, never a directory.
// ServeContent supplies byte ranges for WebView2 seeking.
func playerHandler(full, preview string) http.Handler {
	assets, _ := fs.Sub(playerAssets, "player")
	static := http.FileServer(http.FS(assets))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; media-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		var path string
		switch r.URL.Path {
		case "/full.mp4":
			path = full
		case "/preview.mp4":
			path = preview
		case "/", "/index.html", "/player.js", "/player.css":
			static.ServeHTTP(w, r)
			return
		default:
			http.NotFound(w, r)
			return
		}
		f, err := os.Open(path)
		if err != nil {
			http.Error(w, "合成产物不可用", http.StatusNotFound)
			return
		}
		defer f.Close()
		st, err := f.Stat()
		if err != nil || !st.Mode().IsRegular() {
			http.Error(w, "合成产物不可用", http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "video/mp4")
		http.ServeContent(w, r, "synthetic.mp4", st.ModTime(), f)
	})
}
