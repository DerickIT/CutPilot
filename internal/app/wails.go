//go:build windows

package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"sync"

	"example.com/cutpilot/internal/domain"
	"example.com/cutpilot/internal/jobs"
)

// Service is the Wails-facing application facade. It owns a deterministic
// fixture project until a persistent project service is available.
type Service struct {
	mu      sync.Mutex
	project domain.RevisionedState
	jobs    *jobs.Registry
}

func NewService() *Service {
	state := domain.NewState()
	state.Assets["a1"] = domain.Asset{ID: "a1", Role: "main", DurationUS: 10_000_000}
	state.Clips = []domain.Clip{{ID: "c1", AssetID: "a1", Source: domain.Range{Start: 0, End: 10_000_000}}}
	state.Words = []domain.Word{{ID: "w_00001", Source: domain.Range{Start: 100_000, End: 400_000}, Text: "大家好"}}
	state.Overlays = []domain.Overlay{{
		ID: "o1", TemplateID: "builtin/title-card@0.1.0", Lane: "title",
		StartUS: 100_000, DurationUS: 1_500_000,
		Anchor: &domain.Anchor{WordID: "w_00001", OffsetUS: 0},
	}}
	project, err := domain.NewRevisionedState("fixture-project", state)
	if err != nil {
		panic(err)
	}
	return &Service{project: project, jobs: jobs.NewRegistry()}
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
	Text            string        `json:"text,omitempty"`
	Words           []wireWord    `json:"words,omitempty"`
	Source          wireRange     `json:"source,omitempty"`
	Range           wireRange     `json:"range,omitempty"`
	Index           int           `json:"index,omitempty"`
	OverlaySnapshot []wireOverlay `json:"overlay_snapshot,omitempty"`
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

type inspectPreviewFrameRequest struct {
	TimeUS string `json:"time_us"`
}

type inspectPreviewFrameResponse struct {
	Image string `json:"image"`
}

type inspectPreviewFrameEnvelope struct {
	OK       bool                         `json:"ok"`
	Data     *inspectPreviewFrameResponse `json:"data,omitempty"`
	Warnings []string                     `json:"warnings,omitempty"`
	Error    *wireError                   `json:"error,omitempty"`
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
func okPreview(data inspectPreviewFrameResponse) inspectPreviewFrameEnvelope {
	return inspectPreviewFrameEnvelope{OK: true, Data: &data}
}
func okDispatch(data dispatchTurnResponse) dispatchTurnEnvelope {
	return dispatchTurnEnvelope{OK: true, Data: &data}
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
func failPreview(err wireError) inspectPreviewFrameEnvelope {
	return inspectPreviewFrameEnvelope{Error: &err}
}
func failDispatch(err wireError) dispatchTurnEnvelope { return dispatchTurnEnvelope{Error: &err} }

func (s *Service) ProjectSummary() projectSummaryResponse {
	s.mu.Lock()
	defer s.mu.Unlock()
	return okProjectSummary(projectSummaryData{
		ProjectID: s.project.ProjectID, Revision: strconv.FormatUint(s.project.Revision, 10),
		DurationUS: strconv.FormatInt(int64(projectDuration(s.project.State)), 10),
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

func (s *Service) GetCleanupProposals() cleanupProposalsEnvelope {
	return okCleanup(cleanupProposalsResponse{Ops: []wireOp{}})
}

func (s *Service) InspectPreviewFrame(request inspectPreviewFrameRequest) inspectPreviewFrameEnvelope {
	if _, err := parseInt64(request.TimeUS, "time_us"); err != nil {
		return failPreview(toWireError(err, "time_us"))
	}
	return okPreview(inspectPreviewFrameResponse{Image: ""})
}

func (s *Service) DispatchTurn(request dispatchTurnRequest) dispatchTurnEnvelope {
	turn, err := decodeTurn(request.Turn)
	if err != nil {
		return failDispatch(toWireError(err, "turn"))
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	next, _, err := domain.ApplyRevisionTurn(s.project, turn)
	if err != nil {
		return failDispatch(toWireError(err, "turn"))
	}
	s.project = next
	return okDispatch(dispatchTurnResponse{Turn: encodeTurn(turn), Revision: strconv.FormatUint(next.Revision, 10)})
}

func projectDuration(state domain.State) domain.US {
	var duration domain.US
	for _, asset := range state.Assets {
		if asset.DurationUS > duration {
			duration = asset.DurationUS
		}
	}
	return duration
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
	return &domain.Asset{ID: value.ID, Role: value.Role, DurationUS: domain.US(duration)}, nil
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
	return domain.Op{Kind: domain.OpKind(value.Kind), Asset: asset, Clip: clip, Word: word, Overlay: overlay, ID: value.ID, WordID: value.WordID, Text: value.Text, Words: words, Source: source, Range: rangeValue, Index: value.Index, OverlaySnapshot: overlays}, nil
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
func encodeTurn(value domain.Turn) wireTurn {
	result := wireTurn{ID: value.ID, ProjectID: value.ProjectID, BaseRevision: strconv.FormatUint(value.BaseRevision, 10), Actor: value.Actor, Ops: make([]wireOp, len(value.Ops))}
	return result
}

func toWireError(err error, path string) wireError {
	var validation *domain.ValidationError
	if errors.As(err, &validation) {
		return wireError{Code: validation.Code, Path: path, Message: validation.Error()}
	}
	return wireError{Code: "invalid_request", Path: path, Message: err.Error()}
}

var _ context.Context
<<<<<<< HEAD
=======

// Compatibility aliases keep the preview transport's internal names private
// while allowing the Wails package to compile on this integration branch.
type previewFrameTransportRequest = PreviewFrameRequest
type previewFrameTransportData = PreviewFrameData
type previewFrameTransportResponse = PreviewFrameResponse
>>>>>>> 1704c5f (feat(app): add revision-aware job transport)
