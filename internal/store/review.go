package store

import (
	"context"
	"database/sql"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

//go:embed migrations/002_review.sql
var reviewSchema string

const schemaVersion = 2

func readableProjectVersion(version int) bool {
	return version == 1 || version == schemaVersion
}

// MigrateReview upgrades an existing v1 project on the host's single writer.
// It is safe to call again. Read-only project discovery never invokes it.
func MigrateReview(ctx context.Context, db *sql.DB) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin review migration: %w", err)
	}
	defer tx.Rollback()
	if err := migrateReview(ctx, tx); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit review migration: %w", err)
	}
	return nil
}

func migrateReview(ctx context.Context, tx *sql.Tx) error {
	var version, foreignKeys int
	if err := tx.QueryRowContext(ctx, "PRAGMA foreign_keys").Scan(&foreignKeys); err != nil {
		return fmt.Errorf("read foreign key setting: %w", err)
	}
	if foreignKeys != 1 {
		return errors.New("review storage requires SQLite foreign keys")
	}
	if err := tx.QueryRowContext(ctx, "PRAGMA user_version").Scan(&version); err != nil {
		return fmt.Errorf("read project schema version: %w", err)
	}
	switch version {
	case schemaVersion:
		return nil
	case 1:
		if _, err := tx.ExecContext(ctx, reviewSchema); err != nil {
			return fmt.Errorf("migrate review schema: %w", err)
		}
		return nil
	default:
		return fmt.Errorf("unsupported project schema version %d", version)
	}
}

// RunEvent is a persisted public event, never an instruction to dispatch work.
type RunEvent struct {
	Seq     int64           `json:"seq"`
	RunID   string          `json:"run_id"`
	At      string          `json:"at"`
	Type    string          `json:"type"`
	Stage   string          `json:"stage,omitempty"`
	Payload json.RawMessage `json:"payload"`
}

const EventPageSize = 256

// ListEvents returns one page. Advance afterSeq to the last returned seq; the
// project-wide sequence need not be contiguous within a single run.
func ListEvents(ctx context.Context, db *sql.DB, runID string, afterSeq int64) ([]RunEvent, error) {
	if strings.TrimSpace(runID) == "" || afterSeq < 0 {
		return nil, errors.New("invalid run or event cursor")
	}
	rows, err := db.QueryContext(ctx, `SELECT seq, run_id, created_at, type, coalesce(stage, ''), payload
		FROM events WHERE run_id = ? AND seq > ? ORDER BY seq LIMIT ?`, runID, afterSeq, EventPageSize)
	if err != nil {
		return nil, fmt.Errorf("query run events: %w", err)
	}
	defer rows.Close()
	events := make([]RunEvent, 0)
	for rows.Next() {
		var event RunEvent
		var payload []byte
		if err := rows.Scan(&event.Seq, &event.RunID, &event.At, &event.Type, &event.Stage, &payload); err != nil {
			return nil, fmt.Errorf("read run event: %w", err)
		}
		if !json.Valid(payload) {
			return nil, fmt.Errorf("invalid event payload at seq %d", event.Seq)
		}
		event.Payload = payload
		events = append(events, event)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate run events: %w", err)
	}
	return events, nil
}
