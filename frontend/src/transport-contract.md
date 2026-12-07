# Future transport boundary

This Sprint 0 UI is fixture-only. It does not instantiate Wails bindings, call HTTP, start a renderer worker, invoke FFmpeg, or use agent tools.

The future integration adapter must be supplied by the official Wails generated shell and an integration PR. The UI should consume a typed port whose responses preserve the planned envelope:

```ts
interface TransportResponse<T> {
  ok: boolean
  data?: T
  warnings?: string[]
  error?: { code: string; path?: string; message: string; hint?: string }
}
```

Read-only capabilities needed by the UI are `project_summary`, `get_transcript_range`, `find_words`, `get_scene_plan`, `get_timeline`, `search_templates`, `get_template_schema`, `get_cleanup_proposals`, and rate-limited `inspect_preview_frame`.

User mutations must remain staged typed Ops validated before an atomic Turn: `cut_words`, `restore_words`, `add_template_instance`, `update_template_instance`, `remove_template_instance`, `configure_captions`, `set_audio`, `apply_style_pack`, and `resolve_cleanup_proposals`. Invalid requests must leave the projection unchanged. Undo/redo will map to inverse Ops in the Go-owned append-only log.

The current buttons use fixture state and display a `FIXTURE / MOCK` status. They are placeholders for these future calls and must not be renamed as official Wails methods until the generated shell and transport contract are integrated.
