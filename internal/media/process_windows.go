//go:build windows

package media

import (
	"context"
	"errors"
	"os/exec"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

// runMediaCommand starts a CommandContext suspended so it cannot spawn a
// descendant before joining its own non-breakaway, kill-on-close job.
func runMediaCommand(ctx context.Context, cmd *exec.Cmd) error {
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(job)
	var limits windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
	limits.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if _, err := windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&limits)), uint32(unsafe.Sizeof(limits))); err != nil {
		return err
	}

	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: windows.CREATE_SUSPENDED}
	// os/exec can call Cancel as soon as Start creates the process. Keep the
	// suspended thread alive during enrollment; never close a handle in use.
	ready := make(chan struct{})
	cmd.Cancel = func() error {
		<-ready
		return windows.TerminateJobObject(job, 1)
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	pid := uint32(cmd.Process.Pid)
	process, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE|windows.SYNCHRONIZE, false, pid)
	if err == nil {
		defer windows.CloseHandle(process)
		err = windows.AssignProcessToJobObject(job, process)
	}
	if err == nil {
		err = resumeMediaThread(ctx, pid)
	}
	close(ready)
	if err == nil {
		// Wait for the root independently of os/exec's pipe readers. Even a
		// successful root may leave a detached child holding stdout/stderr.
		_, err = windows.WaitForSingleObject(process, windows.INFINITE)
	}
	if err != nil {
		// A failed enrollment can leave the suspended process *outside* the job.
		_ = cmd.Process.Kill()
	}
	_ = windows.TerminateJobObject(job, 1)
	waitErr := cmd.Wait()
	if err != nil {
		return err
	}
	return waitErr
}

// os/exec closes the primary thread handle. The process has not run yet, so
// the initial thread is the only one it could have created.
func resumeMediaThread(ctx context.Context, pid uint32) error {
	snapshot, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPTHREAD, 0)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(snapshot)
	entry := windows.ThreadEntry32{Size: uint32(unsafe.Sizeof(windows.ThreadEntry32{}))}
	for err = windows.Thread32First(snapshot, &entry); err == nil; err = windows.Thread32Next(snapshot, &entry) {
		if entry.OwnerProcessID != pid {
			continue
		}
		thread, err := windows.OpenThread(windows.THREAD_SUSPEND_RESUME, false, entry.ThreadID)
		if err != nil {
			return err
		}
		defer windows.CloseHandle(thread)
		if err := ctx.Err(); err != nil {
			return err
		}
		count, err := windows.ResumeThread(thread)
		if err == nil && count != 1 {
			return errors.New("unexpected media thread suspension count")
		}
		return err
	}
	return err
}
