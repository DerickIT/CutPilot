//go:build !windows

package preview

// Non-Windows builds are for development tests; only Windows is a release target.
func localDrive(volume string) bool { return volume == "" }
