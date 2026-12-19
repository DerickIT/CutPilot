package store

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"io"
	"reflect"
	"strings"
	"testing"
)

// Observe database/sql calls only. scripts/test-review-migration.py exercises
// SQLite itself, including the DDL, constraints, locking and reopen behavior.
type sqlProbe struct {
	version, fk int64
	execError   error
	calls       []string
	query       string
	args        []driver.NamedValue
	rows        [][]driver.Value
}

func (p *sqlProbe) Connect(context.Context) (driver.Conn, error) { return p, nil }
func (p *sqlProbe) Driver() driver.Driver                        { return nil }
func (p *sqlProbe) Close() error                                 { return nil }
func (p *sqlProbe) Prepare(string) (driver.Stmt, error)          { return nil, driver.ErrSkip }
func (p *sqlProbe) Begin() (driver.Tx, error) {
	p.calls = append(p.calls, "begin")
	return p, nil
}
func (p *sqlProbe) Commit() error {
	p.calls = append(p.calls, "commit")
	return nil
}
func (p *sqlProbe) Rollback() error {
	p.calls = append(p.calls, "rollback")
	return nil
}
func (p *sqlProbe) ExecContext(_ context.Context, query string, _ []driver.NamedValue) (driver.Result, error) {
	if query != reviewSchema || query == "" {
		return nil, errors.New("unexpected SQL")
	}
	p.calls = append(p.calls, "v2")
	return driver.RowsAffected(0), p.execError
}
func (p *sqlProbe) QueryContext(_ context.Context, query string, args []driver.NamedValue) (driver.Rows, error) {
	switch query {
	case "PRAGMA foreign_keys":
		return &probeRows{values: [][]driver.Value{{p.fk}}}, nil
	case "PRAGMA user_version":
		return &probeRows{values: [][]driver.Value{{p.version}}}, nil
	default:
		p.query, p.args = query, args
		return &probeRows{values: p.rows}, nil
	}
}

type probeRows struct{ values [][]driver.Value }

func (r *probeRows) Columns() []string {
	if len(r.values) > 0 && len(r.values[0]) == 1 {
		return []string{"pragma"}
	}
	return []string{"seq", "run_id", "created_at", "type", "stage", "payload"}
}
func (r *probeRows) Close() error { return nil }
func (r *probeRows) Next(dest []driver.Value) error {
	if len(r.values) == 0 {
		return io.EOF
	}
	copy(dest, r.values[0])
	r.values = r.values[1:]
	return nil
}

func TestMigrateReviewTransaction(t *testing.T) {
	failure := errors.New("DDL failed")
	for _, tt := range []struct {
		name        string
		version, fk int64
		execErr     error
		want        string
	}{
		{"upgrade", 1, 1, nil, "begin v2 commit"},
		{"current", 2, 1, nil, "begin commit"},
		{"unknown", 3, 1, nil, "begin rollback"},
		{"empty", 0, 1, nil, "begin rollback"},
		{"keys disabled", 1, 0, nil, "begin rollback"},
		{"failed migration", 1, 1, failure, "begin v2 rollback"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			p := &sqlProbe{version: tt.version, fk: tt.fk, execError: tt.execErr}
			db := sql.OpenDB(p)
			defer db.Close()
			err := MigrateReview(t.Context(), db)
			if (err != nil) != strings.HasSuffix(tt.want, "rollback") || (tt.execErr != nil && !errors.Is(err, failure)) {
				t.Fatalf("unexpected migration result: %v", err)
			}
			if got := strings.Join(p.calls, " "); got != tt.want {
				t.Fatalf("got %s, want %s", got, tt.want)
			}
			if readableProjectVersion(int(tt.version)) != (tt.version == 1 || tt.version == 2) {
				t.Fatalf("incorrect read compatibility for v%d", tt.version)
			}
		})
	}
}

func TestListEventsPage(t *testing.T) {
	p := &sqlProbe{rows: [][]driver.Value{
		{int64(4), "r", "t", "plan.proposed", "plan", `{"revision":1}`},
		{int64(8), "r", "t", "run.interrupted", "", []byte(`{}`)},
	}}
	db := sql.OpenDB(p)
	defer db.Close()
	for _, c := range []struct {
		run string
		seq int64
	}{{" ", 0}, {"r", -1}} {
		if _, err := ListEvents(t.Context(), db, c.run, c.seq); err == nil || p.query != "" {
			t.Fatal("invalid cursor reached database")
		}
	}
	events, err := ListEvents(t.Context(), db, "r", 3)
	if err != nil || len(events) != 2 || events[0].Seq != 4 || events[1].Seq != 8 || string(events[0].Payload) != `{"revision":1}` {
		t.Fatalf("bad replay: %+v, %v", events, err)
	}
	args := []driver.NamedValue{{Ordinal: 1, Value: "r"}, {Ordinal: 2, Value: int64(3)}, {Ordinal: 3, Value: int64(EventPageSize)}}
	if !reflect.DeepEqual(p.args, args) || !strings.Contains(p.query, "WHERE run_id = ? AND seq > ? ORDER BY seq LIMIT ?") {
		t.Fatalf("unexpected replay query: %s %+v", p.query, p.args)
	}
	p.rows[1][5] = "not JSON"
	if partial, err := ListEvents(t.Context(), db, "r", 3); err == nil || partial != nil {
		t.Fatal("invalid event returned as a successful or partial page")
	}
}
