// Package contracts embeds the versioned schemas shipped with the application.
package contracts

import "embed"

//go:embed *.schema.json
var Schemas embed.FS
