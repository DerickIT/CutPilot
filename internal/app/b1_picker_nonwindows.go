//go:build !windows

package app

import "errors"

type nativeB1SourceVideoPicker struct{}

func newNativeB1SourceVideoPicker() B1SourceVideoPicker { return nativeB1SourceVideoPicker{} }

func (nativeB1SourceVideoPicker) PickSourceVideo() (string, bool, error) {
	return "", false, errors.New("native source video picker is unavailable")
}
