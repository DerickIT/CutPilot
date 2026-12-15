package audio

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"testing"
)

func frameFixture() ([]byte, []byte) {
	a := []byte(`{"streams":[{"index":1,"codec_type":"audio","codec_name":"pcm_s16le","time_base":"1/16000","sample_rate":"16000","channels":1}],"frames":[{"media_type":"audio","stream_index":1,"pts":0,"best_effort_timestamp":0,"nb_samples":16000}]}`)
	v := map[string]any{"streams": []any{map[string]any{"index": 0, "codec_type": "video", "codec_name": "h264", "time_base": "1/30", "avg_frame_rate": "30/1", "has_b_frames": 0}}}
	frames := []any{}
	for i := range 30 {
		frames = append(frames, map[string]any{"media_type": "video", "stream_index": 0, "pts": i, "best_effort_timestamp": i})
	}
	v["frames"] = frames
	video, _ := json.Marshal(v)
	return a, video
}

func TestFrames(t *testing.T) {
	a, v := frameFixture()
	got, err := ValidateFrames(a, v, 1000000)
	if err != nil || got != (FrameReport{1, 0, 16000, 30}) {
		t.Fatal(got, err)
	}
	tests := map[string][]byte{
		"offset":           []byte(strings.Replace(string(a), `"pts":0`, `"pts":1`, 1)),
		"best":             []byte(strings.Replace(string(a), `"best_effort_timestamp":0`, `"best_effort_timestamp":1`, 1)),
		"missing pts":      []byte(strings.Replace(string(a), `"pts":0,`, ``, 1)),
		"zero count":       []byte(strings.Replace(string(a), `"nb_samples":16000`, `"nb_samples":0`, 1)),
		"too many":         []byte(strings.Replace(string(a), `"nb_samples":16000`, `"nb_samples":9600001`, 1)),
		"string pts":       []byte(strings.Replace(string(a), `"pts":0`, `"pts":"0"`, 1)),
		"aac":              []byte(strings.Replace(string(a), `pcm_s16le`, `aac`, 1)),
		"stereo":           []byte(strings.Replace(string(a), `"channels":1`, `"channels":2`, 1)),
		"null":             []byte(strings.Replace(string(a), `"channels":1`, `"channels":null`, 1)),
		"duplicate":        []byte(strings.Replace(string(a), `"channels":1`, `"channels":1,"channels":1`, 1)),
		"unknown":          []byte(strings.Replace(string(a), `"channels":1`, `"channels":1,"other":0`, 1)),
		"trailing":         append(append([]byte{}, a...), []byte(` {}`)...),
		"rate":             []byte(strings.Replace(string(a), `1/16000`, `0/16000`, 1)),
		"negative":         []byte(strings.ReplaceAll(string(a), `timestamp":0`, `timestamp":-1`)),
		"empty frames":     []byte(`{"streams":[],"frames":[]}`),
		"case alias":       []byte(strings.Replace(string(a), `"streams":`, `"Streams":`, 1)),
		"audio side data":  []byte(strings.Replace(string(a), `"nb_samples":16000`, `"nb_samples":16000,"side_data_list":[{"side_data_type":"Skip Samples"}]`, 1)),
		"hidden side data": []byte(strings.Replace(string(a), `"nb_samples":16000`, `"nb_samples":16000,"side_data_list":[{}]`, 1)),
	}
	for name, bad := range tests {
		t.Run(name, func(t *testing.T) {
			r, err := ValidateFrames(bad, v, 1000000)
			if !errors.Is(err, ErrTimebase) || r != (FrameReport{}) {
				t.Fatal("accepted", err)
			}
		})
	}
	var doc map[string]any
	json.Unmarshal(a, &doc)
	for _, delta := range []float64{-1, 1} {
		doc["frames"] = []any{map[string]any{"media_type": "audio", "stream_index": 1, "pts": 0, "best_effort_timestamp": 0, "nb_samples": 8000}, map[string]any{"media_type": "audio", "stream_index": 1, "pts": 8000 + delta, "best_effort_timestamp": 8000 + delta, "nb_samples": 8000}}
		bad, _ := json.Marshal(doc)
		if _, err := ValidateFrames(bad, v, 1000000); err == nil {
			t.Fatal("gap/overlap accepted")
		}
	}
	badv := []byte(strings.Replace(string(v), `"pts":1,`, `"pts":2,`, 1))
	if _, err := ValidateFrames(a, badv, 1000000); err == nil {
		t.Fatal("video jump accepted")
	}
	for _, d := range []int64{0, -1, 999999, 600000001} {
		if _, err := ValidateFrames(a, v, d); err == nil {
			t.Fatal("duration accepted")
		}
	}
}

func riff(chunks ...[]byte) []byte {
	b := []byte("RIFF\x00\x00\x00\x00WAVE")
	for _, c := range chunks {
		b = append(b, c...)
	}
	binary.LittleEndian.PutUint32(b[4:8], uint32(len(b)-8))
	return b
}
func chunk(name string, data []byte) []byte {
	b := append([]byte(name), make([]byte, 4)...)
	binary.LittleEndian.PutUint32(b[4:8], uint32(len(data)))
	b = append(b, data...)
	if len(data)%2 != 0 {
		b = append(b, 0)
	}
	return b
}
func wavFixture() []byte {
	fmt := make([]byte, 16)
	binary.LittleEndian.PutUint16(fmt, 1)
	binary.LittleEndian.PutUint16(fmt[2:], 1)
	binary.LittleEndian.PutUint32(fmt[4:], 16000)
	binary.LittleEndian.PutUint32(fmt[8:], 32000)
	binary.LittleEndian.PutUint16(fmt[12:], 2)
	binary.LittleEndian.PutUint16(fmt[14:], 16)
	return riff(chunk("fmt ", fmt), chunk("data", []byte{1, 0, 0, 0, 255, 127}))
}
func TestWAV(t *testing.T) {
	good := wavFixture()
	w, err := InspectWAV(good)
	if err != nil || w.SampleCount != 3 || !reflect.DeepEqual(w.PCM, []byte{1, 0, 0, 0, 255, 127}) {
		t.Fatal(w, err)
	}
	list := chunk("LIST", append([]byte("INFO"), chunk("ISFT", []byte("fixture\x00"))...))
	if _, err := InspectWAV(riff(good[12:36], list, good[36:])); err != nil {
		t.Fatal(err)
	}
	tests := [][]byte{nil, good[:10], append(append([]byte{}, good...), 0), riff(good[12:36]), riff(good[36:], good[12:36]), riff(good[12:36], good[12:]), riff(good[12:], good[36:]), riff(good[12:], chunk("JUNK", []byte{0})), riff(good[12:], chunk("LIST", []byte("bad"))), riff(good[12:36], chunk("data", []byte{1}))}
	bad := append([]byte{}, good...)
	bad[20] = 3
	tests = append(tests, bad)
	bad = append([]byte{}, good...)
	binary.LittleEndian.PutUint32(bad[40:44], 0xffffffff)
	tests = append(tests, bad)
	for i, b := range tests {
		if r, err := InspectWAV(b); !errors.Is(err, ErrWAV) || r.PCM != nil {
			t.Fatalf("bad wav %d: %v", i, err)
		}
	}
}

func TestProjectedVideoSideData(t *testing.T) {
	a, v := frameFixture()
	for _, tc := range []struct {
		side  string
		valid bool
	}{
		{`[{"side_data_type":"H.26[45] User Data Unregistered SEI message"}]`, true},
		{`[{"side_data_type":"Skip Samples"}]`, false},
		{`[{}]`, false}, {`[null]`, false}, {`null`, false},
	} {
		modified := []byte(strings.Replace(string(v), `"pts":0,`, `"pts":0,"side_data_list":`+tc.side+`,`, 1))
		_, err := ValidateFrames(a, modified, 1000000)
		if (err == nil) != tc.valid {
			t.Fatalf("side data %s: %v", tc.side, err)
		}
	}
}

func FuzzFrames(f *testing.F) {
	a, v := frameFixture()
	f.Add(a, v)
	f.Add([]byte(`null`), v)
	f.Fuzz(func(t *testing.T, a, v []byte) {
		r, err := ValidateFrames(a, v, 1000000)
		if err != nil && r != (FrameReport{}) {
			t.Fatal("partial evidence on failure")
		}
		if err == nil && (r.SampleCount <= 0 || r.SampleCount > 16000 || r.VideoFrames < 1 || r.VideoFrames > 30) {
			t.Fatal("invalid admitted evidence")
		}
	})
}

func FuzzWAV(f *testing.F) {
	f.Add(wavFixture())
	f.Add([]byte("RIFF"))
	f.Fuzz(func(t *testing.T, b []byte) {
		w, err := InspectWAV(b)
		if err == nil && (w.SampleCount <= 0 || w.SampleCount > MaxSamples || int64(len(w.PCM)) != 2*w.SampleCount) {
			t.Fatal("invalid admitted wave")
		}
	})
}
