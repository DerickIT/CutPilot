package domain

import (
	"strings"
	"testing"
)

func validB1Project() B1Project {
	return B1Project{SchemaVersion: 1, ProjectID: "0123456789ab4def89abcdef01234567", Revision: "1", Manuscript: B1Manuscript{Text: "稿🙂\r\n尾\n"}}
}
func TestB1ProjectValidationAndExactText(t *testing.T) {
	p := validB1Project()
	if err := p.Validate(); err != nil {
		t.Fatal(err)
	}
	p.Manuscript.Text = strings.Repeat("x", B1MaxManuscriptBytes)
	if err := p.Validate(); err != nil {
		t.Fatalf("1 MiB rejected: %v", err)
	}
	p.Manuscript.Text += "x"
	if err := p.Validate(); err == nil {
		t.Fatal("over-limit manuscript accepted")
	}
	p = validB1Project()
	p.Revision = "01"
	if err := p.Validate(); err == nil {
		t.Fatal("non-canonical revision accepted")
	}
	p = validB1Project()
	p.ProjectID = "0123456789abcdef0123456789abcdef"
	if err := p.Validate(); err == nil {
		t.Fatal("non-v4 id accepted")
	}
}
func TestB1SourceValidation(t *testing.T) {
	v := B1SourceVideo{SourcePath: "C:\\Media\\talk.MP4", DisplayName: "talk.MP4", FileSizeBytes: "0", ModifiedTimeUnixNS: "0"}
	if err := v.Validate(); err != nil {
		t.Fatal(err)
	}
	v.SourcePath = "C:\\Media\\talk.avi"
	if err := v.Validate(); err == nil {
		t.Fatal("unsupported extension accepted")
	}
}
