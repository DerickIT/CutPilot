# Performance and cost budget (targets, not measurements)

Baseline: Win11, 8 cores, 16GB RAM, NVMe, 10min 1080p source. Track P50/P95 import->ASR->rough cut->preview and export; worker RSS, GPU/CPU, disk I/O, cache hit ratio, scene render seconds, audio drift, LLM in/out tokens and ASR cost.

Targets from v0.1 pending verification: 10min first draft P50 <= 8min using the selected local/manual ASR path; export <=1.5x real-time on supported hardware; preview seek <=300ms; total process memory <=3GB. Cloud TTS latency, text usage, and cost are tracked separately. Do not state achieved before profiling.

Budget defaults: local probe/silence/preview use no LLM; cloud planning sees limited transcript chunks only; user-selectable modes; batch requests; cancel by context; cached ASR & planning; per-turn usage and cost estimates; no source video sent to LLM. Add explicit cost guardrails and provider price configuration rather than inventing fixed prices.
