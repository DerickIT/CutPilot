package worker

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"sync/atomic"
	"testing"
	"time"
)

func typedFixture(mode string) int {
	if mode == "typed-child" {
		time.Sleep(time.Minute)
		return 0
	}
	in := bufio.NewScanner(os.Stdin)
	out := json.NewEncoder(os.Stdout)
	var attempt string
	for in.Scan() {
		var req struct {
			Kind, ID, Method string
			Params           json.RawMessage
			OK               bool
		}
		if json.Unmarshal(in.Bytes(), &req) != nil {
			return 1
		}
		reply := func(result any) {
			_ = out.Encode(map[string]any{"v": 1, "kind": "response", "id": req.ID, "ok": true, "result": result})
		}
		event := func(name string, value any) {
			_ = out.Encode(map[string]any{"v": 1, "kind": "event", "event": name, "run_id": "run", "payload": value})
		}
		tool := func(id, method string, value any) {
			_ = out.Encode(map[string]any{"v": 1, "kind": "request", "method": method, "id": id, "params": value})
		}
		switch req.Method {
		case "worker.hello":
			if mode == "typed-tree" {
				child := exec.Command(os.Args[0], filepath.Join(filepath.Dir(os.Args[1]), "typed-child.fixture"))
				if child.Start() != nil {
					return 21
				}
				if os.WriteFile("child.pid", []byte(strconv.Itoa(child.Process.Pid)), 0600) != nil {
					return 22
				}
			}
			reply(map[string]any{"version": 1, "capabilities": []string{"guided_review_v1", "remotion_chapter_v1"}, "runtime_paths": map[string]string{"node": os.Args[0]}})
		case "agent.start":
			attempt = req.ID
			reply(map[string]bool{"accepted": true})
			tool("denied", "project.get", map[string]string{"run_id": "other"})
			tool("old", "plan.submit", map[string]any{"run_id": "run", "attempt_id": "old", "plan": map[string]string{"project_id": "project"}})
			tool("shell", "bash", map[string]string{"run_id": "run"})
			tool("valid", "project.get", map[string]string{"run_id": "run"})
		case "":
			if req.Kind != "response" || (req.ID != "valid" && req.OK) {
				return 31
			}
			if req.ID == "valid" && mode != "typed-abort" {
				event("agent.settled", map[string]any{"attempt_id": attempt, "ok": req.OK})
			}
		case "agent.abort":
			reply(map[string]bool{"acknowledged": true})
			event("agent.settled", map[string]any{"attempt_id": attempt, "ok": false, "code": "E_CANCELLED"})
		case "render.segment":
			var scene RenderRequest
			if json.Unmarshal(req.Params, &scene) != nil {
				return 4
			}
			event("render.progress", map[string]any{"scene_id": scene.SceneID, "rendered_frames": 9, "encoded_frames": 6, "total_frames": 9, "stitch_stage": "encoding"})
			if mode == "typed-forged" {
				scene.OutputPath += ".other"
			}
			reply(RenderResult{SceneID: scene.SceneID, OutputPath: scene.OutputPath, RenderedFrames: 9, TotalFrames: 9})
		case "worker.shutdown":
			reply(map[string]bool{"accepted": true})
			return 0
		default:
			return 5
		}
	}
	return 0
}

func planningFixture() PlanningRequest {
	return PlanningRequest{RunID: "run", ProjectID: "project", ModelProfileID: "primary", Profile: PlanningProfile{ModelID: "local-fixture", BaseURL: "https://fixture.invalid", APIKey: "fixture"}}
}

func TestTypedPlanningACLAndAbort(t *testing.T) {
	for _, mode := range []string{"typed-plan", "typed-abort"} {
		t.Run(mode, func(t *testing.T) {
			cfg := fixture(t, mode)
			ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
			defer cancel()
			events := make(chan Event, 4)
			started := make(chan struct{})
			var calls atomic.Int32
			cfg.OnEvent = func(e Event) { events <- e }
			cfg.ToolHandler = func(c context.Context, method string, raw json.RawMessage) (any, error) {
				if calls.Add(1) == 1 {
					close(started)
				}
				if mode == "typed-abort" {
					<-c.Done()
					return nil, c.Err()
				}
				return map[string]string{"id": "project"}, nil
			}
			s, err := Start(ctx, cfg)
			if err != nil {
				t.Fatal(err)
			}
			defer s.Close()
			if err := s.StartPlanning(ctx, "attempt", planningFixture()); err != nil {
				t.Fatal(err)
			}
			select {
			case <-started:
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			}
			if mode == "typed-abort" {
				if !errors.Is(s.StartPlanning(ctx, "duplicate", planningFixture()), ErrBusy) {
					t.Fatal("concurrent job accepted")
				}
				if !errors.Is(s.Abort(ctx, "wrong"), ErrRejected) {
					t.Fatal("wrong run accepted")
				}
				if err := s.Abort(ctx, "run"); err != nil {
					t.Fatal(err)
				}
			}
			select {
			case e := <-events:
				if e.Name != "agent.settled" || e.RunID != "run" || calls.Load() != 1 {
					t.Fatalf("unexpected settlement or ACL violation: calls=%d", calls.Load())
				}
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			}
		})
	}
}

func TestTypedRenderAndArtifactIdentity(t *testing.T) {
	for _, mode := range []string{"typed-render", "typed-forged"} {
		t.Run(mode, func(t *testing.T) {
			cfg := fixture(t, mode)
			ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
			defer cancel()
			events := make(chan Event, 2)
			cfg.OnEvent = func(e Event) { events <- e }
			s, err := Start(ctx, cfg)
			if err != nil {
				t.Fatal(err)
			}
			defer s.Close()
			p := RenderRequest{RunID: "run", SceneID: "scene_a", TemplateID: "chapter-title@1", Props: map[string]string{"title": "章节"}, Width: 1920, Height: 1080, FPS: 30, DurationFrames: 9, OutputPath: filepath.Join(cfg.WorkDir, "overlay.mov"), Runtime: RenderRuntime{BrowserExecutable: cfg.NodePath, FontPath: cfg.EntryPath, OutputRoot: cfg.WorkDir}}
			result, err := s.Render(ctx, p)
			if mode == "typed-forged" {
				if !errors.Is(err, ErrProtocol) {
					t.Fatal("forged artifact accepted")
				}
				return
			}
			if err != nil || result.SceneID != p.SceneID || result.TotalFrames != 9 {
				t.Fatal("invalid render result", err)
			}
			select {
			case e := <-events:
				if e.Name != "render.progress" {
					t.Fatal("wrong event")
				}
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			}
		})
	}
}
