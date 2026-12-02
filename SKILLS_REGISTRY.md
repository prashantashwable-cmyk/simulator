# Skills Registry

Open-source agent skills inspected for the AIEC Cinematic Studio. Each repository was cloned at the
commit below; its README, `SKILL.md` files, scripts, dependencies and licence were read. Nothing was
installed blindly. A skill is only installed into this repo when it helps the movie pipeline and can run
here. Inspected 2026-12-01.

Installed skills live in `.claude/skills/` (copied with the upstream installer, `--copy --scope project`),
with the upstream licence at `.claude/skills/LICENSE-EL4CTEO-blender-skills`.

## Summary

| Repository | Commit | Licence | Skills | Decision |
| --- | --- | --- | --- | --- |
| [EL4CTEO/blender-skills](https://github.com/EL4CTEO/blender-skills) | `ab601e2` | MIT | 28 | **15 installed**, 13 not needed |
| [mromidev/claude-blender-skills](https://github.com/mromidev/claude-blender-skills) | `567116b` | MIT | 3 | Inspected, not installed; patterns adopted |
| [Melvynx/video-agent-skills](https://github.com/Melvynx/video-agent-skills) | `a14ea2d` | MIT | 14 | Inspected, not installed; patterns adopted |
| [clonn/awesome-agent-video-skills](https://github.com/clonn/awesome-agent-video-skills) | `5747288` | MIT (list derived from CC0) | 0 (catalogue of 184 repos) | Used as a discovery index |
| [scenario-labs/skills](https://github.com/scenario-labs/skills) | `0a105d2` | MIT | ~90 | Inspected, not installed (needs a paid Scenario account); patterns adopted |

## EL4CTEO/blender-skills: installed

Dependencies: **Blender ≥ 5.2** (tested with Blender 5.3.0 Linux x64, SHA-256 checked against
blender.org). The Blender MCP server is optional. Tests were run with the upstream runner:
`blender -b --factory-startup --python-exit-code 1 -P tests/run_all.py -- <filter>`.

| Skill | Function | Status | Tests (Blender 5.3.0, headless, CPU) | Used by |
| --- | --- | --- | --- | --- |
| blender-core | Running bpy headless/MCP, 5.x API rules, routing | Installed | ⚠️ aborted: needs an OpenGL/EGL context (no GPU in CI container) | `studio/adapters/blender.ts` (headless CLI pattern) |
| blender-rendering | Cycles/EEVEE settings, AgX, batch render | Installed | ⚠️ aborted: EEVEE needs EGL; Cycles path verified by our own Blender backend test | Blender backend (Cycles CPU, AgX) |
| blender-asset-qa | Mesh/asset QA gate, review sheets | Installed | ⚠️ aborted: review renders need EGL | Reference for Blender-path QA |
| blender-animation | Actions, NLA, retargeting, root motion | Installed | ✅ 4/4 pass | GLB animation import guidance |
| blender-clothing | Garments, cloth-sim draping | Installed | ✅ 2/2 pass | Cloth re-simulation in Blender (roadmap) |
| blender-simulation | Rigid body, cloth, fluids, baking | Installed | ✅ 3/3 pass | Cloth/rigid-body bakes (roadmap) |
| blender-time-of-day | Sky, sun, fog, moods | Installed | ✅ 3/3 pass (atmosphere suite) | Nishita sky + sun per scene time of day |
| blender-hair-grooming | Hair curves, dynamics | Installed | ✅ 2/2 pass | Hair in Blender path (roadmap) |
| blender-facial-shapekeys | ARKit blendshapes, visemes | Installed | ✅ 1/1 pass | Viseme lip-sync in Blender path (roadmap) |
| blender-export-pipelines | glTF/FBX/USD export presets | Installed | ✅ 3/3 pass | GLB interchange conventions |
| blender-pipeline-automation | Batch/headless/render-farm patterns | Installed | ✅ 1/1 pass | Render-farm conventions |
| blender-environment-kits | Terrain, scatter, modular kits | Installed | ✅ 3/3 pass | World building in Blender path (roadmap) |
| blender-lighting-lookdev | 3-point/HDRI/camera/DOF | Installed | covered by scene + atmosphere suites | Lighting reference |
| blender-weather-fx | Rain, snow, puddles, lightning | Installed | covered by atmosphere suite | Weather in Blender path (roadmap) |
| blender-video-editing | VSE edits, tracking | Installed | (scene suite ✅ 2/2) | Alternative editor to FFmpeg |

Totals: **29 tests passed, 0 failed** across 10 suites. 3 suites (core, rendering, qa) abort when
Blender tries to open an EEVEE/OpenGL context (`libEGL.so.1` missing in the container). On a workstation
with a GPU they run normally.

Not installed (13): addon-development, character-rigging, game-optimization, geometry-nodes,
hardsurface-modeling, pbr-materials, retopology-uv, scene-setup, sculpting, stylized-npr,
texture-baking, texturing, workflow-recipes. These are game-asset authoring tools the movie pipeline
does not need. Add any of them with
`bash install/install.sh --agent claude --project . --copy --skills <name>`.

## mromidev/claude-blender-skills: inspected

| Skill | Function | Status | Dependencies | Notes |
| --- | --- | --- | --- | --- |
| blender-film | 10 s night FPV drone shot: storyboard, physics path, chase cam, sound from motion, overnight render | Not installed | Blender ≥ 4.4, GPU (Cycles), Python + numpy/scipy, ffmpeg, user-owned city asset pack | Workflow is tied to one specific film |
| blender-forest | Forest environment + car from a tutorial; scatter, car rig, render benchmark | Not installed | Blender, GPU, downloaded assets (asset safety audit script included) | Windows PowerShell helpers (`*.ps1`, `*.cmd`) |
| blender-car-film | 20 s snowy-night story film with a resumable overnight render queue | Not installed | Blender, GPU, Poly Haven downloads (`dl_ph.py`) | Not reproducible headless here (assets + GPU) |

Patterns adopted in `studio/`: storyboard-first planning, a resumable render queue that keeps
finished frames, automatic post-render checks, and sound designed from motion events (our footstep
Foley comes from the clip contact markers). Test results: not executable here, because these skills
need user-owned assets, a GPU and Windows tooling.

## Melvynx/video-agent-skills: inspected

14 skills for talking-head short-form video: `short-editing` (its own Node + Chrome + FFmpeg render
engine with whisper.cpp captions), `studio-script`, `editing`, `clips`, `broll`, `steal`, `vox`,
`codex-images`, `short-translate` (ElevenLabs), `publish` / `insta-audit` / `outliers` (Treg and
Instagram), `studio-setup`, plus one upsell skill for a paid product.

- Status: **not installed**. They work on real camera takes and social publishing, not 3D-animated
  movies, and several need third-party SaaS (Treg, ElevenLabs, Codex image tool).
- Dependencies: Node 20+, Chrome, FFmpeg, whisper.cpp; optional ElevenLabs/Treg keys.
- Patterns adopted: deterministic frame rendering in headless Chromium, whisper.cpp word timings for
  QA, loudness normalisation (our mix targets −16 LUFS / −1.5 dBTP).
- Tests: none shipped that apply to this pipeline.

## clonn/awesome-agent-video-skills: discovery index

A curated catalogue (184 repositories, 10 categories) with licence and safety notes. It ships no
installable skill. Reviewed entries were not integrated:

| Entry | Licence | Why not |
| --- | --- | --- |
| OpenMontage | AGPL-3.0 | Copyleft is incompatible with an unlicensed commercial app |
| HyperFrames | Apache-2.0 | HTML motion graphics; our renderer already produces frames |
| Remotion-based skills | Remotion licence (company licence above a size threshold) | Not needed; FFmpeg edit pipeline instead |

## scenario-labs/skills: inspected

About 90 skills that drive the Scenario platform through its MCP server: image/video/audio generation
(Wan, Kling, Veo, Seedance, MiniMax…), identity/consistency libraries, storyboards, video assembly and
colour grade, and `scenario-kinetic-film` (an HTML engine + Playwright render + Python QA gates).

- Status: **not installed**. Every generation step needs a Scenario account / MCP connection, which is
  not configured. Self-hosted Wan 2.2 and LTX-2 are supported instead through `studio/adapters/comfyui.ts`.
- Dependencies: Scenario MCP + account; Node 20+, ffmpeg/ffprobe, Python 3.12+ (uv), Chromium.
- Patterns adopted: averaging temporal sub-frames into real motion blur (`ShotRenderer` with
  `motionBlurSamples`), and "film must keep moving" QA gates (our `freezedetect` / `blackdetect` checks).
- Tests: upstream CI only (needs Scenario credentials).

## Reproducing

```bash
git clone https://github.com/EL4CTEO/blender-skills && cd blender-skills && git checkout ab601e2
bash install/install.sh --agent claude --project /path/to/simulator --copy --skills \
  blender-core,blender-rendering,blender-simulation,blender-clothing,blender-animation,blender-facial-shapekeys,blender-hair-grooming,blender-lighting-lookdev,blender-time-of-day,blender-weather-fx,blender-video-editing,blender-environment-kits,blender-export-pipelines,blender-asset-qa,blender-pipeline-automation
blender -b --factory-startup --python-exit-code 1 -P tests/run_all.py -- test_animation
```
