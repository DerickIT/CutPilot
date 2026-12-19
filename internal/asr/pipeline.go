package asr

import (
	"context"
	"crypto/sha256"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"

	"cutpilot/internal/consent"
	"cutpilot/internal/domain"
	"cutpilot/internal/media"
)

// GroqScope describes the one preset supported by this adapter. A different
// configured model or endpoint must never silently fall back to this preset.
func GroqScope(p domain.Project) consent.Scope {
	return consent.Scope{ProjectID: p.ID, SourceHash: p.SourceHash, Purpose: "analysis", Recipient: "Groq", Endpoint: GroqEndpoint, Model: GroqModel, Data: consent.Audio}
}

// GroqJob is a Go-only transcribe step, not a Wails binding. The scheduler
// supplies an empty private directory and a permit from the user-initiated run.
// Current reloads the project and provider scope, not a cached UI decision.
type GroqJob struct {
	FFmpeg, FFprobe, WorkDir string
	Gate                     *consent.Gate
	Current                  func(context.Context) (consent.Scope, error)
	Key                      func(context.Context) (string, error)
}

func (j GroqJob) Run(ctx context.Context, p domain.Project, permit consent.Permit) (domain.Transcript, error) {
	return j.run(ctx, p, permit, groqTransport())
}

func (j GroqJob) run(ctx context.Context, p domain.Project, permit consent.Permit, transport http.RoundTripper) (domain.Transcript, error) {
	var zero domain.Transcript
	if err := ctx.Err(); err != nil {
		return zero, err
	}
	check := func() error {
		if j.Gate == nil || j.Current == nil {
			return ErrGroqConsent
		}
		live, err := j.Current(ctx)
		if err != nil || live != GroqScope(p) || j.Gate.Recheck(permit, live) != nil {
			return ErrGroqConsent
		}
		return nil
	}
	if err := check(); err != nil {
		return zero, err
	}
	if j.Key == nil {
		return zero, ErrGroqAuth
	}
	audio, err := media.ExtractAudio(ctx, j.FFmpeg, j.FFprobe, j.WorkDir, p)
	if err != nil {
		return zero, err
	}
	flac, err := readExtracted(j.WorkDir, audio)
	if err != nil {
		return zero, err
	}
	if err := ctx.Err(); err != nil {
		return zero, err
	}
	if err := check(); err != nil {
		return zero, err
	}
	key, err := j.Key(ctx)
	if err != nil {
		return zero, ErrGroqAuth
	}
	return transcribeGroq(ctx, p, flac, key, check, transport)
}

// Recheck the exact bytes going into multipart, then discard the scratch file
// before any network operation. Never upload an arbitrary existing cached file.
func readExtracted(dir string, a media.AudioArtifact) ([]byte, error) {
	const name = "speech.flac"
	if a.Path != filepath.Join(dir, name) || a.Size <= 0 || a.Size > 4<<20 {
		return nil, media.ErrAudioInvalid
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, media.ErrAudioDir
	}
	defer root.Close()
	st, err := root.Lstat(name)
	if err != nil || !st.Mode().IsRegular() || st.Size() != a.Size {
		return nil, media.ErrAudioInvalid
	}
	f, err := root.Open(name)
	if err != nil {
		return nil, media.ErrAudioInvalid
	}
	data, err := io.ReadAll(io.LimitReader(f, a.Size+1))
	if closeErr := f.Close(); err != nil || closeErr != nil || int64(len(data)) != a.Size || fmt.Sprintf("%x", sha256.Sum256(data)) != a.SHA256 {
		return nil, media.ErrAudioInvalid
	}
	current, err := root.Lstat(name)
	if err != nil || !os.SameFile(st, current) || root.Remove(name) != nil {
		return nil, media.ErrAudioDir
	}
	return data, nil
}
