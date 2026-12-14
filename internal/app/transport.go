// Package app defines the transport-neutral application boundary for CutPilot.
package app

import (
	"context"
	"encoding/json"

	"example.com/cutpilot/internal/domain"
)

// Response is the stable transport envelope shared with the frontend.
// Constructors keep success and failure payloads mutually exclusive.
type Response[T any] struct {
	OK       bool     `json:"ok"`
	Data     *T       `json:"data,omitempty"`
	Warnings []string `json:"warnings,omitempty"`
	Error    *Error   `json:"error,omitempty"`
}

// Error is a transport-safe failure description.
type Error struct {
	Code            string `json:"code"`
	Path            string `json:"path,omitempty"`
	Message         string `json:"message"`
	Hint            string `json:"hint,omitempty"`
	CurrentRevision string `json:"current_revision,omitempty"`
}

func Success[T any](data T, warnings ...string) Response[T] {
	return Response[T]{OK: true, Data: &data, Warnings: warnings}
}

func SuccessWithoutData[T any](warnings ...string) Response[T] {
	return Response[T]{OK: true, Warnings: warnings}
}

func Failure[T any](failure Error, warnings ...string) Response[T] {
	return Response[T]{OK: false, Warnings: warnings, Error: &failure}
}

// Capability names are stable frontend integration identifiers.
const (
	CapabilityProjectSummary      = "project_summary"
	CapabilityGetTranscriptRange  = "get_transcript_range"
	CapabilityFindWords           = "find_words"
	CapabilityGetScenePlan        = "get_scene_plan"
	CapabilityGetTimeline         = "get_timeline"
	CapabilitySearchTemplates     = "search_templates"
	CapabilityGetTemplateSchema   = "get_template_schema"
	CapabilityGetCleanupProposals = "get_cleanup_proposals"
	CapabilityInspectPreviewFrame = "inspect_preview_frame"
)

// ReadCapabilities returns the ordered read surface by value.
func ReadCapabilities() [9]string {
	return [...]string{
		CapabilityProjectSummary,
		CapabilityGetTranscriptRange,
		CapabilityFindWords,
		CapabilityGetScenePlan,
		CapabilityGetTimeline,
		CapabilitySearchTemplates,
		CapabilityGetTemplateSchema,
		CapabilityGetCleanupProposals,
		CapabilityInspectPreviewFrame,
	}
}

type ProjectSummaryRequest struct{}
type ProjectSummary struct {
	ProjectID  string    `json:"project_id"`
	Revision   uint64    `json:"revision"`
	DurationUS domain.US `json:"duration_us"`
	AssetCount int       `json:"asset_count"`
	ClipCount  int       `json:"clip_count"`
	WordCount  int       `json:"word_count"`
}
type ProjectSummaryPort interface {
	ProjectSummary(context.Context, ProjectSummaryRequest) (ProjectSummary, error)
}

type TranscriptRangeRequest struct {
	Range domain.Range `json:"range"`
}
type TranscriptRangeResponse struct {
	Words []domain.Word `json:"words"`
}
type TranscriptRangePort interface {
	GetTranscriptRange(context.Context, TranscriptRangeRequest) (TranscriptRangeResponse, error)
}

type FindWordsRequest struct {
	Query string `json:"query"`
}
type FindWordsResponse struct {
	Words []domain.Word `json:"words"`
}
type FindWordsPort interface {
	FindWords(context.Context, FindWordsRequest) (FindWordsResponse, error)
}

type ScenePlanRequest struct{}
type ScenePlanResponse struct {
	Clips []domain.Clip `json:"clips"`
}
type ScenePlanPort interface {
	GetScenePlan(context.Context, ScenePlanRequest) (ScenePlanResponse, error)
}

type TimelineRequest struct{}
type TimelineResponse struct {
	Clips    []domain.Clip    `json:"clips"`
	Overlays []domain.Overlay `json:"overlays"`
}
type TimelinePort interface {
	GetTimeline(context.Context, TimelineRequest) (TimelineResponse, error)
}

type SearchTemplatesRequest struct {
	Query string `json:"query"`
}
type TemplateDescriptor struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}
type SearchTemplatesResponse struct {
	Templates []TemplateDescriptor `json:"templates"`
}
type SearchTemplatesPort interface {
	SearchTemplates(context.Context, SearchTemplatesRequest) (SearchTemplatesResponse, error)
}

type TemplateSchemaRequest struct {
	TemplateID string `json:"template_id"`
}
type TemplateSchemaResponse struct {
	Schema json.RawMessage `json:"schema"`
}
type TemplateSchemaPort interface {
	GetTemplateSchema(context.Context, TemplateSchemaRequest) (TemplateSchemaResponse, error)
}

type CleanupProposalsRequest struct{}
type CleanupProposalsResponse struct {
	Ops []domain.Op `json:"ops"`
}
type CleanupProposalsPort interface {
	GetCleanupProposals(context.Context, CleanupProposalsRequest) (CleanupProposalsResponse, error)
}

type InspectPreviewFrameRequest struct {
	TimeUS domain.US `json:"time_us"`
}
type InspectPreviewFrameResponse struct {
	Image []byte `json:"image"`
}
type InspectPreviewFramePort interface {
	InspectPreviewFrame(context.Context, InspectPreviewFrameRequest) (InspectPreviewFrameResponse, error)
}

// DispatchTurnPort is the sole mutation dispatch boundary. Implementations own
// validation and atomic application; this interface does not expose mutable state.
type DispatchTurnRequest struct {
	Turn domain.Turn `json:"turn"`
}
type DispatchTurnResponse struct {
	Turn     domain.Turn `json:"turn"`
	Revision uint64      `json:"revision"`
}
type DispatchTurnPort interface {
	DispatchTurn(context.Context, DispatchTurnRequest) (DispatchTurnResponse, error)
}
