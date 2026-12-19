// Package store owns CutPilot's project databases and registers the SQLite driver.
package store

import (
	"context"
	"database/sql"
	_ "embed"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	"cutpilot/internal/domain"

	_ "modernc.org/sqlite"
)

//go:embed migrations/001_initial.sql
var initialSchema string

// Create exclusively reserves dbPath. The project service supplies a path
// beneath its trusted projects directory, not a path supplied by a worker.
func Create(ctx context.Context, dbPath string, p domain.Project) (err error) {
	if err := ctx.Err(); err != nil {
		return err
	}
	path, err := databasePath(dbPath)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return fmt.Errorf("create project directory: %w", err)
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_RDWR, 0600)
	if err != nil {
		return fmt.Errorf("reserve project database: %w", err)
	}
	// Clean up only our reservation, and only after SQLite has closed it.
	reserved, statErr := f.Stat()
	committed := false
	defer func() {
		if committed || reserved == nil {
			return
		}
		current, checkErr := os.Lstat(path)
		if checkErr == nil && os.SameFile(reserved, current) {
			err = errors.Join(err, os.Remove(path))
		} else if checkErr != nil && !errors.Is(checkErr, fs.ErrNotExist) {
			err = errors.Join(err, checkErr)
		}
	}()
	if err := errors.Join(statErr, f.Close()); err != nil {
		return fmt.Errorf("reserve project database: %w", err)
	}

	db, err := open(path, "rw")
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, db.Close()) }()
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin project transaction: %w", err)
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, initialSchema); err != nil {
		return fmt.Errorf("initialize project schema: %w", err)
	}
	if err := migrateReview(ctx, tx); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO projects
		(id, name, source_path, source_hash, duration_ms, width, height, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, p.ID, p.Name, p.SourcePath, p.SourceHash,
		p.DurationMS, p.Width, p.Height, p.CreatedAt); err != nil {
		return fmt.Errorf("insert project: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit project: %w", err)
	}
	committed = true
	return nil
}

func openExisting(ctx context.Context, dbPath, mode string) (*sql.DB, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	path, err := databasePath(dbPath)
	if err != nil {
		return nil, err
	}
	info, err := os.Lstat(path)
	if err != nil {
		return nil, fmt.Errorf("stat project database: %w", err)
	}
	if !info.Mode().IsRegular() {
		return nil, fmt.Errorf("project database is not a regular file: %w", fs.ErrInvalid)
	}
	return open(path, mode)
}

// Load opens an existing database read-only. It never initializes or migrates
// a file encountered while enumerating projects.
func Load(ctx context.Context, dbPath string) (p domain.Project, err error) {
	db, err := openExisting(ctx, dbPath, "ro")
	if err != nil {
		return p, err
	}
	defer func() { err = errors.Join(err, db.Close()) }()
	var version int
	if err := db.QueryRowContext(ctx, "PRAGMA user_version").Scan(&version); err != nil {
		return p, fmt.Errorf("read project schema version: %w", err)
	}
	if !readableProjectVersion(version) {
		return p, fmt.Errorf("unsupported project schema version %d", version)
	}
	err = db.QueryRowContext(ctx, `SELECT id, name, source_path, source_hash,
		duration_ms, width, height, created_at FROM projects`).Scan(&p.ID, &p.Name,
		&p.SourcePath, &p.SourceHash, &p.DurationMS, &p.Width, &p.Height, &p.CreatedAt)
	if err != nil {
		return domain.Project{}, fmt.Errorf("read project: %w", err)
	}
	return p, nil
}

func databasePath(path string) (string, error) {
	if path == "" || strings.ContainsRune(path, 0) {
		return "", fmt.Errorf("project database path: %w", fs.ErrInvalid)
	}
	return filepath.Abs(path)
}

func open(path, mode string) (*sql.DB, error) {
	db, err := sql.Open("sqlite", dataSource(path, mode))
	if err != nil {
		return nil, fmt.Errorf("open project database: %w", err)
	}
	db.SetMaxOpenConns(1)
	return db, nil
}

func dataSource(path, mode string) string {
	path = filepath.ToSlash(path)
	if !strings.HasPrefix(path, "/") {
		path = "/" + path // file:///C:/... on Windows
	}
	// Escape the file name separately from driver options. Apply foreign keys
	// on every new connection, including replacements opened by database/sql.
	query := url.Values{"mode": {mode}, "_pragma": {"foreign_keys(1)", "busy_timeout(3000)"}}
	if mode == "rw" {
		// Serialize read/modify/write transactions before loading their checkpoint.
		query.Set("_txlock", "immediate")
	}
	u := url.URL{Scheme: "file", Path: path, RawQuery: query.Encode()}
	return u.String()
}
