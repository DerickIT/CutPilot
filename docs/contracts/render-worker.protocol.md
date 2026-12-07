# Renderer Worker contract draft v1 (local JSONL IPC)

Go -> Node: `{ "id":"job1", "type":"render_segment", "protocol_version":1, "template_id":"builtin/title@1.0.0", "instance_props":{...}, "fps_num":30, "fps_den":1, "width":1080, "height":1920, "duration_frames":150, "output_path":"<sandbox allocated path>" }`.

Worker -> Go: progress `{id,type:"progress",frame,total}`, terminal `{id,type:"done",artifact_digest,path}` or `{id,type:"error",code,retryable,message}`.

**Restrictions**: declared schema validation, bounded JSONL line length, unique request IDs, no user-controlled absolute output paths (Go allocates), no browser network, worker resource limits, cancellation/timeout, asset allowlisting, logging redaction. This is a proposed **CutPilot protocol**, not an official MotionGit API.

Frame rendering should execute inside Node in batches/segment, never roundtrip one frame per JSONL request. Caching fingerprint includes runtime+version+template+props+font+assets+fps+dimensions+duration+encoder settings.
