package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"example.com/cutpilot/internal/domain"
	_ "modernc.org/sqlite"
)

const (
	storeSchemaVersion = 2
	manifestVersion    = 1
)

var (
	ErrProjectExists       = errors.New("project already exists")
	ErrProjectNotFound     = errors.New("project not found")
	ErrTurnConflict        = errors.New("turn id conflict")
	ErrStaleRevision       = errors.New("stale revision")
	ErrCorruptSnapshot     = errors.New("corrupt snapshot")
	ErrUnsupportedStore    = errors.New("unsupported store schema")
	ErrUnsupportedSnapshot = errors.New("unsupported project snapshot")
	ErrInvalidManifest     = errors.New("invalid project manifest")
)

type Store struct {
	db        *sql.DB
	dir       string
	projectID string
}

type Project struct {
	ProjectID  string
	Revision   uint64
	SnapshotID string
	State      domain.State
}

type CommitResult struct {
	Project   Project
	Duplicate bool
	Inverse   domain.Turn
}

// HistoryEntry is a durable canonical edit and its inverse turn.
type HistoryEntry struct {
	EntryID string
	Turn    domain.Turn
	Inverse domain.Turn
}

// HistorySnapshot reports the two persistent edit stacks in execution order.
type HistorySnapshot struct {
	Undo []HistoryEntry
	Redo []HistoryEntry
}

type manifest struct {
	FormatVersion  int    `json:"format_version"`
	ProjectID      string `json:"project_id"`
	SnapshotSchema int    `json:"snapshot_schema_version"`
}

type queryer interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

func Open(dir string) (*Store, error) {
	if dir == "" {
		return nil, errors.New("store directory is required")
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, fmt.Errorf("create project directory: %w", err)
	}
	absoluteDir, err := filepath.Abs(dir)
	if err != nil {
		return nil, fmt.Errorf("resolve project directory: %w", err)
	}
	db, err := sql.Open("sqlite", filepath.Join(absoluteDir, "project.db"))
	if err != nil {
		return nil, fmt.Errorf("open sqlite store: %w", err)
	}
	db.SetMaxOpenConns(1)
	store := &Store{db: db, dir: absoluteDir}
	if err := store.configure(); err != nil {
		_ = db.Close()
		return nil, err
	}
	if err := store.migrate(); err != nil {
		_ = db.Close()
		return nil, err
	}
	if err := store.verifyIntegrity(context.Background()); err != nil {
		_ = db.Close()
		return nil, err
	}
	if err := store.loadManifest(context.Background()); err != nil {
		_ = db.Close()
		return nil, err
	}
	return store, nil
}

func (s *Store) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	return s.db.Close()
}

// ProjectID returns the single project ID recorded by the manifest, or an
// empty string when the store has not created a project yet.
func (s *Store) ProjectID() string {
	if s == nil {
		return ""
	}
	return s.projectID
}

func (s *Store) configure() error {
	for _, statement := range []string{
		"PRAGMA foreign_keys = ON",
		"PRAGMA journal_mode = WAL",
		"PRAGMA synchronous = FULL",
		"PRAGMA busy_timeout = 5000",
	} {
		if _, err := s.db.Exec(statement); err != nil {
			return fmt.Errorf("configure sqlite: %s: %w", statement, err)
		}
	}
	return nil
}

func (s *Store) migrate() error {
	var version int
	if err := s.db.QueryRow("PRAGMA user_version").Scan(&version); err != nil {
		return fmt.Errorf("read store schema version: %w", err)
	}
	if version > storeSchemaVersion {
		return fmt.Errorf("%w: %d", ErrUnsupportedStore, version)
	}
	if version == 1 {
		tx, err := s.db.Begin()
		if err != nil {
			return fmt.Errorf("begin store migration: %w", err)
		}
		defer tx.Rollback()
		if _, err := tx.Exec(`ALTER TABLE turns ADD COLUMN inverse_payload BLOB NOT NULL DEFAULT '{}'`); err != nil {
			return fmt.Errorf("migrate turn history: %w", err)
		}
		if _, err := tx.Exec(`CREATE TABLE history (
			project_id TEXT NOT NULL,
			turn_id TEXT NOT NULL,
			turn_payload BLOB NOT NULL,
			inverse_payload BLOB NOT NULL,
			stack TEXT NOT NULL CHECK (stack IN ('undo','redo')),
			stack_order INTEGER NOT NULL,
			PRIMARY KEY (project_id, turn_id),
			FOREIGN KEY (project_id) REFERENCES projects(project_id) ON DELETE CASCADE
		)`); err != nil {
			return fmt.Errorf("migrate history table: %w", err)
		}
		if _, err := tx.Exec(`PRAGMA user_version = 2`); err != nil {
			return fmt.Errorf("migrate store version: %w", err)
		}
		if err := tx.Commit(); err != nil {
			return fmt.Errorf("commit store migration: %w", err)
		}
		return nil
	}
	if version == storeSchemaVersion {
		return nil
	}
	tx, err := s.db.Begin()
	if err != nil {
		return fmt.Errorf("begin store migration: %w", err)
	}
	defer tx.Rollback()
	for _, statement := range []string{
		`CREATE TABLE projects (
			project_id TEXT PRIMARY KEY NOT NULL,
			schema_version INTEGER NOT NULL CHECK (schema_version > 0),
			revision INTEGER NOT NULL CHECK (revision >= 0),
			snapshot_id TEXT NOT NULL,
			FOREIGN KEY (project_id, snapshot_id) REFERENCES snapshots(project_id, snapshot_id) DEFERRABLE INITIALLY DEFERRED
		)`,
		`CREATE TABLE snapshots (
			project_id TEXT NOT NULL,
			snapshot_id TEXT NOT NULL,
			schema_version INTEGER NOT NULL CHECK (schema_version > 0),
			revision INTEGER NOT NULL CHECK (revision >= 0),
			payload BLOB NOT NULL,
			digest TEXT NOT NULL CHECK (length(digest) = 64),
			PRIMARY KEY (project_id, snapshot_id),
			UNIQUE (project_id, revision),
			FOREIGN KEY (project_id) REFERENCES projects(project_id) ON DELETE CASCADE
		)`,
		`CREATE TABLE turns (
			project_id TEXT NOT NULL,
			turn_id TEXT NOT NULL,
			request_digest TEXT NOT NULL CHECK (length(request_digest) = 64),
			base_revision INTEGER NOT NULL CHECK (base_revision >= 0),
			result_revision INTEGER NOT NULL CHECK (result_revision = base_revision + 1),
			result_snapshot_id TEXT NOT NULL,
			payload BLOB NOT NULL,
			inverse_payload BLOB NOT NULL,
			PRIMARY KEY (project_id, turn_id),
			UNIQUE (project_id, result_revision),
			FOREIGN KEY (project_id) REFERENCES projects(project_id) ON DELETE CASCADE,
			FOREIGN KEY (project_id, result_snapshot_id) REFERENCES snapshots(project_id, snapshot_id)
		)`,
		`CREATE TABLE history (
			project_id TEXT NOT NULL,
			turn_id TEXT NOT NULL,
			turn_payload BLOB NOT NULL,
			inverse_payload BLOB NOT NULL,
			stack TEXT NOT NULL CHECK (stack IN ('undo','redo')),
			stack_order INTEGER NOT NULL,
			PRIMARY KEY (project_id, turn_id),
			FOREIGN KEY (project_id) REFERENCES projects(project_id) ON DELETE CASCADE
		)`,
		`CREATE TABLE jobs (
			project_id TEXT NOT NULL,
			job_id TEXT NOT NULL,
			logical_key TEXT NOT NULL,
			kind TEXT NOT NULL,
			source_revision INTEGER NOT NULL CHECK (source_revision >= 0),
			status TEXT NOT NULL CHECK (status IN ('pending','running','completed','failed','cancelled','interrupted')),
			progress INTEGER NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
			retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
			payload BLOB NOT NULL,
			PRIMARY KEY (project_id, job_id),
			UNIQUE (project_id, kind, logical_key),
			FOREIGN KEY (project_id) REFERENCES projects(project_id) ON DELETE CASCADE
		)`,
		"PRAGMA user_version = 2",
	} {
		if _, err := tx.Exec(statement); err != nil {
			return fmt.Errorf("migrate store: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit store migration: %w", err)
	}
	return nil
}

func (s *Store) verifyIntegrity(ctx context.Context) error {
	var result string
	if err := s.db.QueryRowContext(ctx, "PRAGMA integrity_check").Scan(&result); err != nil {
		return fmt.Errorf("check project database integrity: %w", err)
	}
	if result != "ok" {
		return fmt.Errorf("%w: sqlite integrity_check: %s", ErrCorruptSnapshot, result)
	}
	return nil
}

func (s *Store) loadManifest(ctx context.Context) error {
	data, err := os.ReadFile(filepath.Join(s.dir, "manifest.json"))
	if err == nil {
		var value manifest
		decoder := json.NewDecoder(strings.NewReader(string(data)))
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&value); err != nil {
			return fmt.Errorf("%w: %v", ErrInvalidManifest, err)
		}
		var extra any
		if err := decoder.Decode(&extra); err != io.EOF {
			return fmt.Errorf("%w: trailing data", ErrInvalidManifest)
		}
		if value.FormatVersion != manifestVersion || value.ProjectID == "" || value.SnapshotSchema != domain.SchemaVersion {
			return fmt.Errorf("%w: unsupported manifest values", ErrInvalidManifest)
		}
		var projectID string
		var schemaVersion int
		if err := s.db.QueryRowContext(ctx, `SELECT project_id, schema_version FROM projects LIMIT 1`).Scan(&projectID, &schemaVersion); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				// A manifest without a committed project can only be left by a
				// crash during project creation. Remove it so Create can recover.
				_ = os.Remove(filepath.Join(s.dir, "manifest.json"))
				return ErrProjectNotFound
			}
			return fmt.Errorf("read manifest project: %w", err)
		}
		if projectID != value.ProjectID || schemaVersion != value.SnapshotSchema {
			return fmt.Errorf("%w: manifest does not match database", ErrInvalidManifest)
		}
		s.projectID = projectID
		return nil
	}
	if !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("read project manifest: %w", err)
	}
	var projectID string
	var schemaVersion int
	err = s.db.QueryRowContext(ctx, `SELECT project_id, schema_version FROM projects LIMIT 1`).Scan(&projectID, &schemaVersion)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("read project metadata: %w", err)
	}
	if schemaVersion != domain.SchemaVersion {
		return fmt.Errorf("%w: %d", ErrUnsupportedSnapshot, schemaVersion)
	}
	if err := s.writeManifest(manifest{FormatVersion: manifestVersion, ProjectID: projectID, SnapshotSchema: schemaVersion}); err != nil {
		return err
	}
	s.projectID = projectID
	return nil
}

func (s *Store) writeManifest(value manifest) error {
	payload, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal project manifest: %w", err)
	}
	temporary := filepath.Join(s.dir, "manifest.json.tmp")
	file, err := os.OpenFile(temporary, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return fmt.Errorf("create project manifest: %w", err)
	}
	if _, err := file.Write(payload); err != nil {
		_ = file.Close()
		_ = os.Remove(temporary)
		return fmt.Errorf("write project manifest: %w", err)
	}
	if err := file.Sync(); err != nil {
		_ = file.Close()
		_ = os.Remove(temporary)
		return fmt.Errorf("sync project manifest: %w", err)
	}
	if err := file.Close(); err != nil {
		_ = os.Remove(temporary)
		return fmt.Errorf("close project manifest: %w", err)
	}
	if err := os.Rename(temporary, filepath.Join(s.dir, "manifest.json")); err != nil {
		_ = os.Remove(temporary)
		return fmt.Errorf("publish project manifest: %w", err)
	}
	return nil
}

func (s *Store) Create(ctx context.Context, projectID string, state domain.State) (Project, error) {
	if projectID == "" {
		return Project{}, errors.New("project id is required")
	}
	if s.projectID != "" {
		return Project{}, ErrProjectExists
	}
	if err := domain.ValidateState(state); err != nil {
		return Project{}, err
	}

	// A previous Create may have committed SQLite and failed while publishing
	// the sidecar manifest. Recover that durable project before attempting a
	// second INSERT. Open performs the same recovery after a process restart.
	var existingID string
	err := s.db.QueryRowContext(ctx, `SELECT project_id FROM projects LIMIT 1`).Scan(&existingID)
	if err == nil {
		if existingID != projectID {
			return Project{}, ErrProjectExists
		}
		if _, statErr := os.Stat(filepath.Join(s.dir, "manifest.json")); errors.Is(statErr, os.ErrNotExist) {
			if err := s.writeManifest(manifest{FormatVersion: manifestVersion, ProjectID: projectID, SnapshotSchema: state.SchemaVersion}); err != nil {
				return Project{}, err
			}
		}
		s.projectID = projectID
		return s.Load(ctx, projectID)
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return Project{}, fmt.Errorf("check existing project: %w", err)
	}

	payload, err := domain.MarshalSnapshot(state)
	if err != nil {
		return Project{}, err
	}
	initialSnapshot := snapshotID(0)
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Project{}, fmt.Errorf("begin project creation: %w", err)
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `INSERT INTO projects(project_id, schema_version, revision, snapshot_id) VALUES (?, ?, 0, ?)`, projectID, state.SchemaVersion, initialSnapshot); err != nil {
		if isConstraint(err) {
			return Project{}, ErrProjectExists
		}
		return Project{}, fmt.Errorf("insert project: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO snapshots(project_id, snapshot_id, schema_version, revision, payload, digest) VALUES (?, ?, ?, 0, ?, ?)`, projectID, initialSnapshot, state.SchemaVersion, payload, digest(payload)); err != nil {
		return Project{}, fmt.Errorf("insert initial snapshot: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return Project{}, fmt.Errorf("commit project creation: %w", err)
	}
	// The database is authoritative. If this publication fails, a later Open
	// or Create can reconstruct the manifest from the committed project row.
	if err := s.writeManifest(manifest{FormatVersion: manifestVersion, ProjectID: projectID, SnapshotSchema: state.SchemaVersion}); err != nil {
		return Project{}, err
	}
	s.projectID = projectID
	return Project{ProjectID: projectID, Revision: 0, SnapshotID: initialSnapshot, State: state.Clone()}, nil
}

func (s *Store) Load(ctx context.Context, projectID string) (Project, error) {
	if s.projectID == "" || projectID != s.projectID {
		return Project{}, ErrProjectNotFound
	}
	return s.load(ctx, s.db, projectID)
}

func (s *Store) ApplyTurn(ctx context.Context, turn domain.Turn) (CommitResult, error) {
	return s.applyTurn(ctx, turn, "", "", "")
}

// ApplyHistoryTurn applies an inverse turn and moves its durable entry.
func (s *Store) ApplyHistoryTurn(ctx context.Context, turn domain.Turn, entryID, fromStack, toStack string) (CommitResult, error) {
	if (fromStack != "undo" && fromStack != "redo") || (toStack != "undo" && toStack != "redo") {
		return CommitResult{}, errors.New("invalid history stack")
	}
	return s.applyTurn(ctx, turn, entryID, fromStack, toStack)
}

func (s *Store) applyTurn(ctx context.Context, turn domain.Turn, historyID, fromStack, toStack string) (CommitResult, error) {
	if s.projectID == "" || turn.ProjectID != s.projectID {
		return CommitResult{}, ErrProjectNotFound
	}
	requestPayload, err := json.Marshal(turn)
	if err != nil {
		return CommitResult{}, fmt.Errorf("marshal turn: %w", err)
	}
	requestDigest := digest(requestPayload)
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return CommitResult{}, fmt.Errorf("begin turn: %w", err)
	}
	defer tx.Rollback()
	var existingDigest string
	var existingRevision uint64
	var existingSnapshot string
	var existingInverse []byte
	err = tx.QueryRowContext(ctx, `SELECT request_digest, result_revision, result_snapshot_id, inverse_payload FROM turns WHERE project_id = ? AND turn_id = ?`, turn.ProjectID, turn.ID).Scan(&existingDigest, &existingRevision, &existingSnapshot, &existingInverse)
	if err == nil {
		if existingDigest != requestDigest {
			return CommitResult{}, ErrTurnConflict
		}
		project, loadErr := s.loadSnapshot(ctx, tx, turn.ProjectID, existingRevision, existingSnapshot)
		if loadErr != nil {
			return CommitResult{}, loadErr
		}
		var inverse domain.Turn
		if len(existingInverse) > 2 {
			_ = json.Unmarshal(existingInverse, &inverse)
		}
		if err := tx.Commit(); err != nil {
			return CommitResult{}, fmt.Errorf("commit duplicate turn read: %w", err)
		}
		return CommitResult{Project: project, Duplicate: true, Inverse: inverse}, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return CommitResult{}, fmt.Errorf("read existing turn: %w", err)
	}
	current, err := s.load(ctx, tx, turn.ProjectID)
	if err != nil {
		return CommitResult{}, err
	}
	if turn.BaseRevision != current.Revision {
		return CommitResult{}, ErrStaleRevision
	}
	revisioned, err := domain.NewRevisionedState(turn.ProjectID, current.State)
	if err != nil {
		return CommitResult{}, err
	}
	revisioned.Revision = current.Revision
	next, inverse, err := domain.ApplyRevisionTurn(revisioned, turn)
	if err != nil {
		return CommitResult{}, err
	}
	const maxSQLiteInt = uint64(1<<63 - 1)
	if next.Revision > maxSQLiteInt {
		return CommitResult{}, fmt.Errorf("revision exceeds sqlite integer range")
	}
	payload, err := domain.MarshalSnapshot(next.State)
	if err != nil {
		return CommitResult{}, err
	}
	inversePayload, err := json.Marshal(inverse)
	if err != nil {
		return CommitResult{}, fmt.Errorf("marshal inverse turn: %w", err)
	}
	resultSnapshot := snapshotID(next.Revision)
	if _, err := tx.ExecContext(ctx, `INSERT INTO snapshots(project_id, snapshot_id, schema_version, revision, payload, digest) VALUES (?, ?, ?, ?, ?, ?)`, turn.ProjectID, resultSnapshot, next.State.SchemaVersion, next.Revision, payload, digest(payload)); err != nil {
		return CommitResult{}, fmt.Errorf("insert turn snapshot: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO turns(project_id, turn_id, request_digest, base_revision, result_revision, result_snapshot_id, payload, inverse_payload) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, turn.ProjectID, turn.ID, requestDigest, turn.BaseRevision, next.Revision, resultSnapshot, requestPayload, inversePayload); err != nil {
		return CommitResult{}, fmt.Errorf("insert turn: %w", err)
	}
	if historyID == "" {
		if _, err := tx.ExecContext(ctx, `DELETE FROM history WHERE project_id = ? AND stack = 'redo'`, turn.ProjectID); err != nil {
			return CommitResult{}, fmt.Errorf("clear redo history: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO history(project_id, turn_id, turn_payload, inverse_payload, stack, stack_order) VALUES (?, ?, ?, ?, 'undo', ?)`, turn.ProjectID, turn.ID, requestPayload, inversePayload, next.Revision); err != nil {
			return CommitResult{}, fmt.Errorf("insert undo history: %w", err)
		}
	} else {
		var stack string
		if err := tx.QueryRowContext(ctx, `SELECT stack FROM history WHERE project_id = ? AND turn_id = ?`, turn.ProjectID, historyID).Scan(&stack); err != nil {
			return CommitResult{}, fmt.Errorf("read history entry: %w", err)
		}
		if stack != fromStack {
			return CommitResult{}, errors.New("history entry is no longer available")
		}
		if _, err := tx.ExecContext(ctx, `UPDATE history SET turn_payload = ?, inverse_payload = ?, stack = ?, stack_order = ? WHERE project_id = ? AND turn_id = ?`, inversePayload, requestPayload, toStack, next.Revision, turn.ProjectID, historyID); err != nil {
			return CommitResult{}, fmt.Errorf("move history entry: %w", err)
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE projects SET revision = ?, snapshot_id = ? WHERE project_id = ? AND revision = ?`, next.Revision, resultSnapshot, turn.ProjectID, current.Revision); err != nil {
		return CommitResult{}, fmt.Errorf("update project pointer: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return CommitResult{}, fmt.Errorf("commit turn: %w", err)
	}
	return CommitResult{Project: Project{ProjectID: turn.ProjectID, Revision: next.Revision, SnapshotID: resultSnapshot, State: next.State}, Inverse: inverse}, nil
}

// LoadHistory returns durable stacks with the newest entry first.
func (s *Store) LoadHistory(ctx context.Context, projectID string) (HistorySnapshot, error) {
	if s.projectID == "" || projectID != s.projectID {
		return HistorySnapshot{}, ErrProjectNotFound
	}
	rows, err := s.db.QueryContext(ctx, `SELECT turn_id, turn_payload, inverse_payload, stack FROM history WHERE project_id = ? ORDER BY stack_order DESC`, projectID)
	if err != nil {
		return HistorySnapshot{}, fmt.Errorf("load history: %w", err)
	}
	defer rows.Close()
	result := HistorySnapshot{}
	for rows.Next() {
		var entryID string
		var turnPayload, inversePayload []byte
		var stack string
		if err := rows.Scan(&entryID, &turnPayload, &inversePayload, &stack); err != nil {
			return HistorySnapshot{}, fmt.Errorf("scan history: %w", err)
		}
		var turn, inverse domain.Turn
		if err := json.Unmarshal(turnPayload, &turn); err != nil {
			return HistorySnapshot{}, fmt.Errorf("decode history turn: %w", err)
		}
		if err := json.Unmarshal(inversePayload, &inverse); err != nil {
			return HistorySnapshot{}, fmt.Errorf("decode history inverse: %w", err)
		}
		entry := HistoryEntry{EntryID: entryID, Turn: turn, Inverse: inverse}
		if stack == "undo" {
			result.Undo = append(result.Undo, entry)
		} else {
			result.Redo = append(result.Redo, entry)
		}
	}
	if err := rows.Err(); err != nil {
		return HistorySnapshot{}, fmt.Errorf("read history: %w", err)
	}
	return result, nil
}

func (s *Store) ClearHistory(ctx context.Context, projectID string) error {
	if s.projectID == "" || projectID != s.projectID {
		return ErrProjectNotFound
	}
	_, err := s.db.ExecContext(ctx, `DELETE FROM history WHERE project_id = ?`, projectID)
	if err != nil {
		return fmt.Errorf("clear history: %w", err)
	}
	return nil
}

func (s *Store) load(ctx context.Context, querier interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, projectID string) (Project, error) {
	var projectIDValue, snapshotID string
	var revision uint64
	if err := querier.QueryRowContext(ctx, `SELECT project_id, revision, snapshot_id FROM projects WHERE project_id = ?`, projectID).Scan(&projectIDValue, &revision, &snapshotID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Project{}, ErrProjectNotFound
		}
		return Project{}, fmt.Errorf("load project: %w", err)
	}
	return s.loadSnapshot(ctx, querier, projectIDValue, revision, snapshotID)
}

func (s *Store) loadSnapshot(ctx context.Context, querier interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, projectID string, revision uint64, snapshotID string) (Project, error) {
	var payload []byte
	var storedDigest string
	var snapshotRevision uint64
	if err := querier.QueryRowContext(ctx, `SELECT revision, payload, digest FROM snapshots WHERE project_id = ? AND snapshot_id = ?`, projectID, snapshotID).Scan(&snapshotRevision, &payload, &storedDigest); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Project{}, ErrCorruptSnapshot
		}
		return Project{}, fmt.Errorf("load snapshot: %w", err)
	}
	if snapshotRevision != revision {
		return Project{}, ErrCorruptSnapshot
	}
	if digest(payload) != storedDigest {
		return Project{}, ErrCorruptSnapshot
	}
	state, err := domain.ParseSnapshot(payload)
	if err != nil {
		return Project{}, fmt.Errorf("%w: %v", ErrCorruptSnapshot, err)
	}
	return Project{ProjectID: projectID, Revision: revision, SnapshotID: snapshotID, State: state}, nil
}

func digest(payload []byte) string {
	sum := sha256.Sum256(payload)
	return hex.EncodeToString(sum[:])
}

func snapshotID(revision uint64) string { return "snapshot-" + strconv.FormatUint(revision, 10) }

func isConstraint(err error) bool {
	if err == nil {
		return false
	}
	text := strings.ToLower(err.Error())
	return strings.Contains(text, "constraint") || strings.Contains(text, "unique")
}
