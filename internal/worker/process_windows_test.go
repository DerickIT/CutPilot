//go:build windows

package worker

import (
	"os"
	"path/filepath"
	"strconv"
	"testing"

	"golang.org/x/sys/windows"
)

func TestCloseReapsWindowsWorkerDescendant(t *testing.T) {
	cfg := fixture(t, "typed-tree")
	s, err := Start(t.Context(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	data, err := os.ReadFile(filepath.Join(cfg.WorkDir, "child.pid"))
	if err != nil {
		t.Fatal(err)
	}
	pid, err := strconv.ParseUint(string(data), 10, 32)
	if err != nil {
		t.Fatal(err)
	}
	child, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(pid))
	if err != nil {
		t.Fatal(err)
	}
	defer windows.CloseHandle(child)
	if status, _ := windows.WaitForSingleObject(child, 0); status != uint32(windows.WAIT_TIMEOUT) {
		t.Fatal("child already exited")
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	if status, err := windows.WaitForSingleObject(child, 3000); err != nil || status != windows.WAIT_OBJECT_0 {
		t.Fatalf("worker descendant left running: status=%d err=%v", status, err)
	}
}
