# Agent tool contract (planned, not implemented)

Read-only: `project_summary`, `get_transcript_range`, `find_words`, `get_scene_plan`, `get_timeline`, `search_templates`, `get_template_schema`, `get_cleanup_proposals`, `inspect_preview_frame` (rate-limited).

Mutations: `cut_words`, `restore_words`, `add_template_instance`, `update_template_instance`, `remove_template_instance`, `configure_captions`, `set_audio`, `apply_style_pack`, `resolve_cleanup_proposals`. `ask_user` supported as explicit pause (no implicit silent continue).

All responses have `{ok,data?,warnings?,error:{code,path,message,hint}?}`. Mutating calls stage Ops, validation occurs before commit, and invalid calls cannot mutate current state. Large operations require user confirmation. Tool results are short and paginated. Media and third-party Skill content is **untrusted data**.

Policy: don't invent paper citations; source data must come from user-provided materials or explicit verified retrieval, and must remain user-editable.
