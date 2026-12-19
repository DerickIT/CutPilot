//go:build !windows

package worker

import (
	"os/exec"
	"sync"
	"syscall"
)

type processTree struct {
	cmd  *exec.Cmd
	once sync.Once
}

func prepareProcess(cmd *exec.Cmd) (*processTree, error) {
	p := &processTree{cmd: cmd}
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { p.close(); return cmd.Process.Kill() }
	return p, nil
}
func (p *processTree) attach(cmd *exec.Cmd) error { return nil }
func (p *processTree) close() {
	p.once.Do(func() {
		if p.cmd.Process != nil {
			_ = syscall.Kill(-p.cmd.Process.Pid, syscall.SIGKILL)
		}
	})
}
