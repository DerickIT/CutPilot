//go:build windows

package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"

	"example.com/cutpilot/internal/domain"
	"example.com/cutpilot/internal/gateway"
	"example.com/cutpilot/internal/jobs"
	"example.com/cutpilot/internal/media"
	"example.com/cutpilot/internal/store"
	"example.com/cutpilot/internal/transcript"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// Service is the Wails-facing application facade.
type Service struct {
	mu          sync.Mutex
	project     domain.RevisionedState
	jobs        *jobs.Registry
	store       *store.Store
	probe       *media.ProbeService
	transcriber interface {
		Transcribe(context.Context, string, domain.US) ([]byte, error)
	}
	previewRunner media.ProcessRunner
	exportRunner  media.ProcessRunner
	exportWG      sync.WaitGroup
	exportMu      sync.Mutex
	closing       bool
}

func fixtureState() domain.State {
	state := domain.NewState()
	state.Assets["a1"] = domain.Asset{ID: "a1", Role: "main", DurationUS: 10_000_000}
	state.Clips = []domain.Clip{{ID: "c1", AssetID: "a1", Source: domain.Range{Start: 0, End: 10_000_000}}}
	state.Words = []domain.Word{{ID: "w_00001", Source: domain.Range{Start: 100_000, End: 400_000}, Text: "大家好"}}
	state.Overlays = []domain.Overlay{{ID: "o1", TemplateID: "builtin/title-card@0.1.0", Lane: "title", StartUS: 100_000, DurationUS: 1_500_000, Anchor: &domain.Anchor{WordID: "w_00001", OffsetUS: 0}}}
	return state
}

func NewService() *Service {
	project, err := domain.NewRevisionedState("fixture-project", fixtureState())
	if err != nil {
		panic(err)
	}
	return &Service{project: project, jobs: jobs.NewRegistry()}
}

func NewPersistentService(projectDir string) (*Service, error) {
	persistent, err := store.Open(projectDir)
	if err != nil {
		return nil, err
	}
	var project store.Project
	projectID := persistent.ProjectID()
	if projectID == "" {
		projectID = "fixture-project"
		project, err = persistent.Create(context.Background(), projectID, domain.NewState())
	} else {
		project, err = persistent.Load(context.Background(), projectID)
	}
	if err != nil {
		_ = persistent.Close()
		return nil, err
	}
	revisioned, err := domain.NewRevisionedState(project.ProjectID, project.State)
	if err != nil {
		_ = persistent.Close()
		return nil, err
	}
	revisioned.Revision = project.Revision
	return &Service{project: revisioned, jobs: jobs.NewRegistry(), store: persistent}, nil
}

type wireError struct {
	Code    string `json:"code"`
	Path    string `json:"path,omitempty"`
	Message string `json:"message"`
	Hint    string `json:"hint,omitempty"`
}

type projectSummaryData struct {
	ProjectID  string `json:"project_id"`
	Revision   string `json:"revision"`
	DurationUS string `json:"duration_us"`
	AssetCount int    `json:"asset_count"`
	ClipCount  int    `json:"clip_count"`
	WordCount  int    `json:"word_count"`
}

type projectSummaryResponse struct {
	OK       bool                `json:"ok"`
	Data     *projectSummaryData `json:"data,omitempty"`
	Warnings []string            `json:"warnings,omitempty"`
	Error    *wireError          `json:"error,omitempty"`
}

type wireRange struct {
	StartUS string `json:"start_us"`
	EndUS   string `json:"end_us"`
}

type wireAsset struct {
	ID         string `json:"id"`
	Role       string `json:"role"`
	DurationUS string `json:"duration_us"`
	SourcePath string `json:"source_path,omitempty"`
	Digest     string `json:"digest,omitempty"`
}

type wireClip struct {
	ID      string    `json:"id"`
	AssetID string    `json:"asset_id"`
	Source  wireRange `json:"source"`
}

type wireAnchor struct {
	WordID   string `json:"word_id"`
	OffsetUS string `json:"offset_us"`
}

type wireWord struct {
	ID     string    `json:"id"`
	Source wireRange `json:"source"`
	Text   string    `json:"text"`
}

type wireOverlay struct {
	ID         string      `json:"id"`
	TemplateID string      `json:"template_id"`
	Lane       string      `json:"lane"`
	StartUS    string      `json:"start_us"`
	DurationUS string      `json:"duration_us"`
	Anchor     *wireAnchor `json:"anchor,omitempty"`
}

type wireOp struct {
	Kind            string        `json:"kind"`
	Asset           *wireAsset    `json:"asset,omitempty"`
	Clip            *wireClip     `json:"clip,omitempty"`
	Word            *wireWord     `json:"word,omitempty"`
	Overlay         *wireOverlay  `json:"overlay,omitempty"`
	ID              string        `json:"id,omitempty"`
	WordID          string        `json:"word_id,omitempty"`
	StartWordID     string        `json:"start_word_id,omitempty"`
	EndWordID       string        `json:"end_word_id,omitempty"`
	Reason          string        `json:"reason,omitempty"`
	Confidence      float64       `json:"confidence,omitempty"`
	Text            string        `json:"text,omitempty"`
	Words           []wireWord    `json:"words,omitempty"`
	Source          wireRange     `json:"source,omitempty"`
	Range           wireRange     `json:"range,omitempty"`
	Index           int           `json:"index,omitempty"`
	OverlaySnapshot []wireOverlay `json:"overlay_snapshot,omitempty"`
	ClipSnapshot    []wireClip    `json:"clip_snapshot,omitempty"`
}

type wireTurn struct {
	ID           string   `json:"id"`
	ProjectID    string   `json:"project_id,omitempty"`
	BaseRevision string   `json:"base_revision,omitempty"`
	Actor        string   `json:"actor,omitempty"`
	Ops          []wireOp `json:"ops"`
}

type rangeRequest struct {
	Range wireRange `json:"range"`
}

type wordsResponse struct {
	Words []wireWord `json:"words"`
}

type wordsEnvelope struct {
	OK       bool           `json:"ok"`
	Data     *wordsResponse `json:"data,omitempty"`
	Warnings []string       `json:"warnings,omitempty"`
	Error    *wireError     `json:"error,omitempty"`
}

type findWordsRequest struct {
	Query string `json:"query"`
}

type scenePlanResponse struct {
	Clips []wireClip `json:"clips"`
}

type scenePlanEnvelope struct {
	OK       bool               `json:"ok"`
	Data     *scenePlanResponse `json:"data,omitempty"`
	Warnings []string           `json:"warnings,omitempty"`
	Error    *wireError         `json:"error,omitempty"`
}

type timelineResponse struct {
	Clips    []wireClip    `json:"clips"`
	Overlays []wireOverlay `json:"overlays"`
}

type timelineEnvelope struct {
	OK       bool              `json:"ok"`
	Data     *timelineResponse `json:"data,omitempty"`
	Warnings []string          `json:"warnings,omitempty"`
	Error    *wireError        `json:"error,omitempty"`
}

type searchTemplatesRequest struct {
	Query string `json:"query"`
}

type templateDescriptor struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type searchTemplatesResponse struct {
	Templates []templateDescriptor `json:"templates"`
}

type searchTemplatesEnvelope struct {
	OK       bool                     `json:"ok"`
	Data     *searchTemplatesResponse `json:"data,omitempty"`
	Warnings []string                 `json:"warnings,omitempty"`
	Error    *wireError               `json:"error,omitempty"`
}

type templateSchemaRequest struct {
	TemplateID string `json:"template_id"`
}

type templateSchemaResponse struct {
	Schema json.RawMessage `json:"schema"`
}

type templateSchemaEnvelope struct {
	OK       bool                    `json:"ok"`
	Data     *templateSchemaResponse `json:"data,omitempty"`
	Warnings []string                `json:"warnings,omitempty"`
	Error    *wireError              `json:"error,omitempty"`
}

type cleanupProposalsResponse struct {
	Ops []wireOp `json:"ops"`
}

type cleanupProposalsEnvelope struct {
	OK       bool                      `json:"ok"`
	Data     *cleanupProposalsResponse `json:"data,omitempty"`
	Warnings []string                  `json:"warnings,omitempty"`
	Error    *wireError                `json:"error,omitempty"`
}

type dispatchTurnRequest struct {
	Turn wireTurn `json:"turn"`
}

type dispatchTurnResponse struct {
	Turn     wireTurn `json:"turn"`
	Revision string   `json:"revision"`
}

type dispatchTurnEnvelope struct {
	OK       bool                  `json:"ok"`
	Data     *dispatchTurnResponse `json:"data,omitempty"`
	Warnings []string              `json:"warnings,omitempty"`
	Error    *wireError            `json:"error,omitempty"`
}

type importProjectRequest struct {
	ProjectID      string           `json:"project_id"`
	VideoPath      string           `json:"video_path"`
	TranscriptJSON []byte           `json:"transcript_json"`
	BaseRevision   *uint64          `json:"-"`
	Overlays       []domain.Overlay `json:"-"`
}
type importProjectDocumentRequest struct {
	ProjectID    string `json:"project_id"`
	VideoPath    string `json:"video_path"`
	DocumentPath string `json:"document_path"`
}

type importProjectData struct {
	ProjectID  string `json:"project_id"`
	Revision   string `json:"revision"`
	AssetID    string `json:"asset_id"`
	DurationUS string `json:"duration_us"`
	WordCount  int    `json:"word_count"`
}

type importProjectEnvelope struct {
	OK       bool               `json:"ok"`
	Data     *importProjectData `json:"data,omitempty"`
	Warnings []string           `json:"warnings,omitempty"`
	Error    *wireError         `json:"error,omitempty"`
}

// recoveryStatusData describes the current project and its persisted source
// media. Source availability is read-only and never changes canonical state.
type recoveryStatusData struct {
	ProjectID       string `json:"project_id"`
	Revision        string `json:"revision"`
	AssetID         string `json:"asset_id,omitempty"`
	SourcePath      string `json:"source_path,omitempty"`
	SourceAvailable bool   `json:"source_available"`
	Digest          string `json:"digest,omitempty"`
	SourceStatus    string `json:"source_status"`
	Status          string `json:"status"`
}

type recoveryStatusResponse struct {
	OK       bool                `json:"ok"`
	Data     *recoveryStatusData `json:"data,omitempty"`
	Warnings []string            `json:"warnings,omitempty"`
	Error    *wireError          `json:"error,omitempty"`
}

func okRecovery(data recoveryStatusData, warnings ...string) recoveryStatusResponse {
	return recoveryStatusResponse{OK: true, Data: &data, Warnings: warnings}
}

// ProjectRecovery reports the persisted project identity and source media
// availability after startup. A missing source is represented by
// status="missing_media" and source_available=false.
func (s *Service) ProjectRecovery() recoveryStatusResponse {
	s.mu.Lock()
	defer s.mu.Unlock()

	data := recoveryStatusData{
		ProjectID:    s.project.ProjectID,
		Revision:     strconv.FormatUint(s.project.Revision, 10),
		Status:       "missing_media",
		SourceStatus: "missing",
	}
	var asset *domain.Asset
	for _, candidate := range s.project.State.Assets {
		if candidate.Role != "main" || (asset != nil && candidate.ID >= asset.ID) {
			continue
		}
		copy := candidate
		asset = &copy
	}
	if asset == nil {
		return okRecovery(data, "source_missing")
	}
	data.AssetID = asset.ID
	data.SourcePath = asset.SourcePath
	data.Digest = asset.Digest
	if asset.SourcePath != "" {
		if info, err := os.Stat(asset.SourcePath); err == nil && info.Mode().IsRegular() {
			data.SourceAvailable = true
			data.Status = "ready"
			data.SourceStatus = "available"
			return okRecovery(data)
		}
	}
	return okRecovery(data, "source_missing")
}

func okProjectSummary(data projectSummaryData) projectSummaryResponse {
	return projectSummaryResponse{OK: true, Data: &data}
}

func okWords(data wordsResponse) wordsEnvelope { return wordsEnvelope{OK: true, Data: &data} }
func okScenePlan(data scenePlanResponse) scenePlanEnvelope {
	return scenePlanEnvelope{OK: true, Data: &data}
}
func okTimeline(data timelineResponse) timelineEnvelope {
	return timelineEnvelope{OK: true, Data: &data}
}
func okTemplates(data searchTemplatesResponse) searchTemplatesEnvelope {
	return searchTemplatesEnvelope{OK: true, Data: &data}
}
func okSchema(data templateSchemaResponse) templateSchemaEnvelope {
	return templateSchemaEnvelope{OK: true, Data: &data}
}
func okCleanup(data cleanupProposalsResponse) cleanupProposalsEnvelope {
	return cleanupProposalsEnvelope{OK: true, Data: &data}
}
func okDispatch(data dispatchTurnResponse) dispatchTurnEnvelope {
	return dispatchTurnEnvelope{OK: true, Data: &data}
}
func okImport(data importProjectData) importProjectEnvelope {
	return importProjectEnvelope{OK: true, Data: &data}
}

func failProjectSummary(err wireError) projectSummaryResponse {
	return projectSummaryResponse{Error: &err}
}
func failWords(err wireError) wordsEnvelope         { return wordsEnvelope{Error: &err} }
func failScenePlan(err wireError) scenePlanEnvelope { return scenePlanEnvelope{Error: &err} }
func failTimeline(err wireError) timelineEnvelope   { return timelineEnvelope{Error: &err} }
func failTemplates(err wireError) searchTemplatesEnvelope {
	return searchTemplatesEnvelope{Error: &err}
}
func failSchema(err wireError) templateSchemaEnvelope { return templateSchemaEnvelope{Error: &err} }
func failCleanup(err wireError) cleanupProposalsEnvelope {
	return cleanupProposalsEnvelope{Error: &err}
}
func failDispatch(err wireError) dispatchTurnEnvelope { return dispatchTurnEnvelope{Error: &err} }
func (s *Service) SelectMediaFile() string {
	result, err := application.Get().Dialog.OpenFile().SetTitle("选择本地视频").AddFilter("视频文件", "*.mp4;*.mov;*.mkv;*.avi").PromptForSingleSelection()
	if err != nil {
		return ""
	}
	return result
}

func (s *Service) SelectTranscriptFile() string {
	result, err := application.Get().Dialog.OpenFile().SetTitle("选择 timed JSON 转写").AddFilter("JSON 文件", "*.json").PromptForSingleSelection()
	if err != nil {
		return ""
	}
	return result
}
func (s *Service) SelectDocumentFile() string {
	result, err := application.Get().Dialog.OpenFile().SetTitle("选择普通文稿").AddFilter("文稿文件", "*.txt;*.md").PromptForSingleSelection()
	if err != nil {
		return ""
	}
	return result
}

type importProjectFilesRequest struct {
	ProjectID      string `json:"project_id"`
	VideoPath      string `json:"video_path"`
	TranscriptPath string `json:"transcript_path"`
}
type importProjectVideoRequest struct {
	ProjectID string `json:"project_id"`
	VideoPath string `json:"video_path"`
}

func (s *Service) ImportProjectGateway(request importProjectVideoRequest) importProjectEnvelope {
	return s.ImportProjectVideo(request)
}

func (s *Service) ImportProjectDocument(request importProjectDocumentRequest) importProjectEnvelope {
	file, err := os.Open(request.DocumentPath)
	if err != nil {
		return importProjectEnvelope{Error: &wireError{Code: "document_unavailable", Path: "document_path", Message: "manuscript file is unavailable"}}
	}
	defer file.Close()
	data, err := transcript.ReadBounded(file)
	if err != nil {
		return importProjectEnvelope{Error: &wireError{Code: "document_invalid", Path: "document_path", Message: err.Error()}}
	}
	s.mu.Lock()
	probe := s.probe
	s.mu.Unlock()
	if probe == nil {
		probe, err = media.NewProbeService(media.ProbeConfig{ExecutablePath: resolveToolPath("CUTPILOT_MEDIA_FFPROBE_PATH", "ffprobe")})
		if err != nil {
			return importProjectEnvelope{Error: &wireError{Code: "probe_failed", Path: "video_path", Message: "media probe is unavailable"}}
		}
	}
	imported, err := media.ImportSource(context.Background(), probe, request.VideoPath)
	if err != nil {
		return importProjectEnvelope{Error: &wireError{Code: "media_unavailable", Path: "video_path", Message: err.Error()}}
	}
	transcriptJSON, overlays, err := buildDocumentTranscript(data, domain.US(imported.Probe.DurationUS))
	if err != nil {
		return importProjectEnvelope{Error: &wireError{Code: "document_invalid", Path: "document_path", Message: err.Error()}}
	}
	return s.ImportProject(importProjectRequest{ProjectID: request.ProjectID, VideoPath: request.VideoPath, TranscriptJSON: transcriptJSON, Overlays: overlays})
}

// ImportProjectVideo probes local media, generates a strict timed transcript
// with the configured local faster-whisper runtime, then commits one import Turn.
func (s *Service) ImportProjectVideo(request importProjectVideoRequest) importProjectEnvelope {
	if strings.TrimSpace(request.ProjectID) == "" {
		return importProjectEnvelope{Error: &wireError{Code: "project_id_required", Path: "project_id", Message: "project id is required"}}
	}
	s.mu.Lock()
	if s.closing {
		s.mu.Unlock()
		return importProjectEnvelope{Error: &wireError{Code: "service_closing", Path: "project", Message: "service is closing"}}
	}
	if request.ProjectID != s.project.ProjectID {
		s.mu.Unlock()
		return importProjectEnvelope{Error: &wireError{Code: "project_mismatch", Path: "project_id", Message: "project id does not match the current project"}}
	}
	probe := s.probe
	transcriber := s.transcriber
	baseRevision := s.project.Revision
	s.mu.Unlock()
	if probe == nil {
		var err error
		probe, err = media.NewProbeService(media.ProbeConfig{ExecutablePath: resolveToolPath("CUTPILOT_MEDIA_FFPROBE_PATH", "ffprobe")})
		if err != nil {
			return importProjectEnvelope{Error: &wireError{Code: "probe_failed", Path: "video_path", Message: "media probe is unavailable"}}
		}
	}
	imported, err := media.ImportSource(context.Background(), probe, request.VideoPath)
	if err != nil {
		return importProjectEnvelope{Error: &wireError{Code: "media_unavailable", Path: "video_path", Message: err.Error()}}
	}
	if transcriber == nil {
		transcriber, err = gateway.New(gateway.Config{FFmpeg: resolveToolPath("CUTPILOT_MEDIA_FFMPEG_PATH", "ffmpeg")})
		if err != nil {
			return importProjectEnvelope{Error: &wireError{Code: "gateway_unavailable", Path: "video_path", Message: err.Error(), Hint: "start the local AI gateway at http://127.0.0.1:3425"}}
		}
	}
	transcriptJSON, err := transcriber.Transcribe(context.Background(), imported.Asset.SourcePath, imported.Asset.DurationUS)
	if err != nil {
		return importProjectEnvelope{Error: &wireError{Code: "asr_failed", Path: "video_path", Message: err.Error()}}
	}
	return s.ImportProject(importProjectRequest{ProjectID: request.ProjectID, VideoPath: request.VideoPath, TranscriptJSON: transcriptJSON, BaseRevision: &baseRevision})
}

func (s *Service) ImportProjectFiles(request importProjectFilesRequest) importProjectEnvelope {
	file, err := os.Open(request.TranscriptPath)
	if err != nil {
		return importProjectEnvelope{Error: &wireError{Code: "transcript_unavailable", Path: "transcript_path", Message: "timed transcript file is unavailable"}}
	}
	defer file.Close()
	data, err := transcript.ReadBounded(file)
	if err != nil {
		return importProjectEnvelope{Error: &wireError{Code: "transcript_invalid", Path: "transcript_path", Message: err.Error()}}
	}
	return s.ImportProject(importProjectRequest{ProjectID: request.ProjectID, VideoPath: request.VideoPath, TranscriptJSON: data})
}

// ImportProject validates a local video and strict timed transcript before
// committing asset, clip, and words in one durable Turn.
func (s *Service) ImportProject(request importProjectRequest) importProjectEnvelope {
	if strings.TrimSpace(request.ProjectID) == "" {
		return importProjectEnvelope{Error: &wireError{Code: "project_id_required", Path: "project_id", Message: "project id is required"}}
	}
	s.mu.Lock()
	if s.closing {
		s.mu.Unlock()
		return importProjectEnvelope{Error: &wireError{Code: "service_closing", Path: "project", Message: "service is closing"}}
	}
	projectID := s.project.ProjectID
	baseRevision := s.project.Revision
	initialState := s.project.State.Clone()
	configuredProbe := s.probe
	if request.BaseRevision != nil && *request.BaseRevision != baseRevision {
		s.mu.Unlock()
		return importProjectEnvelope{Error: &wireError{Code: "stale_revision", Path: "base_revision", Message: "project changed while local transcription was running"}}
	}
	s.mu.Unlock()
	if request.ProjectID != projectID {
		return importProjectEnvelope{Error: &wireError{Code: "project_mismatch", Path: "project_id", Message: "project id does not match the current project"}}
	}
	probe := configuredProbe
	if probe == nil {
		probePath := resolveToolPath("CUTPILOT_MEDIA_FFPROBE_PATH", "ffprobe")
		var err error
		probe, err = media.NewProbeService(media.ProbeConfig{ExecutablePath: probePath})
		if err != nil {
			return importProjectEnvelope{Error: &wireError{Code: "probe_failed", Path: "video_path", Message: "media probe is unavailable"}}
		}
	}
	imported, err := media.ImportSource(context.Background(), probe, request.VideoPath)
	if err != nil {
		return importProjectEnvelope{Error: &wireError{Code: "media_unavailable", Path: "video_path", Message: err.Error()}}
	}
	words, err := transcript.ParseJSON(request.TranscriptJSON, domain.US(imported.Probe.DurationUS))
	if err != nil {
		return importProjectEnvelope{Error: &wireError{Code: "transcript_invalid", Path: "transcript_json", Message: err.Error()}}
	}
	ops := importResetOps(initialState)
	ops = append(ops,
		domain.Op{Kind: domain.OpAddAsset, Asset: &imported.Asset},
		domain.Op{Kind: domain.OpAddClip, Clip: &imported.Clip},
		domain.Op{Kind: domain.OpSetTranscript, Words: words},
	)
	for _, overlay := range request.Overlays {
		ops = append(ops, domain.Op{Kind: domain.OpAddOverlay, Overlay: &overlay})
	}
	turn := domain.Turn{
		ID:           request.ProjectID + ":import:" + strconv.FormatUint(baseRevision, 10) + ":" + imported.Asset.ID,
		ProjectID:    request.ProjectID,
		BaseRevision: baseRevision,
		Actor:        "import",
		Ops:          ops,
	}
	response := s.DispatchTurn(dispatchTurnRequest{Turn: encodeTurn(turn)})
	if !response.OK {
		return importProjectEnvelope{Error: response.Error}
	}
	return okImport(importProjectData{ProjectID: request.ProjectID, Revision: response.Data.Revision, AssetID: imported.Asset.ID, DurationUS: strconv.FormatInt(int64(imported.Asset.DurationUS), 10), WordCount: len(words)})
}

// importResetOps removes the current project content in dependency order so a
// successful import leaves exactly one main asset, one clip, and its transcript.
func importResetOps(state domain.State) []domain.Op {
	overlayIDs := make([]string, 0, len(state.Overlays))
	for _, overlay := range state.Overlays {
		overlayIDs = append(overlayIDs, overlay.ID)
	}
	sort.Strings(overlayIDs)
	clipIDs := make([]string, 0, len(state.Clips))
	for _, clip := range state.Clips {
		clipIDs = append(clipIDs, clip.ID)
	}
	sort.Strings(clipIDs)
	assetIDs := make([]string, 0, len(state.Assets))
	for id := range state.Assets {
		assetIDs = append(assetIDs, id)
	}
	sort.Strings(assetIDs)
	ops := make([]domain.Op, 0, len(overlayIDs)+len(clipIDs)+len(assetIDs))
	for _, id := range overlayIDs {
		ops = append(ops, domain.Op{Kind: domain.OpRemoveOverlay, ID: id})
	}
	for _, id := range clipIDs {
		ops = append(ops, domain.Op{Kind: domain.OpRemoveClip, ID: id})
	}
	for _, id := range assetIDs {
		ops = append(ops, domain.Op{Kind: domain.OpRemoveAsset, ID: id})
	}
	return ops
}

func (s *Service) ProjectSummary() projectSummaryResponse {
	s.mu.Lock()
	defer s.mu.Unlock()
	duration, err := timelineDuration(s.project.State)
	if err != nil {
		return failProjectSummary(toWireError(err, "clips"))
	}
	return okProjectSummary(projectSummaryData{
		ProjectID: s.project.ProjectID, Revision: strconv.FormatUint(s.project.Revision, 10),
		DurationUS: strconv.FormatInt(int64(duration), 10),
		AssetCount: len(s.project.State.Assets), ClipCount: len(s.project.State.Clips), WordCount: len(s.project.State.Words),
	})
}

func (s *Service) GetTranscriptRange(request rangeRequest) wordsEnvelope {
	rangeValue, err := decodeRange(request.Range)
	if err != nil {
		return failWords(toWireError(err, "range"))
	}
	if !rangeValue.Valid() {
		return failWords(wireError{Code: "invalid_range", Path: "range", Message: "range must be non-empty and non-negative"})
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	words := make([]wireWord, 0)
	for _, word := range s.project.State.Words {
		if word.Source.Overlaps(rangeValue) {
			words = append(words, encodeWord(word))
		}
	}
	return okWords(wordsResponse{Words: words})
}

func (s *Service) FindWords(request findWordsRequest) wordsEnvelope {
	s.mu.Lock()
	defer s.mu.Unlock()
	words := make([]wireWord, 0)
	for _, word := range s.project.State.Words {
		if strings.Contains(word.Text, request.Query) {
			words = append(words, encodeWord(word))
		}
	}
	return okWords(wordsResponse{Words: words})
}

func (s *Service) GetScenePlan() scenePlanEnvelope {
	s.mu.Lock()
	defer s.mu.Unlock()
	return okScenePlan(scenePlanResponse{Clips: encodeClips(s.project.State.Clips)})
}

func (s *Service) GetTimeline() timelineEnvelope {
	s.mu.Lock()
	defer s.mu.Unlock()
	return okTimeline(timelineResponse{Clips: encodeClips(s.project.State.Clips), Overlays: encodeOverlays(s.project.State.Overlays)})
}

func (s *Service) SearchTemplates(request searchTemplatesRequest) searchTemplatesEnvelope {
	all := []templateDescriptor{{ID: "builtin/title-card@0.1.0", Name: "章节标题"}, {ID: "builtin/key-point@0.1.0", Name: "关键点卡片"}}
	if request.Query == "" {
		return okTemplates(searchTemplatesResponse{Templates: all})
	}
	filtered := make([]templateDescriptor, 0, len(all))
	for _, item := range all {
		if strings.Contains(item.ID, request.Query) || strings.Contains(item.Name, request.Query) {
			filtered = append(filtered, item)
		}
	}
	return okTemplates(searchTemplatesResponse{Templates: filtered})
}

func (s *Service) GetTemplateSchema(request templateSchemaRequest) templateSchemaEnvelope {
	if request.TemplateID == "" {
		return failSchema(wireError{Code: "template_id_required", Path: "template_id", Message: "template id is required"})
	}
	return okSchema(templateSchemaResponse{Schema: json.RawMessage(`{"type":"object","properties":{}}`)})
}

const cleanupPauseThresholdUS domain.US = 1_200_000

// cleanupProposalOps returns one deterministic proposal for each adjacent pair
// whose source gap is at least 1.2 seconds. When clips are provided, a gap is
// eligible only while its complete source range remains retained. Confidence
// is intentionally fixed for this rule: the proposal is a timing heuristic,
// not a model prediction.
func cleanupProposalOps(words []domain.Word, clips []domain.Clip) []wireOp {
	ordered := append([]domain.Word(nil), words...)
	sort.SliceStable(ordered, func(i, j int) bool {
		if ordered[i].Source.Start != ordered[j].Source.Start {
			return ordered[i].Source.Start < ordered[j].Source.Start
		}
		if ordered[i].Source.End != ordered[j].Source.End {
			return ordered[i].Source.End < ordered[j].Source.End
		}
		return ordered[i].ID < ordered[j].ID
	})

	proposals := make([]wireOp, 0)
	for i := 1; i < len(ordered); i++ {
		previous, next := ordered[i-1], ordered[i]
		gap := next.Source.Start - previous.Source.End
		if gap < cleanupPauseThresholdUS {
			continue
		}
		if len(clips) > 0 && !sourceRangeRetained(domain.Range{Start: previous.Source.End, End: next.Source.Start}, clips) {
			continue
		}
		proposals = append(proposals, wireOp{
			Kind:        "cleanup_proposal",
			ID:          "cleanup-pause-" + previous.ID + "-" + next.ID,
			StartWordID: previous.ID,
			EndWordID:   next.ID,
			Reason:      "long_pause",
			Confidence:  0.9,
			Source:      wireRange{StartUS: strconv.FormatInt(int64(previous.Source.End), 10), EndUS: strconv.FormatInt(int64(next.Source.Start), 10)},
		})
	}
	return proposals
}

func sourceRangeRetained(source domain.Range, clips []domain.Clip) bool {
	for _, clip := range clips {
		if source.Start >= clip.Source.Start && source.End <= clip.Source.End {
			return true
		}
	}
	return false
}

func (s *Service) GetCleanupProposals() cleanupProposalsEnvelope {
	s.mu.Lock()
	defer s.mu.Unlock()
	return okCleanup(cleanupProposalsResponse{Ops: cleanupProposalOps(s.project.State.Words, s.project.State.Clips)})
}

// InspectPreviewFrame validates the requested project revision and timestamp,
// then renders a bounded PNG frame from the local source media.
func (s *Service) InspectPreviewFrame(request PreviewFrameRequest) PreviewFrameResponse {
	return s.inspectPreviewFrame(request)
}

func (s *Service) DispatchTurn(request dispatchTurnRequest) dispatchTurnEnvelope {
	turn, err := decodeTurn(request.Turn)
	if err != nil {
		return failDispatch(toWireError(err, "turn"))
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closing {
		return failDispatch(wireError{Code: "service_closing", Path: "turn", Message: "service is closing"})
	}
	if s.store != nil {
		committed, err := s.store.ApplyTurn(context.Background(), turn)
		if err != nil {
			return failDispatch(toWireError(err, "turn"))
		}
		current := committed.Project
		if committed.Duplicate {
			current, err = s.store.Load(context.Background(), turn.ProjectID)
			if err != nil {
				return failDispatch(toWireError(err, "turn"))
			}
		}
		next, err := domain.NewRevisionedState(current.ProjectID, current.State)
		if err != nil {
			return failDispatch(toWireError(err, "turn"))
		}
		next.Revision = current.Revision
		s.project = next
		return okDispatch(dispatchTurnResponse{Turn: encodeTurn(turn), Revision: strconv.FormatUint(current.Revision, 10)})
	}
	next, _, err := domain.ApplyRevisionTurn(s.project, turn)
	if err != nil {
		return failDispatch(toWireError(err, "turn"))
	}
	s.project = next
	return okDispatch(dispatchTurnResponse{Turn: encodeTurn(turn), Revision: strconv.FormatUint(next.Revision, 10)})
}

func timelineDuration(state domain.State) (domain.US, error) {
	segments, err := domain.TimelineSegments(state.Clips)
	if err != nil {
		return 0, err
	}
	if len(segments) == 0 {
		return 0, nil
	}
	return segments[len(segments)-1].Timeline.End, nil
}

func parseInt64(value, path string) (int64, error) {
	if value == "" {
		return 0, fmt.Errorf("%s is required", path)
	}
	parsed, err := strconv.ParseInt(value, 10, 64)
	if err != nil {
		return 0, fmt.Errorf("%s must be a decimal int64", path)
	}
	return parsed, nil
}

func parseUint64(value, path string) (uint64, error) {
	if value == "" {
		return 0, nil
	}
	parsed, err := strconv.ParseUint(value, 10, 64)
	if err != nil {
		return 0, fmt.Errorf("%s must be a decimal uint64", path)
	}
	return parsed, nil
}

func decodeRange(value wireRange) (domain.Range, error) {
	start, err := parseInt64(value.StartUS, "start_us")
	if err != nil {
		return domain.Range{}, err
	}
	end, err := parseInt64(value.EndUS, "end_us")
	if err != nil {
		return domain.Range{}, err
	}
	return domain.Range{Start: domain.US(start), End: domain.US(end)}, nil
}

func decodeAsset(value *wireAsset) (*domain.Asset, error) {
	if value == nil {
		return nil, nil
	}
	duration, err := parseInt64(value.DurationUS, "asset.duration_us")
	if err != nil {
		return nil, err
	}
	return &domain.Asset{ID: value.ID, Role: value.Role, DurationUS: domain.US(duration), SourcePath: value.SourcePath, Digest: value.Digest}, nil
}

func decodeClip(value *wireClip) (*domain.Clip, error) {
	if value == nil {
		return nil, nil
	}
	rangeValue, err := decodeRange(value.Source)
	if err != nil {
		return nil, err
	}
	return &domain.Clip{ID: value.ID, AssetID: value.AssetID, Source: rangeValue}, nil
}

func decodeWord(value *wireWord) (*domain.Word, error) {
	if value == nil {
		return nil, nil
	}
	rangeValue, err := decodeRange(value.Source)
	if err != nil {
		return nil, err
	}
	return &domain.Word{ID: value.ID, Source: rangeValue, Text: value.Text}, nil
}

func decodeOverlay(value *wireOverlay) (*domain.Overlay, error) {
	if value == nil {
		return nil, nil
	}
	start, err := parseInt64(value.StartUS, "overlay.start_us")
	if err != nil {
		return nil, err
	}
	duration, err := parseInt64(value.DurationUS, "overlay.duration_us")
	if err != nil {
		return nil, err
	}
	overlay := &domain.Overlay{ID: value.ID, TemplateID: value.TemplateID, Lane: value.Lane, StartUS: domain.US(start), DurationUS: domain.US(duration)}
	if value.Anchor != nil {
		offset, err := parseInt64(value.Anchor.OffsetUS, "overlay.anchor.offset_us")
		if err != nil {
			return nil, err
		}
		overlay.Anchor = &domain.Anchor{WordID: value.Anchor.WordID, OffsetUS: domain.US(offset)}
	}
	return overlay, nil
}

func decodeOp(value wireOp) (domain.Op, error) {
	asset, err := decodeAsset(value.Asset)
	if err != nil {
		return domain.Op{}, err
	}
	clip, err := decodeClip(value.Clip)
	if err != nil {
		return domain.Op{}, err
	}
	word, err := decodeWord(value.Word)
	if err != nil {
		return domain.Op{}, err
	}
	overlay, err := decodeOverlay(value.Overlay)
	if err != nil {
		return domain.Op{}, err
	}
	words := make([]domain.Word, 0, len(value.Words))
	for i := range value.Words {
		item, itemErr := decodeWord(&value.Words[i])
		if itemErr != nil {
			return domain.Op{}, itemErr
		}
		words = append(words, *item)
	}
	source, err := decodeRange(value.Source)
	if err != nil && (value.Source.StartUS != "" || value.Source.EndUS != "") {
		return domain.Op{}, err
	}
	rangeValue, err := decodeRange(value.Range)
	if err != nil && (value.Range.StartUS != "" || value.Range.EndUS != "") {
		return domain.Op{}, err
	}
	overlays := make([]domain.Overlay, 0, len(value.OverlaySnapshot))
	for i := range value.OverlaySnapshot {
		item, itemErr := decodeOverlay(&value.OverlaySnapshot[i])
		if itemErr != nil {
			return domain.Op{}, itemErr
		}
		overlays = append(overlays, *item)
	}
	clips := make([]domain.Clip, 0, len(value.ClipSnapshot))
	for i := range value.ClipSnapshot {
		item, itemErr := decodeClip(&value.ClipSnapshot[i])
		if itemErr != nil {
			return domain.Op{}, itemErr
		}
		clips = append(clips, *item)
	}
	return domain.Op{Kind: domain.OpKind(value.Kind), Asset: asset, Clip: clip, Word: word, Overlay: overlay, ID: value.ID, WordID: value.WordID, Text: value.Text, Words: words, Source: source, Range: rangeValue, Index: value.Index, OverlaySnapshot: overlays, ClipSnapshot: clips}, nil
}

func decodeTurn(value wireTurn) (domain.Turn, error) {
	base, err := parseUint64(value.BaseRevision, "turn.base_revision")
	if err != nil {
		return domain.Turn{}, err
	}
	turn := domain.Turn{ID: value.ID, ProjectID: value.ProjectID, BaseRevision: base, Actor: value.Actor, Ops: make([]domain.Op, 0, len(value.Ops))}
	for _, item := range value.Ops {
		op, opErr := decodeOp(item)
		if opErr != nil {
			return domain.Turn{}, opErr
		}
		turn.Ops = append(turn.Ops, op)
	}
	return turn, nil
}

func encodeRange(value domain.Range) wireRange {
	return wireRange{StartUS: strconv.FormatInt(int64(value.Start), 10), EndUS: strconv.FormatInt(int64(value.End), 10)}
}
func encodeWord(value domain.Word) wireWord {
	return wireWord{ID: value.ID, Source: encodeRange(value.Source), Text: value.Text}
}
func encodeWords(values []domain.Word) []wireWord {
	result := make([]wireWord, 0, len(values))
	for _, value := range values {
		result = append(result, encodeWord(value))
	}
	return result
}
func encodeClip(value domain.Clip) wireClip {
	return wireClip{ID: value.ID, AssetID: value.AssetID, Source: encodeRange(value.Source)}
}
func encodeClips(values []domain.Clip) []wireClip {
	result := make([]wireClip, 0, len(values))
	for _, value := range values {
		result = append(result, encodeClip(value))
	}
	return result
}
func encodeOverlay(value domain.Overlay) wireOverlay {
	result := wireOverlay{ID: value.ID, TemplateID: value.TemplateID, Lane: value.Lane, StartUS: strconv.FormatInt(int64(value.StartUS), 10), DurationUS: strconv.FormatInt(int64(value.DurationUS), 10)}
	if value.Anchor != nil {
		result.Anchor = &wireAnchor{WordID: value.Anchor.WordID, OffsetUS: strconv.FormatInt(int64(value.Anchor.OffsetUS), 10)}
	}
	return result
}
func encodeOverlays(values []domain.Overlay) []wireOverlay {
	result := make([]wireOverlay, 0, len(values))
	for _, value := range values {
		result = append(result, encodeOverlay(value))
	}
	return result
}
func encodeOp(value domain.Op) wireOp {
	result := wireOp{
		Kind:            string(value.Kind),
		ID:              value.ID,
		WordID:          value.WordID,
		Text:            value.Text,
		Index:           value.Index,
		Source:          encodeRange(value.Source),
		Range:           encodeRange(value.Range),
		Words:           encodeWords(value.Words),
		OverlaySnapshot: encodeOverlays(value.OverlaySnapshot),
		ClipSnapshot:    encodeClips(value.ClipSnapshot),
	}
	if value.Asset != nil {
		result.Asset = &wireAsset{ID: value.Asset.ID, Role: value.Asset.Role, DurationUS: strconv.FormatInt(int64(value.Asset.DurationUS), 10), SourcePath: value.Asset.SourcePath, Digest: value.Asset.Digest}
	}
	if value.Clip != nil {
		result.Clip = &wireClip{ID: value.Clip.ID, AssetID: value.Clip.AssetID, Source: encodeRange(value.Clip.Source)}
	}
	if value.Word != nil {
		word := encodeWord(*value.Word)
		result.Word = &word
	}
	if value.Overlay != nil {
		overlay := encodeOverlay(*value.Overlay)
		result.Overlay = &overlay
	}
	return result
}

func encodeTurn(value domain.Turn) wireTurn {
	result := wireTurn{ID: value.ID, ProjectID: value.ProjectID, BaseRevision: strconv.FormatUint(value.BaseRevision, 10), Actor: value.Actor, Ops: make([]wireOp, len(value.Ops))}
	for i, op := range value.Ops {
		result.Ops[i] = encodeOp(op)
	}
	return result
}

func toWireError(err error, path string) wireError {
	if errors.Is(err, store.ErrStaleRevision) {
		return wireError{Code: "stale_revision", Path: path, Message: "base revision does not match current revision"}
	}
	if errors.Is(err, store.ErrTurnConflict) {
		return wireError{Code: "turn_conflict", Path: path, Message: "turn id conflicts with a different payload"}
	}
	var validation *domain.ValidationError
	if errors.As(err, &validation) {
		return wireError{Code: validation.Code, Path: path, Message: validation.Error()}
	}
	return wireError{Code: "invalid_request", Path: path, Message: err.Error()}
}

var _ context.Context
