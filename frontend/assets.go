//go:build production

// Package frontend embeds only the Vite distribution, never source or node_modules.
package frontend

import (
	"embed"
	"io/fs"
)

//go:embed dist/index.html dist/assets
var bundle embed.FS

func Assets() (fs.FS, error) { return fs.Sub(bundle, "dist") }
