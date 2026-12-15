package alignment

import (
	"encoding/json"
	"math/big"
	"strconv"
	"strings"
)

// decimal parses bounded JSON number tokens exactly, without binary floats.
func decimal(raw json.RawMessage) (*big.Rat, error) {
	s := string(raw)
	if len(s) == 0 || len(s) > 64 || !json.Valid(raw) || s == "null" {
		return nil, ErrInvalidResponse
	}
	if i := strings.IndexAny(s, "eE"); i >= 0 {
		exp, err := strconv.ParseInt(s[i+1:], 10, 32)
		if err != nil || exp < -18 || exp > 18 {
			return nil, ErrInvalidResponse
		}
	}
	// json.Valid also accepts strings, booleans and containers; Rat rejects them.
	r, ok := new(big.Rat).SetString(s)
	if !ok {
		return nil, ErrInvalidResponse
	}
	return r, nil
}

// microseconds uses nearest integer, ties-to-even. Callers reject negatives
// before rounding, so a negative submicrosecond value cannot become zero.
func microseconds(seconds *big.Rat) (int64, error) {
	if seconds.Sign() < 0 {
		return 0, ErrInvalidResponse
	}
	scaled := new(big.Rat).Mul(seconds, big.NewRat(1000000, 1))
	q, rem := new(big.Int), new(big.Int)
	q.QuoRem(scaled.Num(), scaled.Denom(), rem)
	twice := new(big.Int).Lsh(rem, 1)
	cmp := twice.Cmp(scaled.Denom())
	if cmp > 0 || cmp == 0 && q.Bit(0) == 1 {
		q.Add(q, big.NewInt(1))
	}
	if !q.IsInt64() {
		return 0, ErrInvalidResponse
	}
	return q.Int64(), nil
}

type interval struct{ start, end int64 }
type timeline struct {
	duration   *big.Rat
	previous   *big.Rat
	previousUS int64
	sourceUS   int64
}

// exact validates the raw interval. Words only require these checks because
// their times are never emitted as canonical microsecond segments.
func (t *timeline) exact(startRaw, endRaw json.RawMessage) (*big.Rat, *big.Rat, error) {
	start, err := decimal(startRaw)
	if err != nil {
		return nil, nil, err
	}
	end, err := decimal(endRaw)
	if err != nil {
		return nil, nil, err
	}
	if start.Sign() < 0 || start.Cmp(end) >= 0 || end.Cmp(t.duration) > 0 || t.previous != nil && start.Cmp(t.previous) < 0 {
		return nil, nil, ErrInvalidResponse
	}
	t.previous = end
	return start, end, nil
}

func (t *timeline) admit(startRaw, endRaw json.RawMessage) (interval, error) {
	start, end, err := t.exact(startRaw, endRaw)
	if err != nil {
		return interval{}, err
	}
	a, err := microseconds(start)
	if err != nil {
		return interval{}, err
	}
	b, err := microseconds(end)
	if err != nil {
		return interval{}, err
	}
	if a >= b || b > t.sourceUS || a < t.previousUS {
		return interval{}, ErrInvalidResponse
	}
	t.previous = end
	t.previousUS = b
	return interval{a, b}, nil
}
