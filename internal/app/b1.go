package app

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"unicode/utf16"

	"example.com/cutpilot/internal/domain"
	"example.com/cutpilot/internal/media"
	"example.com/cutpilot/internal/store"
)

// B1SourceVideoCandidate is deliberately smaller than the persisted source
// reference. The token is opaque to the UI and is valid for one successful
// create/save operation only.
type B1SourceVideoCandidate struct {
	CandidateToken string `json:"candidate_token"`
	DisplayName    string `json:"display_name"`
}

type B1CreateCurrentProjectRequest struct {
	Manuscript           domain.B1Manuscript     `json:"manuscript"`
	SourceVideoCandidate *B1SourceVideoCandidate `json:"source_video_candidate,omitempty"`
}

type B1SourceVideoUpdate struct {
	Op        string                  `json:"op"`
	Candidate *B1SourceVideoCandidate `json:"candidate,omitempty"`
}

type B1SaveCurrentProjectRequest struct {
	ProjectID         string              `json:"project_id"`
	ExpectedRevision  string              `json:"expected_revision"`
	Manuscript        domain.B1Manuscript `json:"manuscript"`
	SourceVideoUpdate B1SourceVideoUpdate `json:"source_video_update"`
}

type B1ProjectResponse struct {
	Project domain.B1Project `json:"project"`
}

type B1SelectSourceVideoResponse struct {
	Cancelled   bool                    `json:"cancelled"`
	SourceVideo *B1SourceVideoCandidate `json:"source_video,omitempty"`
}

// These concrete envelopes keep the Wails binding surface named and stable.
// The frontend adapter unwraps Data and turns Error into a rejected promise.
type B1LoadCurrentProjectResponse struct {
	OK       bool                `json:"ok"`
	Data     *store.B1LoadResult `json:"data,omitempty"`
	Warnings []string            `json:"warnings,omitempty"`
	Error    *Error              `json:"error,omitempty"`
}
type B1SelectSourceVideoEnvelope struct {
	OK       bool                         `json:"ok"`
	Data     *B1SelectSourceVideoResponse `json:"data,omitempty"`
	Warnings []string                     `json:"warnings,omitempty"`
	Error    *Error                       `json:"error,omitempty"`
}
type B1CreateCurrentProjectResponse struct {
	OK       bool               `json:"ok"`
	Data     *B1ProjectResponse `json:"data,omitempty"`
	Warnings []string           `json:"warnings,omitempty"`
	Error    *Error             `json:"error,omitempty"`
}
type B1SaveCurrentProjectResponse struct {
	OK       bool               `json:"ok"`
	Data     *B1ProjectResponse `json:"data,omitempty"`
	Warnings []string           `json:"warnings,omitempty"`
	Error    *Error             `json:"error,omitempty"`
}

// B1SourceVideoPicker is the native file-picker seam. Production uses the
// Windows implementation; tests inject a deterministic picker without Wails.
type B1SourceVideoPicker interface {
	PickSourceVideo() (path string, cancelled bool, err error)
}

type B1SourceVideoPickerFunc func() (path string, cancelled bool, err error)

func (f B1SourceVideoPickerFunc) PickSourceVideo() (string, bool, error) { return f() }

type B1Service struct {
	mu         sync.Mutex
	workbench  *store.B1Store
	picker     B1SourceVideoPicker
	candidates map[string]domain.B1SourceVideo
	closed     bool
	probe      *C1ProbeService
	mediaProbe *media.ProbeService
}

// NewB1Service opens only the isolated Workbench store. An empty configDir
// selects os.UserConfigDir through store.OpenWorkbenchStore.
func NewB1Service(configDir string) (*B1Service, error) {
	return newB1Service(configDir, newNativeB1SourceVideoPicker())
}

// NewB1ServiceWithPicker is the injectable constructor used by application
// tests and by hosts that provide their own native dialog implementation.
func NewB1ServiceWithPicker(configDir string, picker B1SourceVideoPicker) (*B1Service, error) {
	if picker == nil {
		return nil, errors.New("source video picker is required")
	}
	return newB1Service(configDir, picker)
}

func newB1Service(configDir string, picker B1SourceVideoPicker) (*B1Service, error) {
	var (
		workbench *store.B1Store
		err       error
	)
	if configDir == "" {
		workbench, err = store.OpenWorkbenchStore()
	} else {
		workbench, err = store.OpenWorkbenchStoreAt(configDir)
	}
	if err != nil {
		return nil, err
	}
	probe, err := media.NewProbeService(media.ProbeConfig{ExecutablePath: resolveToolPath("CUTPILOT_MEDIA_FFPROBE_PATH", "ffprobe")})
	if err != nil {
		_ = workbench.Close()
		return nil, err
	}
	service := &B1Service{workbench: workbench, picker: picker, candidates: make(map[string]domain.B1SourceVideo), mediaProbe: probe}
	service.probe = newC1ProbeService(service)
	return service, nil
}

// ServiceShutdown releases the isolated Workbench database through Wails' lifecycle
// hook. The method name is intentionally reserved by Wails and is not exposed as
// a frontend API.
func (s *B1Service) ServiceShutdown() error { return s.Close() }

// Close is kept for internal hosts and tests; Wails must use ServiceShutdown.
//
//wails:ignore
func (s *B1Service) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return nil
	}
	s.closed = true
	s.candidates = make(map[string]domain.B1SourceVideo)
	if s.probe != nil {
		s.probe.closeLocked()
	}
	return s.workbench.Close()
}

func (s *B1Service) LoadCurrentProject() B1LoadCurrentProjectResponse {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureOpen(); err != nil {
		return b1LoadFailure(err)
	}
	result, err := s.workbench.LoadCurrentProject(context.Background())
	if err != nil {
		return b1LoadFailure(err)
	}
	return B1LoadCurrentProjectResponse{OK: true, Data: &result}
}

func (s *B1Service) SelectSourceVideo() B1SelectSourceVideoEnvelope {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureOpen(); err != nil {
		return b1SelectFailure(err)
	}
	path, cancelled, err := s.picker.PickSourceVideo()
	if cancelled {
		return B1SelectSourceVideoEnvelope{OK: true, Data: &B1SelectSourceVideoResponse{Cancelled: true}}
	}
	if err != nil {
		return b1SelectFailure(errors.New("source video picker unavailable"))
	}
	source, err := inspectB1SourceVideo(path)
	if err != nil {
		return b1SelectFailure(err)
	}
	token, err := newB1CandidateToken()
	if err != nil {
		return b1SelectFailure(err)
	}
	s.candidates[token] = source
	return B1SelectSourceVideoEnvelope{OK: true, Data: &B1SelectSourceVideoResponse{
		Cancelled:   false,
		SourceVideo: &B1SourceVideoCandidate{CandidateToken: token, DisplayName: source.DisplayName},
	}}
}

func (s *B1Service) CreateCurrentProject(request B1CreateCurrentProjectRequest) B1CreateCurrentProjectResponse {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureOpen(); err != nil {
		return b1CreateFailure(err)
	}
	var source *domain.B1SourceVideo
	var token string
	if request.SourceVideoCandidate != nil {
		candidate, err := s.resolveCandidate(*request.SourceVideoCandidate)
		if err != nil {
			return b1CreateFailure(err)
		}
		source = &candidate
		token = request.SourceVideoCandidate.CandidateToken
	}
	if request.Manuscript.Text == "" && source == nil {
		return b1CreateFailure(domain.ErrB1InvalidManuscript)
	}
	project, err := s.workbench.CreateCurrentProject(context.Background(), request.Manuscript, source)
	if err != nil {
		return b1CreateFailure(err)
	}
	if token != "" {
		delete(s.candidates, token)
	}
	return B1CreateCurrentProjectResponse{OK: true, Data: &B1ProjectResponse{Project: project}}
}

func (s *B1Service) SaveCurrentProject(request B1SaveCurrentProjectRequest) B1SaveCurrentProjectResponse {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.ensureOpen(); err != nil {
		return b1SaveFailure(err)
	}
	var source *domain.B1SourceVideo
	var token string
	switch request.SourceVideoUpdate.Op {
	case "keep":
		current, err := s.workbench.LoadCurrentProject(context.Background())
		if err != nil {
			return b1SaveFailure(err)
		}
		if current.Project == nil {
			return b1SaveFailure(store.ErrB1RevisionConflict)
		}
		source = current.Project.SourceVideo
	case "set":
		if request.SourceVideoUpdate.Candidate == nil {
			return b1SaveFailure(domain.ErrB1InvalidVideoReference)
		}
		candidate, err := s.resolveCandidate(*request.SourceVideoUpdate.Candidate)
		if err != nil {
			return b1SaveFailure(err)
		}
		source = &candidate
		token = request.SourceVideoUpdate.Candidate.CandidateToken
	default:
		return b1SaveFailure(domain.ErrB1InvalidVideoReference)
	}
	project, err := s.workbench.SaveCurrentProject(context.Background(), request.ProjectID, request.ExpectedRevision, request.Manuscript, source)
	if err != nil {
		response := b1SaveFailure(err)
		if errors.Is(err, store.ErrB1RevisionConflict) {
			if current, loadErr := s.workbench.LoadCurrentProject(context.Background()); loadErr == nil && current.Project != nil {
				response.Error.CurrentRevision = current.Project.Revision
			}
		}
		return response
	}
	if token != "" {
		delete(s.candidates, token)
	}
	return B1SaveCurrentProjectResponse{OK: true, Data: &B1ProjectResponse{Project: project}}
}

func (s *B1Service) ensureOpen() error {
	if s.closed || s.workbench == nil {
		return store.ErrB1StorageUnavailable
	}
	return nil
}

func (s *B1Service) resolveCandidate(candidate B1SourceVideoCandidate) (domain.B1SourceVideo, error) {
	if candidate.CandidateToken == "" {
		return domain.B1SourceVideo{}, domain.ErrB1InvalidVideoReference
	}
	source, ok := s.candidates[candidate.CandidateToken]
	if !ok || source.DisplayName != candidate.DisplayName {
		return domain.B1SourceVideo{}, domain.ErrB1InvalidVideoReference
	}
	// Recheck identity at use time. A file may have changed after selection.
	current, err := inspectB1SourceVideo(source.SourcePath)
	if err != nil || current != source {
		return domain.B1SourceVideo{}, domain.ErrB1InvalidVideoReference
	}
	return source, nil
}

func inspectB1SourceVideo(path string) (domain.B1SourceVideo, error) {
	candidate := domain.B1SourceVideo{SourcePath: path}
	if !filepath.IsAbs(path) || len(utf16.Encode([]rune(path))) > domain.B1MaxSourcePathUTF16 {
		return domain.B1SourceVideo{}, domain.ErrB1InvalidVideoReference
	}
	info, err := os.Stat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() < 0 || info.ModTime().UnixNano() < 0 {
		return domain.B1SourceVideo{}, domain.ErrB1InvalidVideoReference
	}
	file, err := os.Open(path)
	if err != nil {
		return domain.B1SourceVideo{}, domain.ErrB1InvalidVideoReference
	}
	_ = file.Close()
	candidate.DisplayName = filepath.Base(path)
	candidate.FileSizeBytes = strconv.FormatInt(info.Size(), 10)
	candidate.ModifiedTimeUnixNS = strconv.FormatInt(info.ModTime().UnixNano(), 10)
	if err := candidate.Validate(); err != nil {
		return domain.B1SourceVideo{}, err
	}
	return candidate, nil
}

func newB1CandidateToken() (string, error) {
	var token [32]byte
	if _, err := rand.Read(token[:]); err != nil {
		return "", store.ErrB1StorageUnavailable
	}
	return hex.EncodeToString(token[:]), nil
}

func b1Error(err error) *Error {
	failure := &Error{Message: "B1 operation failed"}
	switch {
	case errors.Is(err, domain.ErrB1InvalidManuscript):
		failure.Code, failure.Path, failure.Message = "invalid_manuscript", "manuscript", "manuscript is invalid"
	case errors.Is(err, domain.ErrB1InvalidVideoReference):
		failure.Code, failure.Path, failure.Message = "invalid_video_reference", "source_video", "source video reference is invalid or unavailable"
	case errors.Is(err, store.ErrB1ProjectCorrupt):
		failure.Code, failure.Message = "project_corrupt", "saved project is invalid"
	case errors.Is(err, store.ErrB1UnsupportedSchema):
		failure.Code, failure.Message = "unsupported_schema", "saved project schema is not supported"
	case errors.Is(err, store.ErrB1RevisionConflict):
		failure.Code, failure.Path, failure.Message = "revision_conflict", "expected_revision", "project revision changed; reload before saving"
	case errors.Is(err, store.ErrB1StorageUnavailable):
		failure.Code, failure.Message = "storage_unavailable", "project storage is unavailable"
	default:
		failure.Code = "invalid_project"
	}
	return failure
}

func b1LoadFailure(err error) B1LoadCurrentProjectResponse {
	return B1LoadCurrentProjectResponse{OK: false, Error: b1Error(err)}
}
func b1SelectFailure(err error) B1SelectSourceVideoEnvelope {
	return B1SelectSourceVideoEnvelope{OK: false, Error: b1Error(err)}
}
func b1CreateFailure(err error) B1CreateCurrentProjectResponse {
	return B1CreateCurrentProjectResponse{OK: false, Error: b1Error(err)}
}
func b1SaveFailure(err error) B1SaveCurrentProjectResponse {
	return B1SaveCurrentProjectResponse{OK: false, Error: b1Error(err)}
}
