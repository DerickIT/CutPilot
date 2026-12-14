package app

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"strconv"
	"sync"
	"time"

	"example.com/cutpilot/internal/domain"
	"example.com/cutpilot/internal/media"
)

const (
	c1ProbeDeadline      = 30 * time.Second
	c1MaxProbeOperations = 64
	c1MaxProbeWorkers    = 4
)

type C1ProbeSource struct {
	Kind             string `json:"kind"`
	CandidateToken   string `json:"candidate_token,omitempty"`
	ProjectID        string `json:"project_id,omitempty"`
	ExpectedRevision string `json:"expected_revision,omitempty"`
}

type C1StartSourceVideoProbeRequest struct {
	Source C1ProbeSource `json:"source"`
}

type C1ProbeStream struct {
	Index     int    `json:"index"`
	CodecName string `json:"codec_name"`
	Width     int    `json:"width,omitempty"`
	Height    int    `json:"height,omitempty"`
	Rotation  *int   `json:"rotation,omitempty"`
}

type C1AudioStream struct {
	Index     int    `json:"index"`
	CodecName string `json:"codec_name"`
}

type C1ProbeMetadata struct {
	SchemaVersion int `json:"schema_version"`
	Source        struct {
		DisplayName        string `json:"display_name"`
		FileSizeBytes      string `json:"file_size_bytes"`
		ModifiedTimeUnixNS string `json:"modified_time_unix_ns"`
	} `json:"source"`
	DurationUS   string          `json:"duration_us"`
	FormatName   string          `json:"format_name"`
	VideoStreams []C1ProbeStream `json:"video_streams"`
	AudioStreams []C1AudioStream `json:"audio_streams"`
}

type C1ProbeOperation struct {
	OperationID string           `json:"operation_id"`
	Status      string           `json:"status"`
	SourceKind  string           `json:"source_kind"`
	Media       *C1ProbeMetadata `json:"media,omitempty"`
	Error       *Error           `json:"error,omitempty"`
}

type C1ProbeOperationResponse struct {
	OK       bool              `json:"ok"`
	Data     *C1ProbeOperation `json:"data,omitempty"`
	Warnings []string          `json:"warnings,omitempty"`
	Error    *Error            `json:"error,omitempty"`
}

type c1ProbeOperation struct {
	operation C1ProbeOperation
	cancel    context.CancelFunc
	done      chan struct{}
	source    C1ProbeSource
	expected  domain.B1SourceVideo
}

type C1ProbeService struct {
	owner    *B1Service
	mu       sync.Mutex
	ops      map[string]*c1ProbeOperation
	order    []string
	workers  int
	deadline time.Duration
}

func newC1ProbeService(owner *B1Service) *C1ProbeService {
	return &C1ProbeService{owner: owner, ops: make(map[string]*c1ProbeOperation), deadline: c1ProbeDeadline}
}

func (s *C1ProbeService) closeLocked() {
	if s == nil {
		return
	}
	s.mu.Lock()
	for _, op := range s.ops {
		if op.operation.Status == "running" {
			op.operation.Status = "cancelled"
			op.operation.Error = c1Error("probe_cancelled", "probe was cancelled")
			op.cancel()
		}
	}
	s.ops = make(map[string]*c1ProbeOperation)
	s.order = nil
	s.mu.Unlock()
}

func (s *B1Service) ensureC1() *C1ProbeService {
	if s.probe == nil {
		s.probe = newC1ProbeService(s)
	}
	return s.probe
}

func (s *B1Service) StartSourceVideoProbe(request C1StartSourceVideoProbeRequest) C1ProbeOperationResponse {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return c1Failure(c1Error("service_closing", "probe service is closing"))
	}
	if err := s.ensureOpen(); err != nil {
		return c1Failure(b1C1Error(err))
	}
	return s.ensureC1().startLocked(request)
}

func (s *C1ProbeService) startLocked(request C1StartSourceVideoProbeRequest) C1ProbeOperationResponse {
	if request.Source.Kind != "candidate" && request.Source.Kind != "current" {
		return c1Failure(c1Error("invalid_input", "probe source is invalid"))
	}
	path, identity, err := s.owner.resolveC1SourceLocked(request.Source)
	if err != nil {
		return c1Failure(b1C1Error(err))
	}
	id, err := newC1OperationID()
	if err != nil {
		return c1Failure(c1Error("probe_failed", "could not create probe operation"))
	}
	if err := c1CheckSource(identity); err != nil {
		return c1Failure(b1C1Error(err))
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	// Cancelled workers still count until their process actually exits. This
	// prevents repeated Start/Cancel calls from spawning unbounded processes.
	if s.workers >= c1MaxProbeWorkers {
		return c1Failure(c1Error("probe_failed", "too many media probes are active; retry later"))
	}
	for len(s.ops) >= c1MaxProbeOperations {
		evicted := false
		for i, oldID := range s.order {
			old := s.ops[oldID]
			select {
			case <-old.done:
				delete(s.ops, oldID)
				s.order = append(s.order[:i], s.order[i+1:]...)
				evicted = true
			default:
			}
			if evicted {
				break
			}
		}
		if !evicted {
			return c1Failure(c1Error("probe_failed", "media probe registry is full; retry later"))
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), s.deadline)
	op := &c1ProbeOperation{
		operation: C1ProbeOperation{OperationID: id, Status: "running", SourceKind: request.Source.Kind},
		cancel:    cancel, done: make(chan struct{}), source: request.Source, expected: identity,
	}
	s.ops[id] = op
	s.order = append(s.order, id)
	s.workers++
	// Take the response snapshot before the worker can mutate the operation.
	response := C1ProbeOperationResponse{OK: true, Data: cloneC1Operation(op.operation)}
	stop := context.AfterFunc(ctx, func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		if op.operation.Status == "running" {
			op.operation.Status = "failed"
			op.operation.Error = c1ProbeError(ctx.Err(), ctx)
		}
	})
	go func() {
		defer stop()
		s.run(op, ctx, cancel, path, identity, request.Source)
	}()
	return response
}

func (s *C1ProbeService) run(op *c1ProbeOperation, ctx context.Context, cancel context.CancelFunc, path string, expected domain.B1SourceVideo, source C1ProbeSource) {
	defer close(op.done)
	defer cancel()
	defer func() {
		s.mu.Lock()
		s.workers--
		s.mu.Unlock()
	}()
	result, err := s.owner.mediaProbe.ProbeBasic(ctx, media.ProbeRequest{MediaPath: path})
	if err == nil && ctx.Err() == nil {
		current, checkErr := inspectB1SourceVideo(path)
		if checkErr != nil {
			err = c1SourceCheckError(expected)
		} else if current != expected {
			err = errors.New("source_video_changed")
		}
	}
	// For current sources, hold the owner lock through the operation publication.
	// This closes the window in which a concurrent B1 save could commit a new
	// revision after validation but before the completed result became visible.
	if source.Kind == "current" {
		s.owner.mu.Lock()
		defer s.owner.mu.Unlock()
		if err == nil && ctx.Err() == nil {
			loaded, loadErr := s.owner.workbench.LoadCurrentProject(context.Background())
			if loadErr != nil || loaded.Project == nil || loaded.Project.ProjectID != source.ProjectID {
				err = errors.New("project_mismatch")
			} else if loaded.Project.Revision != source.ExpectedRevision {
				err = errors.New("stale_revision")
			} else if loaded.Project.SourceVideo == nil || *loaded.Project.SourceVideo != expected {
				err = errors.New("source_video_changed")
			}
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if op.operation.Status != "running" {
		return
	}
	if ctx.Err() != nil {
		op.operation.Status = "failed"
		op.operation.Error = c1ProbeError(ctx.Err(), ctx)
		return
	}
	if err != nil {
		op.operation.Status = "failed"
		op.operation.Error = c1ProbeError(err, ctx)
		return
	}
	metadata := c1ProjectMetadata(expected, result)
	op.operation.Status = "completed"
	op.operation.Media = &metadata
}

func (s *B1Service) GetSourceVideoProbe(operationID string) C1ProbeOperationResponse {
	if operationID == "" {
		return c1Failure(c1Error("invalid_input", "operation_id is required"))
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return c1Failure(c1Error("service_closing", "probe service is closing"))
	}
	if s.probe == nil {
		return c1Failure(c1Error("operation_not_found", "probe operation was not found"))
	}
	return s.probe.get(operationID)
}

func (s *C1ProbeService) get(operationID string) C1ProbeOperationResponse {
	s.mu.Lock()
	defer s.mu.Unlock()
	op, ok := s.ops[operationID]
	if !ok {
		return c1Failure(c1Error("operation_not_found", "probe operation was not found"))
	}
	return C1ProbeOperationResponse{OK: true, Data: cloneC1Operation(op.operation)}
}

func (s *B1Service) CancelSourceVideoProbe(operationID string) C1ProbeOperationResponse {
	if operationID == "" {
		return c1Failure(c1Error("invalid_input", "operation_id is required"))
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return c1Failure(c1Error("service_closing", "probe service is closing"))
	}
	if s.probe == nil {
		return c1Failure(c1Error("operation_not_found", "probe operation was not found"))
	}
	return s.probe.cancelOperation(operationID)
}

func (s *C1ProbeService) cancelOperation(operationID string) C1ProbeOperationResponse {
	s.mu.Lock()
	defer s.mu.Unlock()
	op, ok := s.ops[operationID]
	if !ok {
		return c1Failure(c1Error("operation_not_found", "probe operation was not found"))
	}
	if op.operation.Status != "running" {
		return C1ProbeOperationResponse{OK: false, Data: cloneC1Operation(op.operation), Error: c1Error("operation_not_active", "probe operation is not active")}
	}
	op.operation.Status = "cancelled"
	op.operation.Error = c1Error("probe_cancelled", "probe was cancelled")
	op.cancel()
	return C1ProbeOperationResponse{OK: true, Data: cloneC1Operation(op.operation)}
}

func (s *B1Service) resolveC1SourceLocked(source C1ProbeSource) (string, domain.B1SourceVideo, error) {
	var identity domain.B1SourceVideo
	switch source.Kind {
	case "candidate":
		if source.CandidateToken == "" || source.ProjectID != "" || source.ExpectedRevision != "" {
			return "", identity, errors.New("invalid_input")
		}
		var ok bool
		identity, ok = s.candidates[source.CandidateToken]
		if !ok {
			return "", identity, domain.ErrB1InvalidVideoReference
		}
	case "current":
		if source.ProjectID == "" || source.ExpectedRevision == "" || source.CandidateToken != "" {
			return "", identity, errors.New("invalid_input")
		}
		if !canonicalC1Revision(source.ExpectedRevision) {
			return "", identity, errors.New("invalid_input")
		}
		loaded, err := s.workbench.LoadCurrentProject(context.Background())
		if err != nil {
			return "", identity, err
		}
		if loaded.Project == nil {
			return "", identity, errors.New("invalid_input")
		}
		if loaded.Project.ProjectID != source.ProjectID {
			return "", identity, errors.New("project_mismatch")
		}
		if loaded.Project.Revision != source.ExpectedRevision {
			return "", identity, errors.New("stale_revision")
		}
		if loaded.Project.SourceVideo == nil {
			return "", identity, domain.ErrB1InvalidVideoReference
		}
		identity = *loaded.Project.SourceVideo
	default:
		return "", identity, errors.New("invalid_input")
	}
	if err := c1CheckSource(identity); err != nil {
		return "", identity, err
	}
	return identity.SourcePath, identity, nil
}

func canonicalC1Revision(value string) bool {
	if value == "" || (len(value) > 1 && value[0] == '0') {
		return false
	}
	n, err := strconv.ParseInt(value, 10, 64)
	return err == nil && n > 0
}

func c1CheckSource(expected domain.B1SourceVideo) error {
	actual, err := inspectB1SourceVideo(expected.SourcePath)
	if err != nil {
		if _, statErr := os.Stat(expected.SourcePath); errors.Is(statErr, os.ErrNotExist) {
			return errors.New("source_video_missing")
		}
		return errors.New("source_video_unreadable")
	}
	if actual != expected {
		return errors.New("source_video_changed")
	}
	return nil
}

func c1SourceCheckError(expected domain.B1SourceVideo) error { return c1CheckSource(expected) }

func c1ProjectMetadata(source domain.B1SourceVideo, result media.ProbeResult) C1ProbeMetadata {
	metadata := C1ProbeMetadata{SchemaVersion: 1, DurationUS: fmt.Sprintf("%d", result.DurationUS), FormatName: result.Format.FormatName}
	metadata.Source.DisplayName = source.DisplayName
	metadata.Source.FileSizeBytes = source.FileSizeBytes
	metadata.Source.ModifiedTimeUnixNS = source.ModifiedTimeUnixNS
	for _, stream := range result.Streams {
		switch stream.CodecType {
		case "video":
			item := C1ProbeStream{Index: stream.Index, CodecName: stream.CodecName, Width: stream.Width, Height: stream.Height}
			if stream.HasRotation {
				rotation := stream.Rotation
				item.Rotation = &rotation
			}
			metadata.VideoStreams = append(metadata.VideoStreams, item)
		case "audio":
			metadata.AudioStreams = append(metadata.AudioStreams, C1AudioStream{Index: stream.Index, CodecName: stream.CodecName})
		}
	}
	if metadata.VideoStreams == nil {
		metadata.VideoStreams = []C1ProbeStream{}
	}
	if metadata.AudioStreams == nil {
		metadata.AudioStreams = []C1AudioStream{}
	}
	return metadata
}

func cloneC1Operation(value C1ProbeOperation) *C1ProbeOperation {
	copy := value
	if value.Media != nil {
		mediaCopy := *value.Media
		mediaCopy.VideoStreams = append([]C1ProbeStream(nil), value.Media.VideoStreams...)
		mediaCopy.AudioStreams = append([]C1AudioStream(nil), value.Media.AudioStreams...)
		copy.Media = &mediaCopy
	}
	if value.Error != nil {
		errorCopy := *value.Error
		copy.Error = &errorCopy
	}
	return &copy
}

func newC1OperationID() (string, error) {
	var bytes [16]byte
	if _, err := rand.Read(bytes[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(bytes[:]), nil
}

func c1Failure(err *Error) C1ProbeOperationResponse {
	return C1ProbeOperationResponse{OK: false, Error: err}
}
func c1Error(code, message string) *Error { return &Error{Code: code, Message: message} }

func b1C1Error(err error) *Error {
	switch {
	case errors.Is(err, domain.ErrB1InvalidVideoReference):
		return c1Error("invalid_video_reference", "source video reference is invalid or unavailable")
	case errors.Is(err, context.Canceled):
		return c1Error("probe_cancelled", "probe was cancelled")
	}
	switch err.Error() {
	case "invalid_input":
		return c1Error("invalid_input", "probe input is invalid")
	case "project_mismatch":
		return c1Error("project_mismatch", "project does not match current project")
	case "stale_revision":
		return c1Error("stale_revision", "project revision changed; reload before probing")
	case "source_video_missing":
		return c1Error("source_video_missing", "source video is missing")
	case "source_video_unreadable":
		return c1Error("source_video_unreadable", "source video is unreadable")
	case "source_video_changed":
		return c1Error("source_video_changed", "source video changed")
	}
	return b1C1ErrorFallback(err)
}

func b1C1ErrorFallback(err error) *Error {
	if errors.Is(err, media.ErrMissingSource) {
		return c1Error("source_video_missing", "source video is missing")
	}
	return c1Error("probe_failed", "probe could not be started")
}

func c1ProbeError(err error, ctx context.Context) *Error {
	if errors.Is(ctx.Err(), context.DeadlineExceeded) || errors.Is(err, context.DeadlineExceeded) {
		return c1Error("probe_timeout", "probe timed out")
	}
	if errors.Is(err, context.Canceled) {
		return c1Error("probe_cancelled", "probe was cancelled")
	}
	var probeErr *media.ProbeError
	if errors.As(err, &probeErr) {
		switch probeErr.Code {
		case media.ErrorCancelled:
			return c1Error("probe_cancelled", "probe was cancelled")
		case media.ErrorExecutable:
			return c1Error("probe_unavailable", "media probe is unavailable")
		case media.ErrorInvalidOutput:
			return c1Error("media_invalid", "media metadata is invalid")
		case media.ErrorMissingSource:
			return c1Error("source_video_missing", "source video is missing")
		default:
			return c1Error("probe_failed", "media probe failed")
		}
	}
	return b1C1Error(err)
}
