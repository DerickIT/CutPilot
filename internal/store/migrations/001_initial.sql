CREATE TABLE projects (
    id          TEXT PRIMARY KEY NOT NULL CHECK (length(id) > 0),
    name        TEXT NOT NULL CHECK (length(name) > 0),
    source_path TEXT NOT NULL CHECK (length(source_path) > 0),
    source_hash TEXT NOT NULL CHECK (length(source_hash) > 0),
    duration_ms INTEGER NOT NULL CHECK (duration_ms > 0),
    width       INTEGER NOT NULL CHECK (width > 0),
    height      INTEGER NOT NULL CHECK (height > 0),
    created_at  TEXT NOT NULL CHECK (length(created_at) > 0)
);
-- Each project.db belongs to exactly one project, regardless of its ID.
CREATE UNIQUE INDEX idx_single_project ON projects ((1));

CREATE TABLE runs (
    id          TEXT PRIMARY KEY NOT NULL,
    project_id  TEXT NOT NULL REFERENCES projects(id),
    instruction TEXT NOT NULL,
    status      TEXT NOT NULL,
    revision    INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE INDEX idx_runs_project ON runs (project_id, created_at);

CREATE TABLE steps (
    run_id      TEXT NOT NULL REFERENCES runs(id),
    step_key    TEXT NOT NULL,
    status      TEXT NOT NULL,
    input_hash  TEXT,
    artifact_id TEXT,
    attempts    INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    last_error  TEXT,
    updated_at  TEXT NOT NULL,
    PRIMARY KEY (run_id, step_key)
);

CREATE TABLE artifacts (
    id         TEXT PRIMARY KEY NOT NULL,
    run_id     TEXT NOT NULL REFERENCES runs(id),
    kind       TEXT NOT NULL,
    cache_key  TEXT NOT NULL,
    file_path  TEXT NOT NULL,
    sha256     TEXT NOT NULL,
    size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
    meta_json  TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_artifact_cache ON artifacts (run_id, kind, cache_key);

CREATE TABLE events (
    seq        INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id     TEXT NOT NULL REFERENCES runs(id),
    type       TEXT NOT NULL,
    stage      TEXT,
    payload    TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX idx_events_run_seq ON events (run_id, seq);

PRAGMA user_version = 1;
