//go:build windows

package app

import (
	"encoding/json"
	"testing"

	"example.com/cutpilot/internal/jobs"
)

func TestCreateJobDuplicateAndConflict(t *testing.T) {
	s := NewService()
	request := CreateJobRequest{ProjectID: "fixture-project", SourceRevision: "0", Identity: "export:one", ID: "job-one", Kind: "export", Parameters: map[string]string{"preset": "draft"}}
	first := s.CreateJob(request)
	if !first.OK || first.Data == nil || first.Error != nil {
		t.Fatalf("create = %#v", first)
	}
	duplicate := s.CreateJob(request)
	if !duplicate.OK || duplicate.Data == nil || duplicate.Data.ID != "job-one" {
		t.Fatalf("duplicate = %#v", duplicate)
	}
	conflict := s.CreateJob(CreateJobRequest{ProjectID: "fixture-project", SourceRevision: "0", Identity: "export:one", ID: "job-one", Kind: "export", Parameters: map[string]string{"preset": "final"}})
	if conflict.OK || conflict.Error == nil || conflict.Error.Code != "conflict" {
		t.Fatalf("conflict = %#v", conflict)
	}
}

func TestCreateJobRejectsKindRevisionAndProject(t *testing.T) {
	s := NewService()
	cases := []struct {
		name    string
		request CreateJobRequest
		code    string
	}{
		{"kind", CreateJobRequest{ProjectID: "fixture-project", SourceRevision: "0", Identity: "x", Kind: "render"}, "invalid_job_kind"},
		{"revision", CreateJobRequest{ProjectID: "fixture-project", SourceRevision: "1", Identity: "x", Kind: "export"}, "stale_revision"},
		{"project", CreateJobRequest{ProjectID: "other", SourceRevision: "0", Identity: "x", Kind: "export"}, "project_mismatch"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			response := s.CreateJob(tc.request)
			if response.OK || response.Error == nil || response.Error.Code != tc.code {
				t.Fatalf("response = %#v, want %s", response, tc.code)
			}
		})
	}
}

func TestGetCancelRetryTransitionsAndIsolation(t *testing.T) {
	s := NewService()
	created := s.CreateJob(CreateJobRequest{ProjectID: "fixture-project", SourceRevision: "0", Identity: "preview:one", Kind: "preview"})
	if !created.OK {
		t.Fatalf("create = %#v", created)
	}
	got := s.GetJob(GetJobRequest{ProjectID: "fixture-project", ID: created.Data.ID})
	if !got.OK || got.Data.Status != "pending" {
		t.Fatalf("get = %#v", got)
	}
	cancelled := s.CancelJob(JobRequest{ProjectID: "fixture-project", ID: created.Data.ID})
	if !cancelled.OK || cancelled.Data.Status != "cancelled" {
		t.Fatalf("cancel = %#v", cancelled)
	}
	retried := s.RetryJob(JobRequest{ProjectID: "fixture-project", ID: created.Data.ID})
	if !retried.OK || retried.Data.Status != "pending" || retried.Data.RetryCount != 1 {
		t.Fatalf("retry = %#v", retried)
	}
	wrongProject := s.GetJob(GetJobRequest{ProjectID: "other", ID: created.Data.ID})
	if wrongProject.OK || wrongProject.Error == nil || wrongProject.Error.Code != "project_mismatch" {
		t.Fatalf("wrong project = %#v", wrongProject)
	}
}

func TestArtifactCurrentAndDecimalStringJSON(t *testing.T) {
	s := NewService()
	created := s.CreateJob(CreateJobRequest{ProjectID: "fixture-project", SourceRevision: "0", Identity: "export:artifact", Kind: "export"})
	if !created.OK {
		t.Fatalf("create = %#v", created)
	}
	if _, err := s.jobs.Start(created.Data.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.jobs.Complete(created.Data.ID, jobsArtifact("artifact-ref", 0)); err != nil {
		t.Fatal(err)
	}
	current := s.ArtifactCurrent(ArtifactCurrentRequest{ProjectID: "fixture-project", ID: created.Data.ID, SourceRevision: "0"})
	stale := s.ArtifactCurrent(ArtifactCurrentRequest{ProjectID: "fixture-project", ID: created.Data.ID, SourceRevision: "1"})
	if !current.OK || current.Data == nil || !current.Data.Current || !stale.OK || stale.Data == nil || stale.Data.Current {
		t.Fatalf("current=%#v stale=%#v", current, stale)
	}
	encoded, err := json.Marshal(created)
	if err != nil {
		t.Fatal(err)
	}
	if string(encoded) == "" || string(encoded) == "{}" {
		t.Fatalf("empty JSON: %s", encoded)
	}
	var decoded map[string]any
	if err := json.Unmarshal(encoded, &decoded); err != nil {
		t.Fatal(err)
	}
	data := decoded["data"].(map[string]any)
	if _, ok := data["source_revision"].(string); !ok {
		t.Fatalf("source_revision JSON type = %T", data["source_revision"])
	}
}

func TestJobEnvelopeInvariantAndParameterLimits(t *testing.T) {
	s := NewService()
	bad := s.CreateJob(CreateJobRequest{ProjectID: "fixture-project", SourceRevision: "0", Identity: "bad", Kind: "export", Parameters: map[string]string{"metadata": "no"}})
	if bad.OK || bad.Data != nil || bad.Error == nil || bad.Warnings != nil {
		t.Fatalf("failure envelope = %#v", bad)
	}
	good := s.CreateJob(CreateJobRequest{ProjectID: "fixture-project", SourceRevision: "0", Identity: "good", Kind: "analysis"})
	if !good.OK || good.Data == nil || good.Error != nil {
		t.Fatalf("success envelope = %#v", good)
	}
}

func jobsArtifact(ref string, revision uint64) jobs.Artifact {
	return jobs.Artifact{Ref: ref, SourceRevision: revision}
}
