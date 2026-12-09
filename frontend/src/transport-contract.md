# Future transport boundary

This Sprint 0 UI remains fixture-first. It does not instantiate Wails bindings, call HTTP, start a renderer worker, invoke FFmpeg, or use agent tools.

`transport.ts` now provides a transport-neutral typed adapter seam and a validated fixture implementation. It accepts an injected invoker for a future official Wails generated shell, but it does not claim that shell or any generated method exists. The UI consumes a typed port whose responses preserve the planned envelope:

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

The default App still uses fixture state and displays `FIXTURE / MOCK`. `App` may receive an explicitly injected `Transport`; `project.ts` then loads the summary, transcript, timeline, template descriptors, and cleanup proposal projection and displays `TRANSPORT / PROJECTION` only after a successful load. The adapter intentionally does not rename fixture actions as official Wails methods. Knowledge, citation, and visual proposal data remain frontend fixtures until their formal contract is published.
