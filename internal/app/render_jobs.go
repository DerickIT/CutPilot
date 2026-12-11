//go:build windows

package app

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"example.com/cutpilot/internal/domain"
	"example.com/cutpilot/internal/jobs"
	"example.com/cutpilot/internal/media"
	"example.com/cutpilot/internal/render"
)

type ExportProjectRequest struct {
	ProjectID      string `json:"project_id"`
	SourceRevision string `json:"source_revision"`
}

type ExportProjectResponse struct {
	Job        JobSnapshot `json:"job"`
	OutputPath string      `json:"output_path"`
}

// ExportProject creates a revision-bound render job and runs it asynchronously.
// The output path is stable for a given job, so duplicate requests are idempotent.
func (s *Service) ExportProject(request ExportProjectRequest) Response[ExportProjectResponse] {
	revision, err := parseRevision(request.SourceRevision, "source_revision")
	if err != nil {
		return Failure[ExportProjectResponse](transportError(err, "source_revision"))
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closing {
		return Failure[ExportProjectResponse](Error{Code: "service_closing", Message: "application is shutting down"})
	}
	if err := s.checkProject(request.ProjectID); err != nil {
		return Failure[ExportProjectResponse](transportError(err, "project_id"))
	}
	if revision != s.project.Revision {
		return Failure[ExportProjectResponse](Error{Code: "stale_revision", Path: "source_revision", Message: "source revision does not match current revision"})
	}
	jobID := "export-r" + strconv.FormatUint(revision, 10)
	outputPath, err := exportOutputPath(jobID)
	if err != nil {
		return Failure[ExportProjectResponse](Error{Code: "output_unavailable", Path: "output_path", Message: "export output directory is unavailable"})
	}
	job, created, err := s.jobs.CreateOrGet(jobs.CreateRequest{
		Identity:       request.ProjectID + ":export:" + strconv.FormatUint(revision, 10),
		ID:             jobID,
		Kind:           "export",
		SourceRevision: revision,
		Parameters:     map[string]string{"format": "mp4", "profile": "1080p-h264"},
	})
	if err != nil {
		return Failure[ExportProjectResponse](jobError(err))
	}
	if created {
		s.exportWG.Add(1)
		go s.runExport(job.ID, s.project.State.Clone(), revision, job.RetryCount, outputPath)
	}
	return Success(ExportProjectResponse{Job: toJobSnapshot(request.ProjectID, job), OutputPath: outputPath})
}

func (s *Service) runExport(jobID string, state domain.State, revision uint64, attempt uint, outputPath string) {
	defer s.exportWG.Done()
	s.exportMu.Lock()
	defer s.exportMu.Unlock()
	job, err := s.jobs.Get(jobID)
	if err != nil || job.Status != jobs.StatusPending || job.RetryCount != attempt {
		return
	}
	s.mu.Lock()
	runner := s.exportRunner
	s.mu.Unlock()
	if runner == nil {
		runner = media.ExecRunner{}
	}
	_, runErr := s.jobs.RunWithArtifact(context.Background(), jobID, func(ctx context.Context) error {
		// 每次尝试独立清理输出，取消后的旧尝试不能删除重试结果。
		if err := os.Remove(outputPath); err != nil && !os.IsNotExist(err) {
			return err
		}
		completed := false
		defer func() {
			if !completed {
				_ = os.Remove(outputPath)
			}
		}()
		subtitle, err := os.CreateTemp(filepath.Dir(outputPath), "cutpilot-*.srt")
		if err != nil {
			return err
		}
		subtitlePath := subtitle.Name()
		if err := subtitle.Close(); err != nil {
			_ = os.Remove(subtitlePath)
			return err
		}
		defer os.Remove(subtitlePath)
		plan, err := render.BuildPlan(state, subtitlePath)
		if err != nil {
			return err
		}
		if _, err := s.jobs.Progress(jobID, 25); err != nil {
			return err
		}
		ffmpegPath := strings.TrimSpace(os.Getenv("CUTPILOT_FFMPEG_PATH"))
		if ffmpegPath == "" {
			ffmpegPath = "ffmpeg"
		}
		if _, err := render.Run(ctx, runner, render.Request{FFmpegPath: ffmpegPath, Plan: plan, Subtitle: subtitlePath, Output: outputPath, Mode: render.ModeExport}); err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if _, err := s.jobs.Progress(jobID, 90); err != nil {
			return err
		}
		completed = true
		return nil
	}, &jobs.Artifact{Ref: outputPath, SourceRevision: revision, Metadata: map[string]string{"format": "mp4", "output_path": outputPath}})
	if runErr != nil {
		_ = os.Remove(outputPath)
	}
}

func exportOutputPath(jobID string) (string, error) {
	directory := strings.TrimSpace(os.Getenv("CUTPILOT_EXPORT_DIR"))
	if directory == "" {
		configDir, err := os.UserConfigDir()
		if err != nil {
			return "", err
		}
		directory = filepath.Join(configDir, "CutPilot", "exports")
	}
	if err := os.MkdirAll(directory, 0o700); err != nil {
		return "", err
	}
	info, err := os.Stat(directory)
	if err != nil || !info.IsDir() {
		return "", fmt.Errorf("export directory is unavailable")
	}
	return filepath.Join(directory, filepath.Base(jobID)+".mp4"), nil
}
