//go:build windows

package media

import (
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"syscall"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

// Re-exec only this test as the media tool and its detached descendant. Cover
// both inherited pipes and a detached child with no shared stream handles.
func TestMediaProcessTree(t *testing.T) {
	const role = "CUTPILOT_MEDIA_TREE"
	const run = "-test.run=^TestMediaProcessTree$"
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	switch mode := os.Getenv(role); mode {
	case "descendant":
		if err := os.WriteFile("starting", []byte(strconv.Itoa(os.Getpid())), 0600); err != nil || os.Rename("starting", "ready") != nil {
			os.Exit(2)
		}
		time.Sleep(30 * time.Second) // finite lifetime even if the test host fails
		os.Exit(3)
	case "cancel", "success", "failure":
		child := exec.Command(exe, run)
		child.Env = []string{role + "=descendant"}
		child.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.DETACHED_PROCESS | windows.CREATE_NEW_PROCESS_GROUP}
		if mode != "failure" {
			child.Stdout, child.Stderr = os.Stdout, os.Stderr
		}
		if err := child.Start(); err != nil {
			os.Exit(4)
		}
		// The test holds stdin open until it has a handle to the live child.
		_, _ = io.Copy(io.Discard, os.Stdin)
		if mode == "failure" {
			os.Exit(5)
		}
		_, _ = os.Stdout.WriteString("done")
		os.Exit(0)
	}

	for _, tc := range []struct {
		mode string
		want error
	}{{"cancel", context.Canceled}, {"success", nil}, {"failure", ErrInvalidMedia}} {
		t.Run(tc.mode, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
			defer cancel()
			input, release, err := os.Pipe()
			if err != nil {
				t.Fatal(err)
			}
			defer input.Close()
			defer release.Close()
			cmd := exec.CommandContext(ctx, exe, run)
			cmd.Dir, cmd.Env, cmd.Stdin = t.TempDir(), []string{role + "=" + tc.mode}, input
			done := make(chan error, 1)
			go func() {
				data, err := runProbe(ctx, cmd)
				if err == nil && string(data) != "done" {
					err = errors.New("lost media output")
				}
				done <- err
			}()
			var pid uint64
			for pid == 0 {
				select {
				case err := <-done:
					t.Fatalf("media tool exited before descendant was ready: %v", err)
				case <-ctx.Done():
					t.Fatal(ctx.Err())
				case <-time.After(10 * time.Millisecond):
					data, err := os.ReadFile(filepath.Join(cmd.Dir, "ready"))
					if errors.Is(err, os.ErrNotExist) {
						continue
					}
					if err != nil {
						t.Fatal(err)
					}
					pid, err = strconv.ParseUint(string(data), 10, 32)
					if err != nil {
						t.Fatal(err)
					}
				}
			}
			child, err := windows.OpenProcess(windows.SYNCHRONIZE|windows.PROCESS_TERMINATE, false, uint32(pid))
			if err != nil {
				t.Fatal(err)
			}
			defer windows.CloseHandle(child)
			defer func() {
				if status, _ := windows.WaitForSingleObject(child, 0); status == uint32(windows.WAIT_TIMEOUT) {
					_ = windows.TerminateProcess(child, 1)
				}
			}()
			if status, err := windows.WaitForSingleObject(child, 0); err != nil || status != uint32(windows.WAIT_TIMEOUT) {
				t.Fatalf("descendant not alive: status=%d err=%v", status, err)
			}
			if tc.mode == "cancel" {
				cancel()
			} else {
				release.Close()
			}
			select {
			case err := <-done:
				if !errors.Is(err, tc.want) || cmd.ProcessState == nil || cmd.ProcessState.Success() != (tc.want == nil) {
					t.Fatalf("root=%v err=%v want=%v", cmd.ProcessState, err, tc.want)
				}
			case <-time.After(5 * time.Second):
				t.Fatal("media tool blocked by inherited pipes")
			}
			if status, err := windows.WaitForSingleObject(child, 1000); err != nil || status != windows.WAIT_OBJECT_0 {
				t.Fatalf("detached descendant left running: status=%d err=%v", status, err)
			}
		})
	}
}

func TestMediaProcessPreparation(t *testing.T) {
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	cmd := exec.CommandContext(ctx, exe, "-test.run=^$")
	if err := runMediaCommand(ctx, cmd); !errors.Is(err, context.Canceled) || cmd.Process != nil {
		t.Fatalf("started after cancellation: %v, %v", cmd.Process, err)
	}
	// Let os/exec start, but inject cancellation into the enrollment phase.
	cmd = exec.CommandContext(t.Context(), exe, "-test.run=^$")
	if err := runMediaCommand(ctx, cmd); !errors.Is(err, context.Canceled) || cmd.ProcessState == nil || cmd.ProcessState.Success() {
		t.Fatalf("suspended process not reaped: %v, %v", cmd.ProcessState, err)
	}
}
