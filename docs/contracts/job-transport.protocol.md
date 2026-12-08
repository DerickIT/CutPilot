# Job and preview transport proposal v1

This document proposes the transport contract between the Go application facade and a Wails/React client. It is transport evidence for the S1 job and preview slice; it is not a renderer API or persistence guarantee.

All responses use `{ok,data?,warnings?,error?}`. Success and failure data are mutually exclusive. Every revision and microsecond field is a decimal string. The boundary never exposes source paths, credentials, worker commands, stack traces, or raw infrastructure output.

## Job boundary

A job binds `project_id`, `source_revision`, `kind`, logical identity, and bounded parameters. Fixed lifecycle values are `pending`, `running`, `completed`, `failed`, and `cancelled`. The allowlist is explicit: `media_probe`, `analysis`, `render_preview`, `render_export`, and `tts`. Unknown kinds fail before registry creation.

The facade exposes create, get/list, cancel, retry, and artifact-current checks. The registry remains the source of truth. Repeated identical creation/cancel requests are idempotent. Retry clears artifact/failure, resets progress, increments `retry_count`, and returns to pending only for retryable failures or cancelled jobs. Project mismatch and stale revision fail without leaking another project's state. Late worker callbacks are rejected by the registry's attempt token. Events are hints; polling `GetJob` remains the recovery path. The current registry is in memory and has no restart recovery.

## Preview boundary

`InspectPreviewFrame` accepts `{project_id,revision,time_us}` with decimal strings. It validates project and current revision, signed time range, and bounded output dimensions. The future success response uses `encoding: "base64"`, `mime_type: "image/png"`, decimal `time_us` and `source_revision`, and bounded width/height. Until an approved renderer exists, the facade returns `preview_unavailable` with `ok:false`; it never returns an empty successful image. Stale revision returns `stale_revision`.

## Stable errors

`invalid_input`, `invalid_range`, `invalid_time`, `invalid_job_kind`, `project_mismatch`, `stale_revision`, `duplicate`, `conflict`, `not_found`, `invalid_transition`, `invalid_progress`, `cancelled`, `execution_failed`, `artifact_stale`, `preview_unavailable`, `payload_too_large`, and `image_too_large` are stable client-facing codes. Messages are bounded and redacted.

## Limits and evidence boundary

Parameters, metadata, warnings, failures, and preview base64 payloads are bounded before crossing Wails. This proposal does not claim a real executor, renderer, event stream, SQLite persistence, or restart recovery. Those require separate implementation and verification.