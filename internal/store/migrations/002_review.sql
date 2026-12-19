-- Additive only: a v1 run or completed export is never evidence of approval.
CREATE TABLE plan_attempts (
    run_id        TEXT NOT NULL REFERENCES runs(id),
    attempt_id    TEXT NOT NULL,
    connection_id TEXT NOT NULL,
    base_revision INTEGER NOT NULL CHECK (base_revision >= 0),
    instruction   TEXT NOT NULL,
    input_hash    TEXT NOT NULL CHECK (length(input_hash) > 0),
    status        TEXT NOT NULL CHECK (status IN ('running','settled','failed','interrupted','cancelled')),
    started_at    TEXT NOT NULL,
    settled_at    TEXT,
    CHECK (status <> 'settled' OR settled_at IS NOT NULL),
    PRIMARY KEY (run_id, attempt_id)
);
CREATE UNIQUE INDEX idx_active_attempt ON plan_attempts(run_id) WHERE status = 'running';

-- The accepted proposal receipt is (true, proposal_id, revision). Only the
-- public submission and resolved evidence are retained, never a Pi session.
CREATE TABLE plan_proposals (
    run_id         TEXT NOT NULL,
    proposal_id    TEXT NOT NULL,
    attempt_id     TEXT NOT NULL,
    revision       INTEGER NOT NULL CHECK (revision > 0),
    payload_hash   TEXT NOT NULL CHECK (length(payload_hash) > 0),
    candidate_json TEXT NOT NULL CHECK (json_valid(candidate_json)),
    evidence_json  TEXT NOT NULL CHECK (json_valid(evidence_json)),
    PRIMARY KEY (run_id, proposal_id),
    UNIQUE (run_id, attempt_id),
    UNIQUE (run_id, revision),
    FOREIGN KEY (run_id, attempt_id) REFERENCES plan_attempts(run_id, attempt_id)
);

-- Selection revisions point back to the full, unedited candidate. Approval
-- freezes the effective plan by reference rather than copying its JSON.
CREATE TABLE review_versions (
    run_id         TEXT NOT NULL,
    revision       INTEGER NOT NULL CHECK (revision > 0),
    proposal_id    TEXT NOT NULL,
    selection_json TEXT NOT NULL CHECK (json_valid(selection_json)),
    effective_json TEXT NOT NULL CHECK (json_valid(effective_json)),
    input_hash     TEXT NOT NULL CHECK (length(input_hash) > 0),
    plan_hash      TEXT NOT NULL CHECK (length(plan_hash) > 0),
    created_at     TEXT NOT NULL,
    PRIMARY KEY (run_id, revision),
    FOREIGN KEY (run_id, proposal_id) REFERENCES plan_proposals(run_id, proposal_id)
);

-- Regeneration increments the run revision before a new candidate exists;
-- its receipt therefore intentionally has no FK to review_versions.
CREATE TABLE review_commands (
    run_id       TEXT NOT NULL REFERENCES runs(id),
    request_id   TEXT NOT NULL,
    action       TEXT NOT NULL CHECK (action IN ('select','regenerate','confirm')),
    payload_hash TEXT NOT NULL CHECK (length(payload_hash) > 0),
    revision     INTEGER NOT NULL CHECK (revision > 0),
    status       TEXT NOT NULL CHECK (status IN ('running','awaiting_confirmation')),
    PRIMARY KEY (run_id, request_id)
);

CREATE TABLE plan_approvals (
    run_id      TEXT NOT NULL,
    revision    INTEGER NOT NULL,
    request_id  TEXT NOT NULL,
    input_hash  TEXT NOT NULL,
    plan_hash   TEXT NOT NULL,
    approved_at TEXT NOT NULL CHECK (length(approved_at) > 0),
    PRIMARY KEY (run_id, revision),
    FOREIGN KEY (run_id, revision) REFERENCES review_versions(run_id, revision),
    FOREIGN KEY (run_id, request_id) REFERENCES review_commands(run_id, request_id)
);

CREATE TABLE execution_leases (
    run_id      TEXT PRIMARY KEY NOT NULL REFERENCES runs(id),
    owner_id    TEXT NOT NULL CHECK (length(owner_id) > 0),
    acquired_at TEXT NOT NULL
);

-- Insert the receipt and approval before changing the run/step in the same
-- transaction. Go still rechecks live resources and does the conditional update.
CREATE TRIGGER require_current_review BEFORE INSERT ON plan_approvals
WHEN NOT EXISTS (
    SELECT 1 FROM runs r
    JOIN steps s ON s.run_id = r.id AND s.step_key = 'plan'
    JOIN review_versions v ON v.run_id = r.id AND v.revision = r.revision
    JOIN plan_proposals p ON p.run_id = v.run_id AND p.proposal_id = v.proposal_id
    JOIN plan_attempts a ON a.run_id = p.run_id AND a.attempt_id = p.attempt_id
    JOIN review_commands c ON c.run_id = r.id AND c.request_id = NEW.request_id
    WHERE r.id = NEW.run_id AND r.status = 'awaiting_confirmation' AND s.status = 'pending'
      AND r.revision = NEW.revision AND a.status = 'settled'
      AND a.input_hash = NEW.input_hash AND v.input_hash = NEW.input_hash AND v.plan_hash = NEW.plan_hash
      AND c.action = 'confirm' AND c.revision = NEW.revision AND c.status = 'running'
)
BEGIN SELECT RAISE(ABORT, 'review is not ready for approval'); END;

-- Append-only records. Guard inserts too: SQLite REPLACE can delete conflicting
-- rows without firing DELETE triggers when recursive_triggers is disabled.
CREATE TRIGGER proposal_no_replace BEFORE INSERT ON plan_proposals
WHEN EXISTS (SELECT 1 FROM plan_proposals WHERE run_id = NEW.run_id
             AND (proposal_id = NEW.proposal_id OR attempt_id = NEW.attempt_id OR revision = NEW.revision))
BEGIN SELECT RAISE(ABORT, 'duplicate proposal'); END;
CREATE TRIGGER proposal_no_update BEFORE UPDATE ON plan_proposals
BEGIN SELECT RAISE(ABORT, 'immutable proposal'); END;
CREATE TRIGGER proposal_no_delete BEFORE DELETE ON plan_proposals
BEGIN SELECT RAISE(ABORT, 'immutable proposal'); END;

CREATE TRIGGER version_no_replace BEFORE INSERT ON review_versions
WHEN EXISTS (SELECT 1 FROM review_versions WHERE run_id = NEW.run_id AND revision = NEW.revision)
BEGIN SELECT RAISE(ABORT, 'duplicate review version'); END;
CREATE TRIGGER version_no_update BEFORE UPDATE ON review_versions
BEGIN SELECT RAISE(ABORT, 'immutable review version'); END;
CREATE TRIGGER version_no_delete BEFORE DELETE ON review_versions
BEGIN SELECT RAISE(ABORT, 'immutable review version'); END;

CREATE TRIGGER command_no_replace BEFORE INSERT ON review_commands
WHEN EXISTS (SELECT 1 FROM review_commands WHERE run_id = NEW.run_id AND request_id = NEW.request_id)
BEGIN SELECT RAISE(ABORT, 'duplicate review command'); END;
CREATE TRIGGER command_no_update BEFORE UPDATE ON review_commands
BEGIN SELECT RAISE(ABORT, 'immutable review command'); END;
CREATE TRIGGER command_no_delete BEFORE DELETE ON review_commands
BEGIN SELECT RAISE(ABORT, 'immutable review command'); END;

CREATE TRIGGER approval_no_replace BEFORE INSERT ON plan_approvals
WHEN EXISTS (SELECT 1 FROM plan_approvals WHERE run_id = NEW.run_id AND revision = NEW.revision)
BEGIN SELECT RAISE(ABORT, 'duplicate approval'); END;
CREATE TRIGGER approval_no_update BEFORE UPDATE ON plan_approvals
BEGIN SELECT RAISE(ABORT, 'immutable approval'); END;
CREATE TRIGGER approval_no_delete BEFORE DELETE ON plan_approvals
BEGIN SELECT RAISE(ABORT, 'immutable approval'); END;

PRAGMA user_version = 2;
