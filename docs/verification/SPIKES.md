# Sprint 0 evidence gates

Record each experiment in `docs/verification/results/S0-N.md` with date, OS, RAM, GPU, versions, input hashes, commands, timing, memory, screenshots/video checksum, license notes, outcome PASS/FAIL/UNKNOWN.

| ID | Experiment | Pass conditions |
| --- | --- | --- |
| S0-01 | Wails3 Win11 WebView2 React + events | app starts, file picker/IPC works, Unicode paths |
| S0-02 | Remotion 5s transparent segment | local render succeeds, preview frame parity checked |
| S0-03 | `.motion` parser on **publicly permitted** sample | archive safely inspected, manifest parsed, profile classified, unsupported returns typed error |
| S0-04 | `.motion` HTML page playback | correct seek/t, 5s render, no network, no secret/media path leak |
| S0-05 | FFmpeg H.264/NVENC/QSV/AMF fallback | inspect build licenses, 5s AV export, no drift |
| S0-06 | Smartphone VFR/rotation/HDR | accurate source PTS, normalized proxy, export sync |
| S0-07 | ASR Mandarin word alignment | timestamps and edit boundaries on 5min corpus |
| S0-08 | Preview vs export frames | comparison at cuts/title transitions; measured threshold |
| S0-09 | Remotion commercial distribution/license | written/documented compatibility with deployment and charging model |
| S0-10 | Audio cleanup and loudness | listen test; no clicks, clipping, music pumping |
| S0-11 | Low resource device | 8-core/16GB baseline, memory peak, seek, render timing |
| S0-12 | MotionGit Pro/pack license boundaries | document no bypass and fallback UX |

Block cross-runtime production until S0-02, S0-03, S0-04 & security checks pass.
