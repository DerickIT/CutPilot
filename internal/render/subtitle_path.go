package render

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
)

func prepareSubtitleFilterPath(path string) (string, func(), error) {
	if !strings.ContainsRune(path, '\'') {
		return path, func() {}, nil
	}
	file, err := os.CreateTemp("", "cutpilot-captions-*.srt")
	if err != nil {
		return "", nil, err
	}
	temporary := file.Name()
	cleanup := func() { _ = os.Remove(temporary) }
	input, err := os.Open(path)
	if err != nil {
		_ = file.Close()
		cleanup()
		return "", nil, err
	}
	_, copyErr := io.Copy(file, input)
	closeInputErr := input.Close()
	closeOutputErr := file.Close()
	if copyErr != nil {
		cleanup()
		return "", nil, copyErr
	}
	if closeInputErr != nil || closeOutputErr != nil {
		cleanup()
		return "", nil, errors.New("close temporary subtitles")
	}
	return filepath.Clean(temporary), cleanup, nil
}
