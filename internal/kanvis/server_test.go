package kanvis

import (
	"bytes"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"
)

type emptyFS struct{}

func (emptyFS) Open(string) (fs.File, error) { return nil, os.ErrNotExist }

func TestInitializeProjectCreatesEmptyCompatibleProjectAndArtifact(t *testing.T) {
	dir := t.TempDir()
	if err := InitializeProject(dir, "中文工程"); err != nil {
		t.Fatal(err)
	}
	server, err := NewServer(emptyFS{}, dir)
	if err != nil {
		t.Fatal(err)
	}
	response := httptest.NewRecorder()
	server.artifactRoute(response, httptest.NewRequest(http.MethodGet, "/api/artifact", nil))
	if response.Code != http.StatusOK {
		t.Fatalf("artifact GET status = %d body=%s", response.Code, response.Body.String())
	}
	var envelope struct {
		Artifact ResolvedArtifact `json:"artifact"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &envelope); err != nil {
		t.Fatal(err)
	}
	if envelope.Artifact.Artifact["artifactId"] == nil || envelope.Artifact.Artifact["canvas"] == nil {
		t.Fatalf("missing artifact identity/canvas: %#v", envelope.Artifact.Artifact)
	}
	if got := server.project["metadata"].(map[string]any)["title"]; got != "中文工程" {
		t.Fatalf("project title = %#v", got)
	}
}

type ResolvedArtifact struct {
	Artifact map[string]any `json:"artifact"`
}

func TestUpdateArtifactLayerChecksRevisionAndPersistsAllowedEdits(t *testing.T) {
	dir := t.TempDir()
	if err := InitializeProject(dir, "工程"); err != nil {
		t.Fatal(err)
	}
	server, err := NewServer(emptyFS{}, dir)
	if err != nil {
		t.Fatal(err)
	}
	artifactPath := filepath.Join(dir, "visualhyper.artifact.json")
	data, err := os.ReadFile(artifactPath)
	if err != nil {
		t.Fatal(err)
	}
	var artifact map[string]any
	if err := json.Unmarshal(data, &artifact); err != nil {
		t.Fatal(err)
	}
	artifact["editableLayers"] = []any{map[string]any{
		"id": "text-1", "kind": "text", "startFrame": 0, "durationFrames": 60,
		"x": 0, "y": 0, "width": 300, "height": 100, "rotation": 0, "opacity": 1,
		"visible": true, "deleted": false, "locked": false, "text": "旧文案",
		"allowedEdits": []any{"text", "startFrame", "durationFrames"},
	}}
	data, err = json.Marshal(artifact)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(artifactPath, data, 0o600); err != nil {
		t.Fatal(err)
	}

	body := `{"baseRevision":0,"layerId":"text-1","patch":{"text":"新文案"}}`
	request := httptest.NewRequest(http.MethodPost, "/api/artifact/layer", strings.NewReader(body))
	response := httptest.NewRecorder()
	server.updateArtifactLayer(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("update status = %d body=%s", response.Code, response.Body.String())
	}
	persisted, err := os.ReadFile(artifactPath)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(persisted), "新文案") {
		t.Fatal("updated layer was not persisted")
	}

	stale := httptest.NewRecorder()
	server.updateArtifactLayer(stale, httptest.NewRequest(http.MethodPost, "/api/artifact/layer", strings.NewReader(body)))
	if stale.Code != http.StatusConflict {
		t.Fatalf("stale revision status = %d", stale.Code)
	}

	injection := httptest.NewRecorder()
	bad := `{"baseRevision":1,"layerId":"text-1","patch":{"projectDir":"C:/outside"}}`
	server.updateArtifactLayer(injection, httptest.NewRequest(http.MethodPost, "/api/artifact/layer", strings.NewReader(bad)))
	if injection.Code != http.StatusBadRequest {
		t.Fatalf("unknown property status = %d", injection.Code)
	}
}

func TestUploadAssetPersistsMetadataAndRejectsTraversal(t *testing.T) {
	dir := t.TempDir()
	if err := InitializeProject(dir, "上传测试"); err != nil {
		t.Fatal(err)
	}
	server, err := NewServer(emptyFS{}, dir)
	if err != nil {
		t.Fatal(err)
	}
	var pngData bytes.Buffer
	if err := png.Encode(&pngData, func() *image.RGBA {
		img := image.NewRGBA(image.Rect(0, 0, 1, 1))
		img.Set(0, 0, color.RGBA{R: 12, G: 34, B: 56, A: 255})
		return img
	}()); err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPost, "/api/assets/upload?name=photo.png&kind=image&mime=image/png", bytes.NewReader(pngData.Bytes()))
	response := httptest.NewRecorder()
	server.uploadAsset(response, request)
	if response.Code != http.StatusCreated {
		t.Fatalf("upload status=%d body=%s", response.Code, response.Body.String())
	}
	var result struct {
		Asset map[string]any `json:"asset"`
		Size  int64          `json:"sizeBytes"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if result.Size == 0 {
		t.Fatal("uploaded asset size not returned")
	}
	if len(server.project["assets"].([]any)) != 1 {
		t.Fatalf("project assets after upload = %#v", server.project["assets"])
	}
	fileRequest := httptest.NewRequest(http.MethodGet, "/api/assets/file?id="+result.Asset["id"].(string), nil)
	fileResponse := httptest.NewRecorder()
	server.assetFileByID(fileResponse, fileRequest)
	if fileResponse.Code != http.StatusOK || !bytes.Equal(fileResponse.Body.Bytes(), pngData.Bytes()) {
		t.Fatalf("asset read status=%d body=%q", fileResponse.Code, fileResponse.Body.String())
	}
	bad := httptest.NewRecorder()
	server.uploadAsset(bad, httptest.NewRequest(http.MethodPost, "/api/assets/upload?name=..%2fsecret.png&kind=image&mime=image/png", strings.NewReader("x")))
	if bad.Code != http.StatusBadRequest {
		t.Fatalf("traversal upload status=%d", bad.Code)
	}
	if _, err := os.Stat(filepath.Join(dir, "secret.png")); !os.IsNotExist(err) {
		t.Fatal("traversal created a file outside assets")
	}
	invalid := httptest.NewRecorder()
	server.uploadAsset(invalid, httptest.NewRequest(http.MethodPost, "/api/assets/upload?name=broken.png&kind=image&mime=image/png", strings.NewReader("not-an-image")))
	if invalid.Code != http.StatusBadRequest {
		t.Fatalf("invalid image status=%d body=%s", invalid.Code, invalid.Body.String())
	}
}

func TestProjectRouteReturnsLatestFullDocumentWhenRevisionIsUnchanged(t *testing.T) {
	dir := t.TempDir()
	if err := InitializeProject(dir, "project read projection"); err != nil {
		t.Fatal(err)
	}
	server, err := NewServer(emptyFS{}, dir)
	if err != nil {
		t.Fatal(err)
	}
	originalRevision := server.project["revision"]
	projectPath := filepath.Join(dir, "visualhyper.project.json")
	data, err := os.ReadFile(projectPath)
	if err != nil {
		t.Fatal(err)
	}
	var persisted map[string]any
	if err := json.Unmarshal(data, &persisted); err != nil {
		t.Fatal(err)
	}
	persisted["metadata"].(map[string]any)["title"] = "changed without revision"
	persisted["futureExtension"] = map[string]any{"preserve": true}
	data, err = json.Marshal(persisted)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(projectPath, data, 0o600); err != nil {
		t.Fatal(err)
	}
	server.project["revision"] = originalRevision

	response := httptest.NewRecorder()
	server.projectRoute(response, httptest.NewRequest(http.MethodGet, "/api/project", nil))
	if response.Code != http.StatusOK {
		t.Fatalf("project GET status=%d body=%s", response.Code, response.Body.String())
	}
	var got map[string]any
	if err := json.Unmarshal(response.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got["metadata"].(map[string]any)["title"] != "changed without revision" {
		t.Fatalf("project title = %#v", got["metadata"])
	}
	if got["futureExtension"].(map[string]any)["preserve"] != true {
		t.Fatalf("unknown extension was dropped: %#v", got["futureExtension"])
	}
}

func TestProjectHTTPImportImageAddsTimelineLayerAndPersistsOnReopen(t *testing.T) {
	dir := t.TempDir()
	if err := InitializeProject(dir, "验收工程"); err != nil {
		t.Fatal(err)
	}
	server, err := NewServer(fstest.MapFS{"index.html": &fstest.MapFile{Data: []byte("<!doctype html>")}}, dir)
	if err != nil {
		t.Fatal(err)
	}
	base, err := server.Start()
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	client := &http.Client{Timeout: 3 * time.Second}
	response, err := client.Get(base + "api/project")
	if err != nil {
		t.Fatal(err)
	}
	var project map[string]any
	if err := json.NewDecoder(response.Body).Decode(&project); err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != http.StatusOK || project["projectId"] == nil {
		t.Fatalf("project GET status=%d body=%#v", response.StatusCode, project)
	}
	var imageData bytes.Buffer
	if err := png.Encode(&imageData, func() *image.RGBA {
		img := image.NewRGBA(image.Rect(0, 0, 1, 1))
		img.Set(0, 0, color.RGBA{R: 1, G: 2, B: 3, A: 255})
		return img
	}()); err != nil {
		t.Fatal(err)
	}
	upload, err := http.NewRequest(http.MethodPost, base+"api/assets/upload?name=验收图片.png&kind=image&mime=image/png", bytes.NewReader(imageData.Bytes()))
	if err != nil {
		t.Fatal(err)
	}
	uploadResponse, err := client.Do(upload)
	if err != nil {
		t.Fatal(err)
	}
	var assetResult struct {
		Asset map[string]any `json:"asset"`
		Size  int64          `json:"sizeBytes"`
	}
	if err := json.NewDecoder(uploadResponse.Body).Decode(&assetResult); err != nil {
		t.Fatal(err)
	}
	uploadResponse.Body.Close()
	if uploadResponse.StatusCode != http.StatusCreated || assetResult.Size != int64(imageData.Len()) {
		t.Fatalf("upload status=%d result=%#v", uploadResponse.StatusCode, assetResult)
	}
	assetID := assetResult.Asset["id"].(string)
	layer := map[string]any{"id": "layer-acceptance-image", "assetId": assetID, "name": "验收图片.png", "kind": "image", "startFrame": 0, "durationFrames": 150, "x": 0, "y": 0, "width": 1920, "height": 1080, "rotation": 0, "opacity": 1, "visible": true, "locked": false}
	layerBytes, _ := json.Marshal(map[string]any{"baseRevision": float64(0), "layer": layer})
	layerResponse, err := client.Post(base+"api/artifact/layers", "application/json", bytes.NewReader(layerBytes))
	if err != nil {
		t.Fatal(err)
	}
	var layerResult map[string]any
	_ = json.NewDecoder(layerResponse.Body).Decode(&layerResult)
	layerResponse.Body.Close()
	if layerResponse.StatusCode != http.StatusOK {
		t.Fatalf("add layer status=%d response=%#v", layerResponse.StatusCode, layerResult)
	}
	assetResponse, err := client.Get(base + "api/assets/file?id=" + assetID)
	if err != nil {
		t.Fatal(err)
	}
	readBytes, _ := io.ReadAll(assetResponse.Body)
	assetResponse.Body.Close()
	if assetResponse.StatusCode != http.StatusOK || !bytes.Equal(readBytes, imageData.Bytes()) {
		t.Fatalf("asset read status=%d bytes=%d", assetResponse.StatusCode, len(readBytes))
	}
	reopened, err := NewServer(fstest.MapFS{"index.html": &fstest.MapFile{Data: []byte("<!doctype html>")}}, dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(reopened.project["assets"].([]any)) != 1 {
		t.Fatalf("persisted assets=%#v", reopened.project["assets"])
	}
	artifactResponse := httptest.NewRecorder()
	reopened.artifactRoute(artifactResponse, httptest.NewRequest(http.MethodGet, "/api/artifact", nil))
	if artifactResponse.Code != http.StatusOK || !strings.Contains(artifactResponse.Body.String(), "layer-acceptance-image") {
		t.Fatalf("reopened artifact status=%d body=%s", artifactResponse.Code, artifactResponse.Body.String())
	}
}

func TestArtifactSplitDeleteAndUndoKeepTimelineState(t *testing.T) {
	dir := t.TempDir()
	if err := InitializeProject(dir, "时间线测试"); err != nil {
		t.Fatal(err)
	}
	server, err := NewServer(emptyFS{}, dir)
	if err != nil {
		t.Fatal(err)
	}
	artifactPath := filepath.Join(dir, "visualhyper.artifact.json")
	data, err := os.ReadFile(artifactPath)
	if err != nil {
		t.Fatal(err)
	}
	var artifact map[string]any
	if err = json.Unmarshal(data, &artifact); err != nil {
		t.Fatal(err)
	}
	artifact["editableLayers"] = []any{map[string]any{"id": "clip-1", "kind": "text", "startFrame": 0, "durationFrames": 90, "x": 0, "y": 0, "width": 300, "height": 100, "rotation": 0, "opacity": 1, "visible": true, "deleted": false, "locked": false, "text": "测试", "allowedEdits": []any{"startFrame", "durationFrames", "text"}}}
	data, _ = json.Marshal(artifact)
	if err = os.WriteFile(artifactPath, data, 0o600); err != nil {
		t.Fatal(err)
	}
	body := `{"baseRevision":0,"layerId":"clip-1","splitFrame":30}`
	response := httptest.NewRecorder()
	server.splitArtifactLayer(response, httptest.NewRequest(http.MethodPost, "/api/artifact/layer/split", strings.NewReader(body)))
	if response.Code != http.StatusOK {
		t.Fatalf("split status=%d body=%s", response.Code, response.Body.String())
	}
	persisted, _ := os.ReadFile(artifactPath)
	_ = json.Unmarshal(persisted, &artifact)
	layers := artifact["editableLayers"].([]any)
	if len(layers) != 2 {
		t.Fatalf("split layers=%d", len(layers))
	}
	deleteBody := fmt.Sprintf(`{"baseRevision":1,"layerId":%q}`, layers[1].(map[string]any)["id"])
	deleted := httptest.NewRecorder()
	server.deleteArtifactLayer(deleted, httptest.NewRequest(http.MethodPost, "/api/artifact/layer/delete", strings.NewReader(deleteBody)))
	if deleted.Code != http.StatusOK {
		t.Fatalf("delete status=%d body=%s", deleted.Code, deleted.Body.String())
	}
	undo := httptest.NewRecorder()
	server.artifactHistory(undo, httptest.NewRequest(http.MethodPost, "/api/artifact/undo", strings.NewReader(`{}`)))
	if undo.Code != http.StatusOK {
		t.Fatalf("undo status=%d body=%s", undo.Code, undo.Body.String())
	}
	persisted, _ = os.ReadFile(artifactPath)
	_ = json.Unmarshal(persisted, &artifact)
	layers = artifact["editableLayers"].([]any)
	if layers[1].(map[string]any)["deleted"] == true {
		t.Fatal("undo did not restore deleted layer")
	}
}

func TestNewServerRejectsArbitraryDirectory(t *testing.T) {
	dir := t.TempDir()
	if _, err := NewServer(emptyFS{}, dir); err == nil {
		t.Fatal("expected marker validation")
	}
}

func TestNewServerRequiresReadableProjectDocument(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "visualhyper.artifact.json"), []byte(`{"artifactId":"fixture"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := NewServer(emptyFS{}, dir); err == nil {
		t.Fatal("artifact-only project must not be presented as an empty editable project")
	}
}

func TestServerServesEmbeddedWorktreeAssetsAndSpaRoutes(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "visualhyper.project.json"), []byte(`{"projectId":"p1","revision":0,"scenes":[],"metadata":{"title":"Project"}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	assets := fstest.MapFS{
		"index.html":    &fstest.MapFile{Data: []byte("<html>CutPilot</html>")},
		"assets/app.js": &fstest.MapFile{Data: []byte("console.log('loaded')")},
	}
	server, err := NewServer(assets, dir)
	if err != nil {
		t.Fatal(err)
	}
	baseURL, err := server.Start()
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()

	for _, test := range []struct {
		path string
		want string
	}{
		{path: "/", want: "<html>CutPilot</html>"},
		{path: "/assets/app.js", want: "console.log('loaded')"},
		{path: "/editor/project", want: "<html>CutPilot</html>"},
	} {
		response, err := http.Get(baseURL + test.path)
		if err != nil {
			t.Fatal(err)
		}
		data, readErr := io.ReadAll(response.Body)
		_ = response.Body.Close()
		if readErr != nil {
			t.Fatal(readErr)
		}
		if response.StatusCode != http.StatusOK || string(data) != test.want {
			t.Errorf("GET %s = (%d, %q), want (200, %q)", test.path, response.StatusCode, data, test.want)
		}
	}
}

func TestNewServerAcceptsExistingProjectDocument(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "visualhyper.project.json"), []byte(`{"projectId":"p1","revision":0,"scenes":[],"metadata":{"title":"Project"}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	server, err := NewServer(emptyFS{}, dir)
	if err != nil {
		t.Fatal(err)
	}
	if server.projectDir != dir {
		t.Fatalf("project dir = %q", server.projectDir)
	}
}
