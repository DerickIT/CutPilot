package app

import (
	"crypto/rand"
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"

	"golang.org/x/sys/windows"
)

func processBirth(h windows.Handle) (uint64, error) {
	var birth, exit, kernel, user windows.Filetime
	err := windows.GetProcessTimes(h, &birth, &exit, &kernel, &user)
	return uint64(birth.HighDateTime)<<32 | uint64(birth.LowDateTime), err
}

func newRunOwner() string {
	birth, err := processBirth(windows.CurrentProcess())
	if err != nil || birth == 0 {
		return rand.Text() // Unverifiable leases cannot be recovered automatically.
	}
	return fmt.Sprintf("win1:%d:%d:%s", os.Getpid(), birth, rand.Text())
}

// Only inspect process identity. Never terminate a PID read from a project.
// PID reuse is not evidence of liveness; access denial is not proof of exit.
func ownerExited(owner string) bool {
	parts := strings.Split(owner, ":")
	if len(parts) != 4 || parts[0] != "win1" || len(parts[3]) < 16 {
		return false
	}
	pid, err := strconv.ParseUint(parts[1], 10, 32)
	if err != nil || pid == 0 {
		return false
	}
	birth, err := strconv.ParseUint(parts[2], 10, 64)
	if err != nil || birth == 0 {
		return false
	}
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION|windows.SYNCHRONIZE, false, uint32(pid))
	if err != nil {
		return errors.Is(err, windows.ERROR_INVALID_PARAMETER)
	}
	defer windows.CloseHandle(h)
	if status, err := windows.WaitForSingleObject(h, 0); err == nil && status == windows.WAIT_OBJECT_0 {
		return true
	}
	current, err := processBirth(h)
	return err == nil && current != 0 && current != birth
}
