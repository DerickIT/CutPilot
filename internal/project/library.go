// Package project maps local project IDs to independent project databases.
package project

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"cutpilot/internal/domain"
	"cutpilot/internal/media"
	"cutpilot/internal/store"
)

var (
	idPattern  = regexp.MustCompile(`^prj_[0-9a-f]{32}$`)
	ErrLibrary = errors.New("无法访问本地项目库，请检查存储位置和权限")
	ErrRecord  = errors.New("本地项目记录无效，无法打开")
	ErrName    = errors.New("项目名称需为 1–120 个可见字符")
)

type Summary struct {
	domain.Project
	MissingSource bool `json:"missing_source"`
}

type Library struct {
	root   string
	mu     sync.RWMutex
	create func(context.Context, string, domain.Project) error
	load   func(context.Context, string) (domain.Project, error)
}

func Open(root string) (*Library, error) {
	if !local(root) || os.MkdirAll(root, 0700) != nil {
		return nil, ErrLibrary
	}
	dir, err := filepath.EvalSymlinks(root)
	if err != nil || !local(dir) {
		return nil, ErrLibrary
	}
	return &Library{root: dir, create: store.Create, load: store.Load}, nil
}

func local(path string) bool {
	volume := filepath.VolumeName(path)
	return filepath.IsAbs(path) && len(volume) <= 2 && !strings.ContainsAny(path[len(volume):], ":\x00")
}

func ValidateName(name string) error {
	name = strings.TrimSpace(name)
	if name == "" || !utf8.ValidString(name) || utf8.RuneCountInString(name) > 120 || strings.IndexFunc(name, func(r rune) bool { return unicode.IsControl(r) || unicode.Is(unicode.Cf, r) }) >= 0 {
		return ErrName
	}
	return nil
}

// Create is internal only. The caller supplies a freshly re-probed native selection.
func (l *Library) Create(ctx context.Context, path, name string, info media.Info) (Summary, error) {
	if err := ValidateName(name); err != nil {
		return Summary{}, err
	}
	if !local(path) || info.Width <= 0 || info.Height <= 0 || info.Width == info.Height || info.DurationMS < 30000 || info.DurationMS > 60000 || len(info.SHA256) != 64 {
		return Summary{}, ErrRecord
	}
	if _, err := hex.DecodeString(info.SHA256); err != nil {
		return Summary{}, ErrRecord
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return Summary{}, err
	}
	var b [16]byte
	rand.Read(b[:])
	id := "prj_" + hex.EncodeToString(b[:])
	dir := filepath.Join(l.root, id)
	if os.Mkdir(dir, 0700) != nil {
		return Summary{}, ErrLibrary
	}
	p := domain.Project{
		ID: id, Name: strings.TrimSpace(name), SourcePath: path, SourceHash: info.SHA256,
		DurationMS: info.DurationMS, Width: info.Width, Height: info.Height,
		CreatedAt: time.Now().UTC().Format(time.RFC3339Nano),
	}
	if err := l.create(ctx, filepath.Join(dir, "project.db"), p); err != nil {
		// Never remove a database or anything left by another writer.
		_ = os.Remove(dir)
		return Summary{}, ErrLibrary
	}
	return Summary{Project: p}, nil
}

func (l *Library) Get(ctx context.Context, id string) (Summary, error) {
	l.mu.RLock()
	defer l.mu.RUnlock()
	return l.get(ctx, id)
}

func (l *Library) get(ctx context.Context, id string) (Summary, error) {
	if !idPattern.MatchString(id) {
		return Summary{}, ErrRecord
	}
	dir := filepath.Join(l.root, id)
	stat, err := os.Lstat(dir)
	if err != nil || !stat.IsDir() || stat.Mode()&fs.ModeSymlink != 0 {
		return Summary{}, ErrRecord
	}
	dbPath := filepath.Join(dir, "project.db")
	canonical, err := filepath.EvalSymlinks(dbPath)
	if err != nil || canonical != dbPath {
		return Summary{}, ErrRecord
	}
	p, err := l.load(ctx, dbPath)
	if err != nil || p.ID != id || !local(p.SourcePath) {
		return Summary{}, ErrRecord
	}
	source, err := os.Stat(p.SourcePath)
	return Summary{Project: p, MissingSource: err != nil || !source.Mode().IsRegular()}, nil
}

// DatabasePath is a Go-only capability lookup, never a UI-supplied filename.
// Validate the owned project record and canonical path before returning it.
func (l *Library) DatabasePath(ctx context.Context, id string) (string, error) {
	l.mu.RLock()
	defer l.mu.RUnlock()
	if _, err := l.get(ctx, id); err != nil {
		return "", err
	}
	path := filepath.Join(l.root, id, "project.db")
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() {
		return "", ErrRecord
	}
	return path, nil
}

func (l *Library) List(ctx context.Context) ([]Summary, error) {
	l.mu.RLock()
	defer l.mu.RUnlock()
	entries, err := os.ReadDir(l.root)
	if err != nil {
		return nil, ErrLibrary
	}
	result := make([]Summary, 0, len(entries))
	for _, entry := range entries {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if !entry.IsDir() || !idPattern.MatchString(entry.Name()) {
			continue
		}
		p, err := l.get(ctx, entry.Name())
		if err != nil {
			return nil, err
		}
		result = append(result, p)
	}
	sort.SliceStable(result, func(i, j int) bool {
		a, _ := time.Parse(time.RFC3339Nano, result[i].CreatedAt)
		b, _ := time.Parse(time.RFC3339Nano, result[j].CreatedAt)
		return a.After(b)
	})
	return result, nil
}
