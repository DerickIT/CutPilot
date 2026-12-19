"""Exercise the embedded migration on disk using only Python's stdlib SQLite."""
from contextlib import closing
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory

sql = Path(sys.argv[1]).read_text(encoding='utf-8')
row = ('prj_1', "John's 中文项目", r'D:\素材\raw #100%.mp4', 'hash', 45001, 1080, 1920, '2026-12-19T01:00:00Z')
insert = 'INSERT INTO projects (id,name,source_path,source_hash,duration_ms,width,height,created_at) VALUES (?,?,?,?,?,?,?,?)'
artifact = "INSERT INTO artifacts VALUES(?,?,'overlay','cache-key','out.mov','hash',512,'{}')"
event = "INSERT INTO events(run_id,type,stage,payload,created_at) VALUES(?,'stage.completed','probe','{}','now')"

def reject(db, statement, args, constraint):
    try:
        db.execute(statement, args)
    except sqlite3.IntegrityError as err:
        assert err.sqlite_errorname == 'SQLITE_CONSTRAINT_' + constraint, err
    else:
        raise AssertionError(f'expected {constraint}: {statement}')

print('Python', sys.version.split()[0], 'SQLite', sqlite3.sqlite_version)
with TemporaryDirectory(dir=Path(__file__).parent) as root:
    path = Path(root) / '中文 100%23 #&mode=rwc' / 'project.db'
    path.parent.mkdir()
    path.touch(exist_ok=False)
    uri = path.as_uri()
    with closing(sqlite3.connect(uri+'?mode=rw', uri=True)) as db:
        db.execute('PRAGMA foreign_keys=ON')
        db.executescript('BEGIN;\n' + sql)
        reject(db, insert, row[:4] + (0,) + row[5:], 'CHECK')
        db.rollback()
        assert db.execute('PRAGMA user_version').fetchone() == (0,)
        assert db.execute('SELECT name FROM sqlite_master').fetchall() == []
        print('PASS failed project insert rolls schema and version back')
        db.executescript('BEGIN;\n' + sql)
        db.execute(insert, row)
        db.commit()
        assert db.execute('PRAGMA user_version').fetchone() == (1,)
        reject(db, insert, ('prj_2',) + row[1:], 'UNIQUE')
        reject(db, artifact, ('orphan','unknown'), 'FOREIGNKEY')
        reject(db, event, ('unknown',), 'FOREIGNKEY')
        reject(db, "INSERT INTO steps(run_id,step_key,status,updated_at) VALUES(?, 'probe', 'pending', 'now')", ('unknown',), 'FOREIGNKEY')
        print('PASS one project per file; orphan artifacts, events and steps rejected')
        db.execute("INSERT INTO runs(id,project_id,instruction,status,created_at,updated_at) VALUES('r','prj_1','','running','now','now')")
        db.execute(artifact, ('a','r'))
        reject(db, artifact, ('b','r'), 'UNIQUE')
        db.execute(event, ('r',))
        db.commit()
        db.execute(event, ('r',))
        db.rollback()
        assert db.execute('PRAGMA foreign_key_check').fetchall() == []
        assert [x[2] for x in db.execute('PRAGMA index_info(idx_events_run_seq)')] == ['run_id','seq']
        print('PASS unique cache key, run/seq index, foreign_key_check and event rollback')
    before = path.read_bytes()
    with closing(sqlite3.connect(uri+'?mode=ro', uri=True)) as db:
        assert db.execute('SELECT * FROM projects').fetchall() == [row]
        assert db.execute('SELECT seq FROM events WHERE run_id=? AND seq>? ORDER BY seq', ('r', 0)).fetchall() == [(1,)]
        assert db.execute('PRAGMA user_version').fetchone() == (1,)
        try:
            db.execute('DELETE FROM projects')
        except sqlite3.OperationalError as err:
            assert err.sqlite_errorname == 'SQLITE_READONLY', err
        else:
            raise AssertionError('read-only write allowed')
    assert path.read_bytes() == before
    print('PASS close/reopen read-only, escaped Unicode path, metadata and sequence persisted; write rejected')
