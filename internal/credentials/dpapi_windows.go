//go:build windows

package credentials

import (
	"golang.org/x/sys/windows"
	"runtime"
	"unsafe"
)

func protect(data []byte) ([]byte, error)   { return dpapi(data, false) }
func unprotect(data []byte) ([]byte, error) { return dpapi(data, true) }
func dpapi(data []byte, decrypt bool) ([]byte, error) {
	if len(data) == 0 {
		return nil, ErrStorage
	}
	in := windows.DataBlob{Size: uint32(len(data)), Data: &data[0]}
	var out windows.DataBlob
	var err error
	if decrypt {
		err = windows.CryptUnprotectData(&in, nil, nil, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out)
	} else {
		err = windows.CryptProtectData(&in, nil, nil, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out)
	}
	runtime.KeepAlive(data)
	if err != nil {
		return nil, ErrStorage
	}
	defer windows.LocalFree(windows.Handle(unsafe.Pointer(out.Data)))
	raw := unsafe.Slice(out.Data, int(out.Size))
	result := append([]byte(nil), raw...)
	clear(raw)
	return result, nil
}
