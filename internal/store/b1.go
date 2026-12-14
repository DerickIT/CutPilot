package store

import (
	"context"
	"crypto/rand"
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
	"unicode/utf8"

	"example.com/cutpilot/internal/domain"
	_ "modernc.org/sqlite"
)

const b1StoreSchemaVersion = 1

var (
	ErrB1ProjectCorrupt     = errors.New("project_corrupt")
	ErrB1UnsupportedSchema  = errors.New("unsupported_schema")
	ErrB1RevisionConflict   = errors.New("revision_conflict")
	ErrB1StorageUnavailable = errors.New("storage_unavailable")
)

type B1LoadStatus string
type B1SourceVideoStatus string

const (
	B1LoadEmpty       B1LoadStatus        = "empty"
	B1LoadReady       B1LoadStatus        = "ready"
	B1SourceNone      B1SourceVideoStatus = "none"
	B1SourceAvailable B1SourceVideoStatus = "available"
	B1SourceMissing   B1SourceVideoStatus = "missing"
)

type B1LoadResult struct {
	Status            B1LoadStatus        `json:"status"`
	Project           *domain.B1Project   `json:"project,omitempty"`
	SourceVideoStatus B1SourceVideoStatus `json:"source_video_status,omitempty"`
}
type B1Store struct {
	db  *sql.DB
	dir string
}

// OpenWorkbenchStore opens the isolated v1 database under the platform user config directory.
func OpenWorkbenchStore() (*B1Store, error) {
	configDir, err := os.UserConfigDir()
	if err != nil {
		return nil, fmt.Errorf("%w: resolve user config directory", ErrB1StorageUnavailable)
	}
	return OpenWorkbenchStoreAt(configDir)
}

// OpenWorkbenchStoreAt opens <configDir>/CutPilot/Workbench/project.db; it never touches the legacy directory.
func OpenWorkbenchStoreAt(configDir string) (*B1Store, error) {
	if configDir == "" {
		return nil, fmt.Errorf("%w: config directory is required", ErrB1StorageUnavailable)
	}
	dir := filepath.Join(configDir, "CutPilot", "Workbench")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, fmt.Errorf("%w: create workbench directory", ErrB1StorageUnavailable)
	}
	abs, err := filepath.Abs(dir)
	if err != nil {
		return nil, fmt.Errorf("%w: resolve workbench directory", ErrB1StorageUnavailable)
	}
	db, err := sql.Open("sqlite", filepath.Join(abs, "project.db")+"?_txlock=immediate")
	if err != nil {
		return nil, fmt.Errorf("%w: open database", ErrB1StorageUnavailable)
	}
	db.SetMaxOpenConns(1)
	s := &B1Store{db: db, dir: abs}
	if err := s.initialize(context.Background()); err != nil {
		_ = db.Close()
		return nil, err
	}
	return s, nil
}

// Close releases database resources.
func (s *B1Store) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	return s.db.Close()
}

func (s *B1Store) initialize(ctx context.Context) error {
	// Inspect user_version before enabling WAL. journal_mode=WAL can create or
	// modify sidecar files, which is forbidden when rejecting an unsupported or
	// corrupt database.
	var version int
	if err := s.db.QueryRowContext(ctx, "PRAGMA user_version").Scan(&version); err != nil {
		return fmt.Errorf("%w: read schema version", ErrB1ProjectCorrupt)
	}
	if version > b1StoreSchemaVersion {
		return fmt.Errorf("%w: %d", ErrB1UnsupportedSchema, version)
	}
	if version != 0 && version != b1StoreSchemaVersion {
		return fmt.Errorf("%w: %d", ErrB1UnsupportedSchema, version)
	}
	var tables int
	if version == 0 {
		if err := s.db.QueryRowContext(ctx, "SELECT count(*) FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").Scan(&tables); err != nil {
			return fmt.Errorf("%w: inspect database", ErrB1ProjectCorrupt)
		}
		if tables != 0 {
			return fmt.Errorf("%w: unversioned database has tables", ErrB1ProjectCorrupt)
		}
	}
	if version == b1StoreSchemaVersion {
		if err := s.verify(ctx); err != nil {
			return err
		}
		if _, err := s.LoadCurrentProject(ctx); err != nil {
			return err
		}
	}
	for _, q := range []string{"PRAGMA foreign_keys=ON", "PRAGMA journal_mode=WAL", "PRAGMA synchronous=FULL", "PRAGMA busy_timeout=5000"} {
		if _, err := s.db.ExecContext(ctx, q); err != nil {
			return fmt.Errorf("%w: configure database", ErrB1StorageUnavailable)
		}
	}
	if version == b1StoreSchemaVersion {
		return s.verify(ctx)
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("%w: begin schema creation", ErrB1StorageUnavailable)
	}
	defer tx.Rollback()
	for _, q := range []string{
		`CREATE TABLE current_project (singleton INTEGER PRIMARY KEY CHECK(singleton=1), schema_version INTEGER NOT NULL, revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 9223372036854775807), payload BLOB NOT NULL)`,
		"PRAGMA user_version=1",
	} {
		if _, err := tx.ExecContext(ctx, q); err != nil {
			return fmt.Errorf("%w: create schema", ErrB1StorageUnavailable)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("%w: commit schema", ErrB1StorageUnavailable)
	}
	return nil
}

func (s *B1Store) verify(ctx context.Context) error {
	var integrity string
	if err := s.db.QueryRowContext(ctx, "PRAGMA integrity_check").Scan(&integrity); err != nil || integrity != "ok" {
		return fmt.Errorf("%w: database integrity", ErrB1ProjectCorrupt)
	}
	var n int
	if err := s.db.QueryRowContext(ctx, "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='current_project'").Scan(&n); err != nil || n != 1 {
		return fmt.Errorf("%w: missing current project table", ErrB1ProjectCorrupt)
	}
	return nil
}

// LoadCurrentProject returns empty or the validated current project and derived source reference status.
func (s *B1Store) LoadCurrentProject(ctx context.Context) (B1LoadResult, error) {
	var version int
	var revision int64
	var payload []byte
	err := s.db.QueryRowContext(ctx, "SELECT schema_version,revision,payload FROM current_project WHERE singleton=1").Scan(&version, &revision, &payload)
	if errors.Is(err, sql.ErrNoRows) {
		return B1LoadResult{Status: B1LoadEmpty}, nil
	}
	if err != nil {
		return B1LoadResult{}, fmt.Errorf("%w: read project", ErrB1StorageUnavailable)
	}
	if version != domain.B1SchemaVersion {
		return B1LoadResult{}, fmt.Errorf("%w: project schema %d", ErrB1UnsupportedSchema, version)
	}
	p, err := decodeB1ProjectPayload(payload)
	if err != nil {
		return B1LoadResult{}, fmt.Errorf("%w: invalid payload", ErrB1ProjectCorrupt)
	}
	if err := p.Validate(); err != nil {
		return B1LoadResult{}, fmt.Errorf("%w: invalid stored project", ErrB1ProjectCorrupt)
	}
	if p.Revision != strconv.FormatInt(revision, 10) {
		return B1LoadResult{}, fmt.Errorf("%w: revision mismatch", ErrB1ProjectCorrupt)
	}
	status := B1SourceNone
	if p.SourceVideo != nil {
		status = sourceStatus(*p.SourceVideo)
	}
	return B1LoadResult{Status: B1LoadReady, Project: &p, SourceVideoStatus: status}, nil
}

// decodeB1ProjectPayload requires every protocol object and property, while
// allowing explicitly empty manuscript text and explicit null source_video.
func decodeB1ProjectPayload(payload []byte) (domain.B1Project, error) {
	if !utf8.Valid(payload) {
		return domain.B1Project{}, errors.New("invalid UTF-8 payload")
	}
	var root map[string]json.RawMessage
	if err := json.Unmarshal(payload, &root); err != nil || root == nil {
		return domain.B1Project{}, errors.New("invalid project object")
	}
	for _, key := range []string{"schema_version", "project_id", "revision", "manuscript", "source_video"} {
		if value, ok := root[key]; !ok || (key != "source_video" && string(value) == "null") {
			return domain.B1Project{}, fmt.Errorf("missing %s", key)
		}
	}
	var manuscript map[string]json.RawMessage
	if err := json.Unmarshal(root["manuscript"], &manuscript); err != nil || manuscript == nil {
		return domain.B1Project{}, errors.New("invalid manuscript object")
	}
	if value, ok := manuscript["text"]; !ok || string(value) == "null" {
		return domain.B1Project{}, errors.New("missing manuscript text")
	}
	var source json.RawMessage = root["source_video"]
	if string(source) != "null" {
		var video map[string]json.RawMessage
		if err := json.Unmarshal(source, &video); err != nil || video == nil {
			return domain.B1Project{}, errors.New("invalid source video object")
		}
		for _, key := range []string{"source_path", "display_name", "file_size_bytes", "modified_time_unix_ns"} {
			if value, ok := video[key]; !ok || string(value) == "null" {
				return domain.B1Project{}, fmt.Errorf("missing source video %s", key)
			}
		}
	}
	var p domain.B1Project
	dec := json.NewDecoder(strings.NewReader(string(payload)))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&p); err != nil {
		return domain.B1Project{}, err
	}
	var extra any
	if err := dec.Decode(&extra); err != io.EOF {
		return domain.B1Project{}, errors.New("trailing payload")
	}
	return p, nil
}

// CreateCurrentProject creates the first project at revision 1 with a generated UUIDv4 ID.
func (s *B1Store) CreateCurrentProject(ctx context.Context, manuscript domain.B1Manuscript, source *domain.B1SourceVideo) (domain.B1Project, error) {
	id, err := newB1ID()
	if err != nil {
		return domain.B1Project{}, fmt.Errorf("%w: generate project id", ErrB1StorageUnavailable)
	}
	p := domain.B1Project{SchemaVersion: domain.B1SchemaVersion, ProjectID: id, Revision: "1", Manuscript: manuscript, SourceVideo: source}
	if err := p.Validate(); err != nil {
		return domain.B1Project{}, err
	}
	payload, err := json.Marshal(p)
	if err != nil {
		return domain.B1Project{}, fmt.Errorf("%w: encode project", ErrB1StorageUnavailable)
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return domain.B1Project{}, fmt.Errorf("%w: begin create", ErrB1StorageUnavailable)
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(ctx, "INSERT INTO current_project(singleton,schema_version,revision,payload) VALUES(1,?,?,?)", p.SchemaVersion, 1, payload); err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			return domain.B1Project{}, ErrB1RevisionConflict
		}
		return domain.B1Project{}, fmt.Errorf("%w: create project", ErrB1StorageUnavailable)
	}
	if err = tx.Commit(); err != nil {
		return domain.B1Project{}, fmt.Errorf("%w: commit create", ErrB1StorageUnavailable)
	}
	return p, nil
}

// SaveCurrentProject atomically replaces mutable B1 content using an expected-revision CAS; identical content is idempotent.
func (s *B1Store) SaveCurrentProject(ctx context.Context, projectID, expectedRevision string, manuscript domain.B1Manuscript, source *domain.B1SourceVideo) (domain.B1Project, error) {
	if projectID == "" || expectedRevision == "" {
		return domain.B1Project{}, domain.ErrB1InvalidProject
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return domain.B1Project{}, fmt.Errorf("%w: begin save", ErrB1StorageUnavailable)
	}
	defer tx.Rollback()
	var version int
	var revision int64
	var payload []byte
	err = tx.QueryRowContext(ctx, "SELECT schema_version,revision,payload FROM current_project WHERE singleton=1").Scan(&version, &revision, &payload)
	if errors.Is(err, sql.ErrNoRows) {
		return domain.B1Project{}, ErrB1RevisionConflict
	}
	if err != nil {
		return domain.B1Project{}, fmt.Errorf("%w: read current project", ErrB1StorageUnavailable)
	}
	if version != domain.B1SchemaVersion {
		return domain.B1Project{}, fmt.Errorf("%w: project schema %d", ErrB1UnsupportedSchema, version)
	}
	current, err := decodeB1ProjectPayload(payload)
	if err != nil {
		return domain.B1Project{}, fmt.Errorf("%w: invalid payload", ErrB1ProjectCorrupt)
	}
	if err := current.Validate(); err != nil || current.Revision != strconv.FormatInt(revision, 10) {
		return domain.B1Project{}, fmt.Errorf("%w: invalid current project", ErrB1ProjectCorrupt)
	}
	if current.ProjectID != projectID {
		return domain.B1Project{}, ErrB1RevisionConflict
	}
	if expectedRevision != current.Revision {
		return domain.B1Project{}, fmt.Errorf("%w: current revision %s", ErrB1RevisionConflict, current.Revision)
	}
	next := current
	next.Manuscript = manuscript
	next.SourceVideo = source
	// Compare the persisted content, not serialization formatting.
	if manuscript.Text == current.Manuscript.Text && sameB1Source(source, current.SourceVideo) {
		if err := tx.Commit(); err != nil {
			return domain.B1Project{}, fmt.Errorf("%w: finish idempotent save", ErrB1StorageUnavailable)
		}
		return current, nil
	}
	if revision == domain.B1MaxRevision {
		return domain.B1Project{}, fmt.Errorf("%w: revision exhausted", domain.ErrB1InvalidProject)
	}
	next.Revision = strconv.FormatInt(revision+1, 10)
	if err := next.Validate(); err != nil {
		return domain.B1Project{}, err
	}
	nextPayload, err := json.Marshal(next)
	if err != nil {
		return domain.B1Project{}, fmt.Errorf("%w: encode project", ErrB1StorageUnavailable)
	}
	result, err := tx.ExecContext(ctx, "UPDATE current_project SET revision=?,payload=? WHERE singleton=1 AND revision=?", revision+1, nextPayload, revision)
	if err != nil {
		return domain.B1Project{}, fmt.Errorf("%w: update project", ErrB1StorageUnavailable)
	}
	affected, _ := result.RowsAffected()
	if affected != 1 {
		return domain.B1Project{}, ErrB1RevisionConflict
	}
	if err := tx.Commit(); err != nil {
		return domain.B1Project{}, fmt.Errorf("%w: commit save", ErrB1StorageUnavailable)
	}
	return next, nil
}

func sourceStatus(v domain.B1SourceVideo) B1SourceVideoStatus {
	info, err := os.Stat(v.SourcePath)
	if err != nil || !info.Mode().IsRegular() || info.Size() < 0 || strconv.FormatInt(info.Size(), 10) != v.FileSizeBytes || strconv.FormatInt(info.ModTime().UnixNano(), 10) != v.ModifiedTimeUnixNS {
		return B1SourceMissing
	}
	f, err := os.Open(v.SourcePath)
	if err != nil {
		return B1SourceMissing
	}
	_ = f.Close()
	return B1SourceAvailable
}
func sameB1Source(a, b *domain.B1SourceVideo) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return *a == *b
}
func newB1ID() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return hex.EncodeToString(b[:]), nil
}
