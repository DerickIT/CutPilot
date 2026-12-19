package preview

import (
	"syscall"
	"unsafe"
)

var getDriveType = syscall.NewLazyDLL("kernel32.dll").NewProc("GetDriveTypeW")

// A mapped network drive can look like a local drive letter.
func localDrive(volume string) bool {
	root, err := syscall.UTF16PtrFromString(volume + `\`)
	if err != nil || len(volume) != 2 {
		return false
	}
	kind, _, _ := getDriveType.Call(uintptr(unsafe.Pointer(root)))
	return kind == 2 || kind == 3 || kind == 5 || kind == 6 // removable, fixed, optical or RAM
}
