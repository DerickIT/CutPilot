//go:build !windows

package app

import "crypto/rand"

func newRunOwner() string     { return rand.Text() }
func ownerExited(string) bool { return false }
