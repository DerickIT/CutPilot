package app

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"

	"example.com/cutpilot/internal/domain"
)

func b1TestPicker(path string, cancelled bool, pickerErr error) B1SourceVideoPicker {
	return B1SourceVideoPickerFunc(func() (string, bool, error) {
		return path, cancelled, pickerErr
	})
}

func b1TestVideo(t *testing.T) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "口播.MP4")
	if err := os.WriteFile(path, []byte("video fixture"), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func b1TestService(t *testing.T, picker B1SourceVideoPicker) *B1Service {
	t.Helper()
	service, err := NewB1ServiceWithPicker(t.TempDir(), picker)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = service.ServiceShutdown() })
	return service
}

func b1SelectCandidate(t *testing.T, service *B1Service) B1SourceVideoCandidate {
	t.Helper()
	response := service.SelectSourceVideo()
	if !response.OK || response.Data == nil || response.Data.SourceVideo == nil {
		t.Fatalf("select = %#v", response)
	}
	return *response.Data.SourceVideo
}

func b1Create(t *testing.T, service *B1Service, text string, candidate *B1SourceVideoCandidate) B1ProjectResponse {
	t.Helper()
	response := service.CreateCurrentProject(B1CreateCurrentProjectRequest{
		Manuscript:           domain.B1Manuscript{Text: text},
		SourceVideoCandidate: candidate,
	})
	if !response.OK || response.Data == nil {
		t.Fatalf("create = %#v", response)
	}
	return *response.Data
}

func TestB1CandidateIsConsumedOnce(t *testing.T) {
	path := b1TestVideo(t)
	service := b1TestService(t, b1TestPicker(path, false, nil))
	candidate := b1SelectCandidate(t, service)
	created := b1Create(t, service, "稿件", &candidate)

	second := service.SaveCurrentProject(B1SaveCurrentProjectRequest{
		ProjectID:         created.Project.ProjectID,
		ExpectedRevision:  created.Project.Revision,
		Manuscript:        created.Project.Manuscript,
		SourceVideoUpdate: B1SourceVideoUpdate{Op: "set", Candidate: &candidate},
	})
	if second.OK || second.Error == nil || second.Error.Code != "invalid_video_reference" {
		t.Fatalf("reused candidate = %#v", second)
	}
	loaded := service.LoadCurrentProject()
	if !loaded.OK || loaded.Data == nil || loaded.Data.Project == nil || loaded.Data.Project.SourceVideo == nil {
		t.Fatalf("load after reuse = %#v", loaded)
	}
}

func TestB1FailedCreateDoesNotConsumeCandidate(t *testing.T) {
	path := b1TestVideo(t)
	service := b1TestService(t, b1TestPicker(path, false, nil))
	candidate := b1SelectCandidate(t, service)
	tooLarge := strings.Repeat("x", domain.B1MaxManuscriptBytes+1)
	failed := service.CreateCurrentProject(B1CreateCurrentProjectRequest{
		Manuscript:           domain.B1Manuscript{Text: tooLarge},
		SourceVideoCandidate: &candidate,
	})
	if failed.OK || failed.Error == nil || failed.Error.Code != "invalid_manuscript" {
		t.Fatalf("failed create = %#v", failed)
	}
	b1Create(t, service, "失败后重试", &candidate)
}

func TestB1FailedSaveDoesNotConsumeCandidate(t *testing.T) {
	path := b1TestVideo(t)
	service := b1TestService(t, b1TestPicker(path, false, nil))
	created := b1Create(t, service, "初始稿", nil)
	candidate := b1SelectCandidate(t, service)

	failed := service.SaveCurrentProject(B1SaveCurrentProjectRequest{
		ProjectID:         created.Project.ProjectID,
		ExpectedRevision:  "stale",
		Manuscript:        domain.B1Manuscript{Text: "未提交稿"},
		SourceVideoUpdate: B1SourceVideoUpdate{Op: "set", Candidate: &candidate},
	})
	if failed.OK || failed.Error == nil || failed.Error.Code != "revision_conflict" {
		t.Fatalf("failed save = %#v", failed)
	}

	retried := service.SaveCurrentProject(B1SaveCurrentProjectRequest{
		ProjectID:         created.Project.ProjectID,
		ExpectedRevision:  created.Project.Revision,
		Manuscript:        domain.B1Manuscript{Text: "重试成功"},
		SourceVideoUpdate: B1SourceVideoUpdate{Op: "set", Candidate: &candidate},
	})
	if !retried.OK || retried.Data == nil || retried.Data.Project.SourceVideo == nil {
		t.Fatalf("retry after failed save = %#v", retried)
	}
}

func TestB1FakeTokenIsRejected(t *testing.T) {
	service := b1TestService(t, b1TestPicker("", true, nil))
	response := service.CreateCurrentProject(B1CreateCurrentProjectRequest{
		Manuscript: domain.B1Manuscript{Text: "稿件"},
		SourceVideoCandidate: &B1SourceVideoCandidate{
			CandidateToken: "not-issued-by-picker",
			DisplayName:    "video.mp4",
		},
	})
	if response.OK || response.Error == nil || response.Error.Code != "invalid_video_reference" {
		t.Fatalf("fake candidate = %#v", response)
	}
	loaded := service.LoadCurrentProject()
	if !loaded.OK || loaded.Data == nil || loaded.Data.Status != "empty" {
		t.Fatalf("fake token changed project = %#v", loaded)
	}
}

func TestB1PickerCancelHasNoSideEffect(t *testing.T) {
	service := b1TestService(t, b1TestPicker("", true, nil))
	response := service.SelectSourceVideo()
	if !response.OK || response.Data == nil || !response.Data.Cancelled || response.Data.SourceVideo != nil {
		t.Fatalf("cancel = %#v", response)
	}
	if len(service.candidates) != 0 {
		t.Fatalf("cancel stored candidates = %d", len(service.candidates))
	}
	loaded := service.LoadCurrentProject()
	if !loaded.OK || loaded.Data == nil || loaded.Data.Status != "empty" {
		t.Fatalf("cancel changed project = %#v", loaded)
	}
}

func TestB1MetadataChangeRejectsCandidate(t *testing.T) {
	path := b1TestVideo(t)
	service := b1TestService(t, b1TestPicker(path, false, nil))
	candidate := b1SelectCandidate(t, service)
	if err := os.WriteFile(path, []byte("changed video fixture"), 0o600); err != nil {
		t.Fatal(err)
	}
	response := service.CreateCurrentProject(B1CreateCurrentProjectRequest{
		Manuscript:           domain.B1Manuscript{Text: "稿件"},
		SourceVideoCandidate: &candidate,
	})
	if response.OK || response.Error == nil || response.Error.Code != "invalid_video_reference" {
		t.Fatalf("changed metadata = %#v", response)
	}
	loaded := service.LoadCurrentProject()
	if !loaded.OK || loaded.Data == nil || loaded.Data.Status != "empty" {
		t.Fatalf("metadata rejection changed project = %#v", loaded)
	}
}

func TestB1KeepPreservesMissingSourceReference(t *testing.T) {
	path := b1TestVideo(t)
	service := b1TestService(t, b1TestPicker(path, false, nil))
	candidate := b1SelectCandidate(t, service)
	created := b1Create(t, service, "原稿", &candidate)
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}

	saved := service.SaveCurrentProject(B1SaveCurrentProjectRequest{
		ProjectID:         created.Project.ProjectID,
		ExpectedRevision:  created.Project.Revision,
		Manuscript:        domain.B1Manuscript{Text: "更新后的原稿"},
		SourceVideoUpdate: B1SourceVideoUpdate{Op: "keep"},
	})
	if !saved.OK || saved.Data == nil || saved.Data.Project.SourceVideo == nil {
		t.Fatalf("keep missing source = %#v", saved)
	}
	loaded := service.LoadCurrentProject()
	if !loaded.OK || loaded.Data == nil || loaded.Data.Project == nil || loaded.Data.SourceVideoStatus != "missing" {
		t.Fatalf("missing status = %#v", loaded)
	}
	if loaded.Data.Project.Manuscript.Text != "更新后的原稿" || loaded.Data.Project.SourceVideo.SourcePath != saved.Data.Project.SourceVideo.SourcePath {
		t.Fatalf("keep changed persisted source or text = %#v", loaded.Data.Project)
	}
}

func TestB1ReopenRestoresCurrentProject(t *testing.T) {
	directory := t.TempDir()
	service, err := NewB1ServiceWithPicker(directory, b1TestPicker("", true, nil))
	if err != nil {
		t.Fatal(err)
	}
	created := b1Create(t, service, "重开🙂\r\n", nil)
	if err := service.ServiceShutdown(); err != nil {
		t.Fatal(err)
	}

	reopened, err := NewB1ServiceWithPicker(directory, b1TestPicker("", true, nil))
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.ServiceShutdown()
	loaded := reopened.LoadCurrentProject()
	if !loaded.OK || loaded.Data == nil || loaded.Data.Project == nil {
		t.Fatalf("reopen = %#v", loaded)
	}
	if loaded.Data.Project.ProjectID != created.Project.ProjectID || loaded.Data.Project.Revision != "1" || loaded.Data.Project.Manuscript.Text != "重开🙂\r\n" {
		t.Fatalf("reopened project = %#v", loaded.Data.Project)
	}
}

func TestB1RevisionConflictReportsCurrentRevisionWithoutOverwriting(t *testing.T) {
	service := b1TestService(t, b1TestPicker("", true, nil))
	created := b1Create(t, service, "第一版", nil)
	updated := service.SaveCurrentProject(B1SaveCurrentProjectRequest{
		ProjectID:         created.Project.ProjectID,
		ExpectedRevision:  "1",
		Manuscript:        domain.B1Manuscript{Text: "第二版"},
		SourceVideoUpdate: B1SourceVideoUpdate{Op: "keep"},
	})
	if !updated.OK || updated.Data == nil || updated.Data.Project.Revision != "2" {
		t.Fatalf("first save = %#v", updated)
	}

	stale := service.SaveCurrentProject(B1SaveCurrentProjectRequest{
		ProjectID:         created.Project.ProjectID,
		ExpectedRevision:  "1",
		Manuscript:        domain.B1Manuscript{Text: "过期覆盖"},
		SourceVideoUpdate: B1SourceVideoUpdate{Op: "keep"},
	})
	if stale.OK || stale.Error == nil || stale.Error.Code != "revision_conflict" || stale.Error.CurrentRevision != "2" {
		t.Fatalf("stale save = %#v", stale)
	}
	loaded := service.LoadCurrentProject()
	if !loaded.OK || loaded.Data == nil || loaded.Data.Project == nil || loaded.Data.Project.Manuscript.Text != "第二版" || loaded.Data.Project.Revision != "2" {
		t.Fatalf("stale save overwrote project = %#v", loaded)
	}
}

func TestB1ServiceShutdownUsesWailsLifecycle(t *testing.T) {
	var _ application.ServiceShutdown = (*B1Service)(nil)
	typeOfService := reflect.TypeOf(&B1Service{})
	if _, ok := typeOfService.MethodByName("ServiceShutdown"); !ok {
		t.Fatal("B1Service does not implement ServiceShutdown")
	}
}
