package preview

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"os"
	"path/filepath"
	"strings"

	"cutpilot/internal/domain"
)

const (
	maxBytes  = 4 << 30 // same source limit as media.Probe
	blockSize = 256 << 10
)

type Artifact struct {
	Path   string
	SHA256 string
	Size   int64
}

type source struct {
	url, path string
	revoked   chan struct{}
	info      os.FileInfo
	blocks    [][sha256.Size]byte
	hash      string
	size      int64
}

func (s *source) check(ctx context.Context) error {
	select {
	case <-s.revoked:
		return context.Canceled
	default:
		return ctx.Err()
	}
}

// Reject UNC/device paths, alternate data streams, traversal and links. The
// request URL is deliberately never an input to this function.
func openSource(path string) (*os.File, error) {
	volume := filepath.VolumeName(path)
	if !filepath.IsAbs(path) || len(volume) > 2 || strings.ContainsAny(path[len(volume):], ":\x00") ||
		filepath.Clean(path) != path || !strings.EqualFold(filepath.Ext(path), ".mp4") || !localDrive(volume) {
		return nil, ErrSource
	}
	resolved, err := filepath.EvalSymlinks(path)
	if err != nil || resolved != path {
		return nil, ErrSource
	}
	st, err := os.Lstat(path)
	if err != nil || !st.Mode().IsRegular() || st.Size() <= 0 || st.Size() > maxBytes {
		return nil, ErrSource
	}
	f, err := os.OpenInRoot(filepath.Dir(path), filepath.Base(path))
	if err != nil {
		return nil, ErrSource
	}
	return f, nil
}

func (s *source) unchanged(f *os.File) bool {
	opened, err := f.Stat()
	if err != nil || !s.matches(opened) {
		return false
	}
	current, err := os.Lstat(s.path)
	return err == nil && s.matches(current)
}

func (s *source) matches(info os.FileInfo) bool {
	return info.Mode().IsRegular() && info.Size() == s.info.Size() && info.ModTime().Equal(s.info.ModTime()) && os.SameFile(s.info, info)
}

func (s *source) verify(ctx context.Context, p domain.Project) error {
	if p.ID == "" || len(p.SourceHash) != 2*sha256.Size {
		return ErrSource
	}
	s.hash, s.size = p.SourceHash, 0
	return s.verifyHash(ctx, p.SourceHash, 0)
}

func (s *source) verifyArtifact(ctx context.Context) error {
	if len(s.hash) != 2*sha256.Size || s.size <= 0 || s.size > maxBytes {
		return ErrSource
	}
	return s.verifyHash(ctx, s.hash, s.size)
}

func (s *source) verifyHash(ctx context.Context, expected string, expectedSize int64) error {
	if err := s.check(ctx); err != nil {
		return err
	}
	want, err := hex.DecodeString(expected)
	if err != nil {
		return ErrSource
	}
	f, err := openSource(s.path)
	if err != nil {
		return err
	}
	defer f.Close()
	s.info, err = f.Stat()
	if err != nil || s.info.Size() <= 0 || s.info.Size() > maxBytes || (expectedSize > 0 && s.info.Size() != expectedSize) || !s.unchanged(f) {
		return ErrSource
	}
	// Build a bounded index (512 KiB for a 4 GiB source) in the same pass as
	// the project hash. Seeking verifies only touched blocks, even if a writer
	// has managed to preserve both file size and modification time.
	hash := sha256.New()
	buf := make([]byte, blockSize)
	for left := s.info.Size(); left > 0; {
		if err := s.check(ctx); err != nil {
			return err
		}
		block := buf[:min(left, blockSize)]
		if _, err := io.ReadFull(f, block); err != nil {
			return ErrSource
		}
		hash.Write(block)
		s.blocks = append(s.blocks, sha256.Sum256(block))
		left -= int64(len(block))
	}
	if !bytes.Equal(hash.Sum(nil), want) || !s.unchanged(f) {
		return ErrSource
	}
	return s.check(ctx)
}

// Each request owns its descriptor and one verified block. Never stream bytes
// directly from a mutable file after merely checking its metadata.
type verifiedReader struct {
	ctx context.Context
	*source
	file  *os.File
	block []byte
	index int64
}

func (r *verifiedReader) ReadAt(p []byte, off int64) (int, error) {
	n := 0
	for len(p) > 0 {
		if err := r.check(r.ctx); err != nil {
			return n, err
		}
		if off < 0 || off >= r.info.Size() {
			return n, io.EOF
		}
		idx := off / blockSize
		if r.block == nil || r.index != idx {
			if !r.unchanged(r.file) {
				return n, ErrSource
			}
			start := idx * blockSize
			if r.block == nil {
				r.block = make([]byte, blockSize)
			}
			r.block = r.block[:min(r.info.Size()-start, blockSize)]
			if _, err := r.file.ReadAt(r.block, start); err != nil || sha256.Sum256(r.block) != r.blocks[idx] {
				r.block = nil
				return n, ErrSource
			}
			r.index = idx
			if err := r.check(r.ctx); err != nil {
				return n, err
			}
		}
		k := copy(p, r.block[off%blockSize:])
		n += k
		off += int64(k)
		p = p[k:]
	}
	return n, nil
}
