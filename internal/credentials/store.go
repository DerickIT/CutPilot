// Package credentials stores current-user DPAPI ciphertext, never plaintext.
// Store is an internal dependency, never a Wails service.
package credentials

import (
	"crypto/rand"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"sync"
)

var (
	ErrStorage     = errors.New("无法访问本机安全凭据存储")
	ErrMissing     = errors.New("尚未配置 API Key")
	ErrInvalid     = errors.New("API Key 或凭据类别无效")
	ErrUnsupported = errors.New("安全凭据存储仅支持 Windows DPAPI")
)

type Store struct {
	mu   sync.Mutex
	root *os.Root
}

func Open(dir string) (*Store, error) {
	if !filepath.IsAbs(dir) || len(filepath.VolumeName(dir)) > 2 {
		return nil, ErrStorage
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, ErrStorage
	}
	return &Store{root: root}, nil
}
func (s *Store) Close() error { return s.root.Close() }
func name(kind string) (string, error) {
	if kind != "llm" && kind != "asr" {
		return "", ErrInvalid
	}
	return kind + ".dpapi.v1", nil
}
func (s *Store) Set(kind, secret string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	filename, err := name(kind)
	if err != nil {
		return err
	}
	if len(secret) == 0 || len(secret) > 1024 {
		return ErrInvalid
	}
	for _, r := range secret {
		if r < '!' || r > '~' {
			return ErrInvalid
		}
	}
	plain := []byte(secret)
	defer clear(plain)
	data, err := protect(plain)
	if err != nil {
		return err
	}
	defer clear(data)
	tmp := ".secret-" + rand.Text()
	f, err := s.root.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return ErrStorage
	}
	defer s.root.Remove(tmp)
	_, err = f.Write(data)
	if err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil || closeErr != nil {
		return ErrStorage
	}
	if s.root.Rename(tmp, filename) != nil {
		return ErrStorage
	}
	return nil
}

// Get is for trusted Go request adapters only. Never expose this value to UI/events.
func (s *Store) Get(kind string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	filename, err := name(kind)
	if err != nil {
		return "", err
	}
	st, err := s.root.Lstat(filename)
	if errors.Is(err, fs.ErrNotExist) {
		return "", ErrMissing
	}
	if err != nil || !st.Mode().IsRegular() || st.Size() > 16384 {
		return "", ErrStorage
	}
	f, err := s.root.Open(filename)
	if err != nil {
		return "", ErrStorage
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, 16385))
	if err != nil || len(data) > 16384 {
		return "", ErrStorage
	}
	plain, err := unprotect(data)
	if err != nil {
		return "", err
	}
	defer clear(plain)
	if len(plain) == 0 || len(plain) > 1024 {
		return "", ErrStorage
	}
	return string(plain), nil
}
func (s *Store) Delete(kind string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	filename, err := name(kind)
	if err != nil {
		return err
	}
	if err = s.root.Remove(filename); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return ErrStorage
	}
	return nil
}
