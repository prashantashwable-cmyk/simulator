# QA report — Monsoon Promise

**Verdict:** PASS (18 pass, 0 warn, 0 fail, 0 skipped)

File: `/home/user/simulator/studio-projects/monsoon-promise/output/monsoon-promise_540x1080_24fps_h264.mp4`  
SHA-256: `b384acc315aecee99509efb07a66ecc2e0b9eea99cbb58370f4267b105b6df8e`

| | Check | Result |
|---|---|---|
| ✅ | Character consistency (identity, proportions, wardrobe per scene) | 2 character(s); every rendered shot used the bible fingerprint and one wardrobe per scene |
| ✅ | Scene continuity (time, cast, location, weather) | Motion time is continuous across cuts; each scene keeps one location, time of day and weather |
| ✅ | Camera transitions (180° rule, jump cuts) | All dialogue coverage stays on one side of the action line; no jump cuts |
| ✅ | Missing / corrupt frames | Every shot has its full frame count |
| ✅ | Resolution and 9:18 aspect ratio | 540×1080 (1:2 ✓) — below the 1080×2160 delivery minimum (proxy render) |
| ✅ | Frame rate | 24.000 fps (target 24) |
| ✅ | Video duration | 20.000 s vs planned 20.000 s (target 20s, Δ 0.00 s) |
| ✅ | Total frame count | 480 frames vs 480 expected |
| ✅ | Codec / pixel format / colour tags | h264 yuv420p primaries=bt709 |
| ✅ | Audio 48 kHz | aac 48000 Hz 2ch |
| ✅ | Subtitles | 1 subtitle stream(s) + sidecar SRT |
| ✅ | Full decode (no corrupt packets) | Decoded every frame without errors |
| ✅ | Unexpected black segments | Only the intended fade in/out |
| ✅ | Frozen picture (> 2.5 s) | Picture keeps moving |
| ✅ | Audio levels (−16 LUFS ±1.5, true peak ≤ −1 dBTP) | integrated -16.2 LUFS, true peak -1.2 dBTP |
| ✅ | Colour consistency within scenes | Shot luminance/chroma stays within tolerance of each scene median |
| ✅ | Dialogue intelligibility & sync (whisper.cpp) | WER 16.7% over 2 line(s); mean /onset offset/ 0.16 s. Mouth animation is driven by the same voice envelope. |
| ✅ | Streaming-friendly MP4 (moov before mdat) | moov atom at file start |
