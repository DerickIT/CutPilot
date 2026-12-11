//go:build windows

package app

import "example.com/cutpilot/internal/jobs"

// ServiceShutdown 由 Wails 关闭流程调用，等待取消中的导出释放文件后关闭项目。
func (s *Service) ServiceShutdown() error {
	s.mu.Lock()
	s.closing = true
	for _, job := range s.jobs.List() {
		if job.Status == jobs.StatusPending || job.Status == jobs.StatusRunning {
			_, _ = s.jobs.Cancel(job.ID)
		}
	}
	s.mu.Unlock()
	s.exportWG.Wait()
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.store == nil {
		return nil
	}
	err := s.store.Close()
	s.store = nil
	return err
}
