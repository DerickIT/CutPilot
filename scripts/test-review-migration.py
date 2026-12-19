"""Run with python -I scripts/test-review-migration.py. No Go driver required."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from threading import Barrier


MIGRATIONS = Path(__file__).resolve().parents[1] / 'internal/store/migrations'
V1 = (MIGRATIONS / '001_initial.sql').read_text(encoding='utf-8')
V2 = (MIGRATIONS / '002_review.sql').read_text(encoding='utf-8')
EVENT = "INSERT INTO events(run_id,type,stage,payload,created_at) VALUES(?,?,'plan','{}','now')"
COMMAND = "INSERT INTO review_commands VALUES('r',?,'confirm',?,?,'running')"
APPROVE = "INSERT INTO plan_approvals VALUES('r',?,?,'input',?,'now')"
REPLAY = "SELECT seq,type FROM events WHERE run_id = ? AND seq > ? ORDER BY seq LIMIT ?"


def connect(path, mode='rw'):
    db = sqlite3.connect(path.as_uri() + '?mode=' + mode, uri=True, timeout=5)
    db.execute('PRAGMA foreign_keys = ON')
    return db


def reject(db, query, args=(), reason=None):
    try:
        db.execute(query, args)
    except sqlite3.IntegrityError as err:
        if reason is not None:
            assert err.sqlite_errorname == 'SQLITE_CONSTRAINT_' + reason, err
    else:
        raise AssertionError(f'unexpected success: {query}')


def migrate(path):
    with closing(connect(path, 'rwc')) as db:
        db.executescript('BEGIN;\n' + V1)
        db.execute("INSERT INTO projects VALUES('p','项目','原片.mp4','hash',30000,1920,1080,'now')")
        for run in ['r', 'other']:
            db.execute("INSERT INTO runs VALUES(?, 'p','','running',0,'now','now')", (run,))
        db.execute("INSERT INTO steps(run_id,step_key,status,updated_at) VALUES('r','plan','running','now')")
        db.execute(EVENT, ('other', 'stage.started'))
        db.commit()
        # DDL and user_version must both be rolled back on a late failure.
        db.executescript('BEGIN;\n' + V2)
        reject(db, "INSERT INTO execution_leases VALUES('missing','owner','now')", reason='FOREIGNKEY')
        db.rollback()
        assert db.execute('PRAGMA user_version').fetchone() == (1,)
        assert not db.execute("SELECT 1 FROM sqlite_master WHERE name='review_versions'").fetchall()
        db.executescript('BEGIN;\n' + V2 + '\nCOMMIT;')
        assert db.execute('PRAGMA user_version').fetchone() == (2,)
        assert db.execute('SELECT name FROM projects').fetchone() == ('项目',)
        assert db.execute('SELECT count(*) FROM plan_approvals').fetchone() == (0,)
        assert db.execute(REPLAY, ('other', 0, 256)).fetchall() == [(1, 'stage.started')]
    print('PASS v1 -> v2 rollback and retry; prior project and event preserved, no inferred approval')


def prepare_review(path):
    with closing(connect(path)) as db, db:
        db.execute("INSERT INTO plan_attempts VALUES('r','a','connection',0,'','input','running','now',NULL)")
        reject(db, "INSERT INTO plan_attempts VALUES('r','b','connection',0,'','input','running','now',NULL)", reason='UNIQUE')
        proposal = "INSERT INTO plan_proposals VALUES(?,?,'a',1,?,'{}','[]')"
        reject(db, proposal, ('other','p','hash'), 'FOREIGNKEY')
        db.execute(proposal, ('r','p','hash'))
        reject(db, proposal, ('r','p','changed'))
        reject(db, proposal, ('r','different','hash'))
        assert db.execute("SELECT payload_hash,revision FROM plan_proposals WHERE run_id='r' AND proposal_id='p'").fetchone() == ('hash', 1)
        version = "INSERT INTO review_versions VALUES('r',?,'p',?,'{}','input',?,'now')"
        db.execute(version, (1,'["scene_1"]','original'))
        db.execute("UPDATE runs SET revision=1 WHERE id='r'")
        db.execute(EVENT, ('r','plan.proposed'))
        db.execute("UPDATE runs SET status='awaiting_confirmation' WHERE id='r'")
        db.execute("UPDATE steps SET status='pending' WHERE run_id='r'")
        db.execute('SAVEPOINT premature')
        db.execute(COMMAND, ('early','hash',1))
        reject(db, APPROVE, (1,'early','original'))
        db.execute('ROLLBACK TO premature')
        db.execute('RELEASE premature')
        db.execute("UPDATE plan_attempts SET status='settled',settled_at='now' WHERE run_id='r'")
        db.execute(EVENT, ('r','plan.review_ready'))
        db.execute(EVENT, ('other','stage.completed'))
        db.execute(version, (2,'[]','captions'))
        db.execute("UPDATE runs SET revision=2 WHERE id='r'")
        db.execute("INSERT INTO review_commands VALUES('r','select','select','chosen',2,'awaiting_confirmation')")
        db.execute(EVENT, ('r','plan.selection_changed'))
        db.execute('SAVEPOINT stale')
        db.execute(COMMAND, ('old','hash',1))
        reject(db, APPROVE, (1,'old','original'))
        db.execute('ROLLBACK TO stale')
        db.execute('RELEASE stale')
        reject(db, APPROVE, (2,'select','captions'))
        reject(db, COMMAND, ('select','changed',2))
        for table in ['plan_proposals', 'review_versions', 'review_commands']:
            reject(db, f'UPDATE {table} SET revision=99')
            reject(db, f'DELETE FROM {table}')
            reject(db, f'INSERT OR REPLACE INTO {table} SELECT * FROM {table}')
    print('PASS one live attempt; run-scoped foreign keys, immutable history, receipt keys and stale/unsettled rejection')


def confirm(db, request, digest):
    db.execute('BEGIN IMMEDIATE')
    receipt = db.execute("SELECT payload_hash,revision,status FROM review_commands WHERE run_id='r' AND request_id=?", (request,)).fetchone()
    if receipt:
        return 'replay' if receipt == (digest, 2, 'running') else 'conflict'
    if db.execute("SELECT status,revision FROM runs WHERE id='r'").fetchone() != ('awaiting_confirmation', 2):
        return 'conflict'
    db.execute(COMMAND, (request,digest,2))
    reject(db, APPROVE, (2,request,'different-hash'))
    db.execute(APPROVE, (2,request,'captions'))
    changed = db.execute("UPDATE runs SET status='running' WHERE id='r' AND status='awaiting_confirmation' AND revision=2")
    assert changed.rowcount == 1
    db.execute("UPDATE steps SET status='succeeded' WHERE run_id='r' AND step_key='plan'")
    db.execute("INSERT INTO execution_leases VALUES('r',?,'now')", (request,))
    db.execute(EVENT, ('r','plan.confirmed'))
    db.execute(EVENT, ('r','stage.completed'))
    return 'winner'


def race(path):
    with closing(connect(path)) as db:
        assert confirm(db,'rollback','hash') == 'winner'
        db.rollback()
        for table in ['execution_leases', 'plan_approvals']:
            assert db.execute(f'SELECT count(*) FROM {table}').fetchone() == (0,)
        assert db.execute("SELECT status FROM runs WHERE id='r'").fetchone() == ('awaiting_confirmation',)
        assert db.execute("SELECT status FROM steps WHERE run_id='r'").fetchone() == ('pending',)
        assert not db.execute("SELECT 1 FROM review_commands WHERE request_id='rollback'").fetchall()
    gate = Barrier(2)

    def submit(request):
        with closing(connect(path)) as db, db:
            gate.wait(timeout=5)
            return confirm(db, request, 'hash')

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(submit, ['window1', 'window2']))
    assert sorted(results) == ['conflict','winner'], results
    with closing(connect(path)) as db, db:
        winner, = db.execute('SELECT request_id FROM plan_approvals').fetchone()
        assert confirm(db, winner, 'hash') == 'replay'
        db.commit()
        assert confirm(db, winner, 'changed') == 'conflict'
        reject(db, "INSERT INTO execution_leases VALUES('r','other','now')", reason='PRIMARYKEY')
        reject(db, "UPDATE plan_approvals SET approved_at='changed'")
        reject(db, 'DELETE FROM plan_approvals')
    print('PASS confirmation rollback, two concurrent connections, single lease, idempotent replay and payload conflict')
    with closing(connect(path, 'ro')) as db:
        assert db.execute('PRAGMA foreign_key_check').fetchall() == []
        assert db.execute("SELECT status FROM steps WHERE run_id='r'").fetchone() == ('succeeded',)
        assert db.execute('SELECT owner_id FROM execution_leases').fetchall() == [(winner,)]
        assert db.execute('SELECT revision,request_id FROM plan_approvals').fetchall() == [(2,winner)]
        page = db.execute(REPLAY, ('r', 0, 2)).fetchall()
        assert page == [(2,'plan.proposed'),(3,'plan.review_ready')]
        assert db.execute(REPLAY, ('r', page[-1][0], 256)).fetchall() == [
            (5,'plan.selection_changed'),(6,'plan.confirmed'),(7,'stage.completed')]
    print('PASS read-only reopen, one approval, per-run cursor replay across sequence gaps, foreign_key_check')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('assertions must be enabled')
    print('Python stdlib SQLite', sqlite3.sqlite_version)
    with TemporaryDirectory() as folder:
        project = Path(folder) / 'project.db'
        migrate(project)
        prepare_review(project)
        race(project)
