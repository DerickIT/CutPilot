package store

import (
	"context"

	"cutpilot/internal/workflow"
)

// InterruptAnalysis is only for a proven dead owner. Do not infer that an
// interrupted request was unbilled, and never schedule a replacement here.
func InterruptAnalysis(ctx context.Context, path, id, owner string) error {
	return stopAnalysis(ctx, path, id, owner, workflow.Interrupted)
}
