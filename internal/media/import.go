package media

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"

	"example.com/cutpilot/internal/domain"
)

const maxSourceBytes = int64(16 << 30)

// ImportedSource contains validated local source metadata and its initial clip.
type ImportedSource struct {
	Asset domain.Asset
	Clip  domain.Clip
	Probe ProbeResult
}

// ImportSource validates a regular local file, computes its digest, and probes
// media metadata. It does not mutate project state.
func ImportSource(ctx context.Context, probe *ProbeService, path string) (ImportedSource, error) {
	if probe == nil || path == "" {
		return ImportedSource{}, errors.New("media source is required")
	}
	absolute, err := filepath.Abs(path)
	if err != nil {
		return ImportedSource{}, errors.New("media source path is invalid")
	}
	file, err := os.Open(absolute)
	if err != nil {
		return ImportedSource{}, errors.New("media source is unavailable")
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Size() <= 0 || info.Size() > maxSourceBytes {
		return ImportedSource{}, errors.New("media source must be a non-empty regular file within the size limit")
	}
	hasher := sha256.New()
	if _, err := io.Copy(hasher, io.LimitReader(file, maxSourceBytes+1)); err != nil {
		return ImportedSource{}, errors.New("media source could not be read")
	}
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		return ImportedSource{}, errors.New("media source could not be read")
	}
	result, err := probe.Probe(ctx, ProbeRequest{MediaPath: absolute})
	if err != nil {
		var probeError *ProbeError
		if errors.As(err, &probeError) {
			return ImportedSource{}, fmt.Errorf("media probe failed (%s)", probeError.Code)
		}
		return ImportedSource{}, errors.New("media probe failed")
	}
	assetID := hex.EncodeToString(hasher.Sum(nil))[:24]
	asset := domain.Asset{ID: "asset-" + assetID, Role: "main", DurationUS: domain.US(result.DurationUS), SourcePath: absolute, Digest: hex.EncodeToString(hasher.Sum(nil))}
	return ImportedSource{Asset: asset, Clip: domain.Clip{ID: "clip-main", AssetID: asset.ID, Source: domain.Range{Start: 0, End: asset.DurationUS}}, Probe: result}, nil
}
