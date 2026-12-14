//go:build windows

package app

import "github.com/wailsapp/wails/v3/pkg/application"

type nativeB1SourceVideoPicker struct{}

func newNativeB1SourceVideoPicker() B1SourceVideoPicker { return nativeB1SourceVideoPicker{} }

func (nativeB1SourceVideoPicker) PickSourceVideo() (string, bool, error) {
	path, err := application.Get().Dialog.OpenFile().SetTitle("选择本地视频").AddFilter("视频文件", "*.mp4;*.mov;*.webm").PromptForSingleSelection()
	if err != nil {
		return "", false, err
	}
	if path == "" {
		return "", true, nil
	}
	return path, false, nil
}
