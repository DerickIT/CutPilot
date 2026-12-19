//go:build !windows

package media

import (
	"context"
	"os/exec"
)

func runMediaCommand(_ context.Context, cmd *exec.Cmd) error {
	return cmd.Run()
}
