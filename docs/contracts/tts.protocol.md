# Cloud TTS contract draft v1

This is a proposed CutPilot contract, not a provider API. It describes the boundary between the Go job/orchestration layer and an explicitly authorized cloud TTS provider. The domain remains provider-independent and must not import a network SDK.

## Request

```json
{
  "request_id": "tts-01",
  "protocol_version": 1,
  "project_id": "project-01",
  "source_revision": 12,
  "text": "用户明确选择上传的文字",
  "language": "zh-CN",
  "voice": "provider-voice-id",
  "format": "wav",
  "sample_rate_hz": 48000,
  "consent": {
    "accepted": true,
    "provider": "provider-name",
    "accepted_at": "2026-12-07T00:00:00Z"
  }
}
```

The transport must reject a request without explicit consent, provider allowlisting, bounded text length, a unique request ID, and a project revision. The request must not contain source-media paths, credentials, or unrelated transcript text. Provider and model names are data for accounting and provenance; they are not executable commands.

## Events

```json
{ "request_id": "tts-01", "type": "progress", "state": "running", "percent": 50 }
{ "request_id": "tts-01", "type": "done", "artifact_digest": "sha256:...", "format": "wav", "sample_rate_hz": 48000 }
{ "request_id": "tts-01", "type": "error", "code": "quota_exceeded", "retryable": false, "message": "redacted provider-safe message" }
```

Cancellation is explicit and idempotent. A cancelled or failed request must not create an audio asset or mutate the project. A successful result is imported as a new local audio asset and committed through a normal typed Turn, bound to the source revision that requested it.

## Privacy and accounting

- Show provider, voice/model, text scope, estimated cost, and network status before upload.
- Record consent, provider, model/voice, text digest, usage, and artifact digest in the job provenance.
- Store credentials only in the OS credential store; redact tokens and full text from logs.
- Enforce endpoint allowlists, timeouts, cancellation, response-size limits, and retry budgets.
- Do not upload source media or hidden transcript ranges.
- If the provider is unavailable, the project remains editable and locally exportable.

## Open implementation work

The provider adapter, exact limits, price configuration, and schema integration require an interface RFC and provider-specific validation. No provider is implied by this draft.
