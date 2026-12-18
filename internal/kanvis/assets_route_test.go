package kanvis

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestAssetsRouteReadsCurrentDocumentAndPreservesAssetFields(t *testing.T) {
	dir := t.TempDir()
	if err := InitializeProject(dir, "assets read projection"); err != nil {
		t.Fatal(err)
	}
	server, err := NewServer(emptyFS{}, dir)
	if err != nil {
		t.Fatal(err)
	}
	baseURL, err := server.Start()
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	request := func() *http.Response {
		response, err := http.Get(baseURL + "api/assets")
		if err != nil {
			t.Fatal(err)
		}
		return response
	}
	first := request()
	var firstBody struct {
		Assets []json.RawMessage `json:"assets"`
	}
	if err := json.NewDecoder(first.Body).Decode(&firstBody); err != nil {
		first.Body.Close()
		t.Fatal(err)
	}
	first.Body.Close()
	if first.StatusCode != http.StatusOK || len(firstBody.Assets) != 0 {
		t.Fatalf("empty assets response = (%d, %#v)", first.StatusCode, firstBody.Assets)
	}

	projectPath := filepath.Join(dir, "visualhyper.project.json")
	projectJSON, err := os.ReadFile(projectPath)
	if err != nil {
		t.Fatal(err)
	}
	var project map[string]json.RawMessage
	if err := json.Unmarshal(projectJSON, &project); err != nil {
		t.Fatal(err)
	}
	project["assets"] = json.RawMessage(`[{"id":"asset-1","kind":"image","name":"frame.png","relativePath":"assets/frame.png","mimeType":"image/png","futureField":{"keep":true}}]`)
	projectJSON, err = json.Marshal(project)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(projectPath, projectJSON, 0o600); err != nil {
		t.Fatal(err)
	}
	updated := request()
	body, err := io.ReadAll(updated.Body)
	updated.Body.Close()
	if err != nil {
		t.Fatal(err)
	}
	if updated.StatusCode != http.StatusOK || !strings.Contains(string(body), `"futureField":{"keep":true}`) {
		t.Fatalf("updated assets response = (%d, %s)", updated.StatusCode, body)
	}
}

func TestAssetsRouteRejectsInvalidDocumentShape(t *testing.T) {
	for _, document := range []string{`{}`, `{"assets":null}`, `{"assets":{}}`} {
		t.Run(document, func(t *testing.T) {
			dir := t.TempDir()
			if err := os.WriteFile(filepath.Join(dir, "visualhyper.project.json"), []byte(document), 0o600); err != nil {
				t.Fatal(err)
			}
			server := &Server{projectDir: dir}
			response := httptest.NewRecorder()
			server.assetsRoute(response, httptest.NewRequest(http.MethodGet, "/api/assets", nil))
			if response.Code != http.StatusServiceUnavailable {
				t.Fatalf("invalid document status=%d body=%s", response.Code, response.Body.String())
			}
		})
	}
}
