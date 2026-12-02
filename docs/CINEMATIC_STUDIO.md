# AIEC Cinematic Studio

Long-form vertical (9:18) 3D movie production built on the simulator's engine. A movie is a
`MovieProject` JSON document (`src/cinema/types.ts`). It is produced by planners, rendered
scene by scene by a headless render farm, then cut, mixed, exported and quality-checked by FFmpeg-based
departments. The 3D render is the source of truth. Optional AI tools (Claude writer, ComfyUI
Wan 2.2 / LTX-2) are modular add-ons and never replace rendered shots on their own.

```
story ─▶ screenplay (Fountain) ─▶ character & location bibles ─▶ scenes ─▶ shot list
   │            (offline writer or Claude)                                │ camera plans · blocking · timing
   ▼                                                                       ▼
voice (Piper TTS, voice-first retiming, lip-sync curves) ──▶ render farm (headless Chromium + Three.js,
   deterministic frames, DOF, motion blur, resumable queue) ──▶ shot MP4s ──▶ scene cuts ──▶ dissolves
music · ambience · foley (procedural, 48 kHz) ──▶ mix (sidechain duck, −16 LUFS) ──┘
   ──▶ final MP4 (H.264/H.265, 1080×2160+, 24 fps, AAC 48 kHz, soft subs) ──▶ OTIO / Kdenlive ──▶ QA report
```

## Quick start

```bash
npm run build                                   # the render node uses dist/render.html
npm run studio -- tools                         # which external tools are available
npm run studio -- new --title "Monsoon Promise" --genre romance --duration 600 --cast aria,kiran
npm run studio -- plan monsoon-promise-<seed>   # shot list, timings, storage estimate
npm run studio -- produce monsoon-promise-<seed>           # proxy 540×1080 end to end
npm run studio -- produce monsoon-promise-<seed> --final   # 1080×2160 (use --height 2880/4320 for 1440p/2160p widths)
npm run studio:serve                            # REST API for the in-app Cinematic Studio screen
```

Projects live in `studio-projects/<id>/`: `project.json`, `state.json` (render queue), `screenplay.fountain`,
`bibles/`, `storyboard/`, `frames/` (temporary), `shots/*.mp4`, `audio/`, `lipsync/`, `edit/timeline.otio`,
`edit/timeline.kdenlive`, and `output/` (final MP4, SRT, QA report).

## What is implemented (A–K)

| Brief item | Status | Implementation |
| --- | --- | --- |
| **A. Skills** | ✅ | `SKILLS_REGISTRY.md`. 5 repositories inspected, 15 Blender skills installed and tested (29 pass) |
| **B. Blender** | ✅ (backend) | `studio/adapters/blender.ts`: shot → animated GLB → Blender 5.3 Cycles render (verified). The default renderer is the Three.js render node, so Blender is optional. Cloth is not yet baked into the GLB |
| B. ComfyUI / Wan 2.2 / LTX-2 | ⚙️ adapter | `studio/adapters/comfyui.ts`: API client + workflow templates, tested against a mock server. Needs your ComfyUI server and models (`COMFYUI_URL`) |
| B. FreeMoCap | ✅ import | `src/cinema/mocap.ts`: FreeMoCap CSV → retargeted Custom animation (round-trip test < 12 cm wrist error) |
| B. Natron | ⚙️ adapter | `studio/adapters/natron.ts` runs a generated comp when `NatronRenderer` exists; FFmpeg compositing otherwise |
| B. OpenColorIO | ✅ | `studio/adapters/ocio.ts` bakes a genre look (ASC CDL) to a 33³ LUT with PyOpenColorIO; Rec.709 tags throughout |
| B. OpenTimelineIO / Kdenlive | ✅ | `studio/pipeline/otio.ts`: native OTIO writer, validated with `opentimelineio`, converted to `.kdenlive` via the official adapter |
| B. FFmpeg | ✅ | Encode, edit, mix, analysis (`studio/pipeline/ffmpeg.ts`, `edit.ts`, `audio.ts`, `qa.ts`) |
| B. Whisper.cpp | ✅ | `studio/adapters/whisper.ts`: word-level transcription for the dialogue / lip-sync QA |
| **C. Long-form generation** | ✅ | Any duration (scene count scales; tested to 20 min of planning and a 20 s full production). Story, screenplay, bibles, scenes, shot list, storyboard, camera/animation plans, sound, music, voice, scene rendering, editing, export |
| C. Story writer | ✅ offline / ⚙️ Claude | Deterministic three-act writer (`src/cinema/writer.ts`). Optional Claude writer (`studio/adapters/llm.ts`, `claude-opus-5-5`, structured JSON output, server-side refusal fallback) when Anthropic credentials exist |
| **D. Character consistency** | ✅ | Parametric avatars plus an identity fingerprint per character. The render node reports the fingerprint per shot and QA verifies it. One wardrobe per scene. Fixed voice model, rate and pitch per character. Movement energy from the spec |
| **E. Camera system** | ✅ | `src/cinema/cameraPaths.ts`: dolly in/out, push-in, tracking, crane up/down, drone, orbit, handheld noise, close-ups/wides/over-shoulders, lens mm → FOV on a 9:18 sensor, depth of field (Bokeh), rack focus, motion blur (temporal sub-frames), 180° rule |
| **F. World building** | ✅ (procedural) | `src/cinema/render/World.ts`: modern city, historic city, village, forest, mountains, beach, interior, road. Physical sky + sun for dawn/day/golden/dusk/night, stars and moon. Seed-based, so sets persist across shots |
| **G. Physics & VFX** | ✅ / partial | Cloth, hair, wind, rain, snow, dust, fire, smoke and water waves are in the render node. Rapier rigid bodies are in the simulator but not yet in movie scenes. No fluid simulation (water is a shader) |
| **H. Output** | ✅ | 1080×2160 minimum (1440×2880, 2160×4320 via `--height`), 24 fps, H.264 or H.265 (`--h265`), AAC 48 kHz, +faststart, soft subtitles + SRT. HDR is not implemented |
| **I. Render management** | ✅ | Scene-by-scene queue, pause/resume (finished frames reused; the simulation fast-forwards without drawing), automatic recovery (fresh render node, 3 attempts), JPEG integrity checks, frame-count verification, progress + ETA, storage estimate, proxy previews, final quality. A failed shot is replaced by a slate so earlier work is never discarded |
| I. Frame interpolation | ⏳ | Not yet (planned: render at 12 fps, `minterpolate` to 24 for previews) |
| **J. QA** | ✅ | `studio/pipeline/qa.ts` and `output/qa-report.{json,md}`, covering: character consistency, scene continuity, missing frames, camera transitions (180°/jump cuts), lip sync & intelligibility (whisper), audio levels (EBU R128), colour consistency (signalstats), resolution/aspect, duration, frame count, codec, full decode, black/frozen frames, faststart, SHA-256 |

## Honest limitations

- Characters are stylised parametric mannequins, not photoreal digital humans. Faces have animated
  eyelids and a jaw-style mouth driven by the voice envelope; there are no visemes yet.
- The offline writer is template-based (coherent, but repetitive in long films). Use the Claude writer
  for richer scripts.
- Software rendering (no GPU) runs at roughly 1 s per frame at 540×1080, so final 1080×2160 renders of
  long movies take hours. Set `AIEC_GPU=1` on a GPU machine.
- AI video (Wan 2.2 / LTX-2) needs your own ComfyUI server. Its output is a preview/reference and is
  never presented as the finished 3D movie.

## Tested end to end (in the cloud container)

A 20 s, 4-shot romance (`docs/examples/monsoon-promise/`) on 4 CPU cores with SwiftShader (no GPU):

| Quality | Output | Wall time | QA |
| --- | --- | --- | --- |
| Proxy | 540×1080, 24 fps, H.264, 4.9 MB | 137 s (voice → render → audio → edit → OTIO → QA) | PASS (19 checks; resolution flagged as below delivery size) |
| Final | 1080×2160, 24 fps, H.264, AAC 48 kHz, soft subtitles, 14.4 MB | 341 s | PASS (19/19): WER 16.7 %, 0.16 s onset offset (whisper.cpp), −16.2 LUFS / −1.2 dBTP |
