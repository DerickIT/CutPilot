package domain

import (
	"errors"
	"fmt"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

const (
	B1SchemaVersion            = 1
	B1MaxManuscriptBytes       = 1 << 20
	B1MaxSourcePathUTF16       = 32767
	B1MaxRevision        int64 = 1<<63 - 1
)

var (
	ErrB1InvalidProject        = errors.New("invalid_project")
	ErrB1InvalidManuscript     = errors.New("invalid_manuscript")
	ErrB1InvalidVideoReference = errors.New("invalid_video_reference")
)

type B1Manuscript struct {
	Text string `json:"text"`
}

type B1SourceVideo struct {
	SourcePath         string `json:"source_path"`
	DisplayName        string `json:"display_name"`
	FileSizeBytes      string `json:"file_size_bytes"`
	ModifiedTimeUnixNS string `json:"modified_time_unix_ns"`
}

type B1Project struct {
	SchemaVersion int            `json:"schema_version"`
	ProjectID     string         `json:"project_id"`
	Revision      string         `json:"revision"`
	Manuscript    B1Manuscript   `json:"manuscript"`
	SourceVideo   *B1SourceVideo `json:"source_video"`
}

var b1ProjectIDPattern = regexp.MustCompile(`^[0-9a-f]{32}$`)
var b1DecimalPattern = regexp.MustCompile(`^(0|[1-9][0-9]*)$`)

func (p B1Project) Validate() error {
	if p.SchemaVersion != B1SchemaVersion || !b1ProjectIDPattern.MatchString(p.ProjectID) || !validUUIDv4Hex(p.ProjectID) || !validB1Decimal(p.Revision, B1MaxRevision) {
		return fmt.Errorf("%w: schema, project id, or revision", ErrB1InvalidProject)
	}
	if !utf8.ValidString(p.Manuscript.Text) || len([]byte(p.Manuscript.Text)) > B1MaxManuscriptBytes {
		return fmt.Errorf("%w: invalid UTF-8 or exceeds 1 MiB", ErrB1InvalidManuscript)
	}
	if p.SourceVideo != nil {
		if err := p.SourceVideo.Validate(); err != nil {
			return err
		}
	}
	return nil
}

func (v B1SourceVideo) Validate() error {
	if !filepath.IsAbs(v.SourcePath) || len(utf16.Encode([]rune(v.SourcePath))) > B1MaxSourcePathUTF16 || strings.IndexByte(v.SourcePath, 0) >= 0 {
		return fmt.Errorf("%w: invalid absolute path", ErrB1InvalidVideoReference)
	}
	ext := filepath.Ext(v.SourcePath)
	if !strings.EqualFold(ext, ".mp4") && !strings.EqualFold(ext, ".mov") && !strings.EqualFold(ext, ".webm") {
		return fmt.Errorf("%w: unsupported extension", ErrB1InvalidVideoReference)
	}
	if v.DisplayName == "" || v.DisplayName != filepath.Base(v.SourcePath) || !validB1Decimal(v.FileSizeBytes, B1MaxRevision) || !validB1Decimal(v.ModifiedTimeUnixNS, B1MaxRevision) {
		return fmt.Errorf("%w: invalid file metadata", ErrB1InvalidVideoReference)
	}
	return nil
}

func validB1Decimal(value string, max int64) bool {
	if !b1DecimalPattern.MatchString(value) {
		return false
	}
	n, err := strconv.ParseInt(value, 10, 64)
	return err == nil && n >= 0 && n <= max
}

func validUUIDv4Hex(id string) bool {
	// UUID bytes 6 and 8 encode version 4 and the RFC 4122 variant.
	return id[12] == '4' && strings.ContainsRune("89ab", rune(id[16]))
}
