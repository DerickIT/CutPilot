//go:build windows

package app

import (
	"context"
	"strconv"

	"example.com/cutpilot/internal/domain"
)

type HistoryRequest struct {
	ProjectID string `json:"project_id"`
	Direction string `json:"direction"`
}

type HistoryEntryData struct {
	ID string `json:"id"`
}
type HistoryData struct {
	Undo []HistoryEntryData `json:"undo"`
	Redo []HistoryEntryData `json:"redo"`
}
type HistoryEnvelope struct {
	OK    bool         `json:"ok"`
	Data  *HistoryData `json:"data,omitempty"`
	Error *wireError   `json:"error,omitempty"`
}
type HistoryActionData struct {
	Revision string `json:"revision"`
}
type HistoryActionEnvelope struct {
	OK    bool               `json:"ok"`
	Data  *HistoryActionData `json:"data,omitempty"`
	Error *wireError         `json:"error,omitempty"`
}

type HistoryProjectRequest struct {
	ProjectID string `json:"project_id"`
}

func historyWireError(err error, path string) *wireError {
	value := toWireError(err, path)
	return &value
}

func (s *Service) GetHistory(request HistoryProjectRequest) HistoryEnvelope {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closing {
		return HistoryEnvelope{Error: &wireError{Code: "service_closing", Message: "service is closing"}}
	}
	if request.ProjectID != s.project.ProjectID {
		return HistoryEnvelope{Error: &wireError{Code: "project_mismatch", Path: "project_id", Message: "project id does not match current project"}}
	}
	if s.store == nil {
		return HistoryEnvelope{OK: true, Data: &HistoryData{Undo: []HistoryEntryData{}, Redo: []HistoryEntryData{}}}
	}
	history, err := s.store.LoadHistory(context.Background(), request.ProjectID)
	if err != nil {
		return HistoryEnvelope{Error: historyWireError(err, "project_id")}
	}
	data := &HistoryData{Undo: make([]HistoryEntryData, 0, len(history.Undo)), Redo: make([]HistoryEntryData, 0, len(history.Redo))}
	for _, entry := range history.Undo {
		data.Undo = append(data.Undo, HistoryEntryData{ID: entry.EntryID})
	}
	for _, entry := range history.Redo {
		data.Redo = append(data.Redo, HistoryEntryData{ID: entry.EntryID})
	}
	return HistoryEnvelope{OK: true, Data: data}
}

func (s *Service) ApplyHistory(request HistoryRequest) HistoryActionEnvelope {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closing {
		return HistoryActionEnvelope{Error: &wireError{Code: "service_closing", Message: "service is closing"}}
	}
	if request.ProjectID != s.project.ProjectID {
		return HistoryActionEnvelope{Error: &wireError{Code: "project_mismatch", Path: "project_id", Message: "project id does not match current project"}}
	}
	if request.Direction != "undo" && request.Direction != "redo" {
		return HistoryActionEnvelope{Error: &wireError{Code: "invalid_direction", Path: "direction", Message: "history direction must be undo or redo"}}
	}
	if s.store == nil {
		return HistoryActionEnvelope{Error: &wireError{Code: "history_unavailable", Message: "persistent history is unavailable"}}
	}
	history, err := s.store.LoadHistory(context.Background(), request.ProjectID)
	if err != nil {
		return HistoryActionEnvelope{Error: historyWireError(err, "history")}
	}
	fromStack, toStack := "undo", "redo"
	entries := history.Undo
	if request.Direction == "redo" {
		fromStack, toStack, entries = "redo", "undo", history.Redo
	}
	if len(entries) == 0 {
		return HistoryActionEnvelope{Error: &wireError{Code: "history_empty", Path: "direction", Message: "history stack is empty"}}
	}
	entry := entries[0]
	turn := entry.Inverse
	turn.ID = entry.EntryID + ":" + request.Direction + ":" + strconv.FormatUint(s.project.Revision+1, 10)
	turn.ProjectID = s.project.ProjectID
	turn.BaseRevision = s.project.Revision
	turn.Actor = "user"
	committed, err := s.store.ApplyHistoryTurn(context.Background(), turn, entry.EntryID, fromStack, toStack)
	if err != nil {
		return HistoryActionEnvelope{Error: historyWireError(err, "history")}
	}
	next, err := domain.NewRevisionedState(committed.Project.ProjectID, committed.Project.State)
	if err != nil {
		return HistoryActionEnvelope{Error: historyWireError(err, "history")}
	}
	next.Revision = committed.Project.Revision
	s.project = next
	return HistoryActionEnvelope{OK: true, Data: &HistoryActionData{Revision: strconv.FormatUint(next.Revision, 10)}}
}
