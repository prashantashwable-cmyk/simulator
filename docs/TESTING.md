# Testing

| Suite | Command | Covers |
| --- | --- | --- |
| Unit (Vitest, Node) | `npm test` | leg IK accuracy, all 12 motions grounded/finite, stance feet planted on the moving floor, gravity-dependent jump airtime, clip baking & seamless loops, cloth stability/pinning/collisions/wind/fabric weight/inertia/bending, all 4 garments on a walking avatar without NaNs or tunnelling |
| End-to-end (Playwright) | `npm run e2e` | runs on a desktop and a Pixel 7 profile: onboarding → demo, non-empty WebGL frame, **every physics slider** reaches the engine, **every motion mode** switches the clip and props, play/pause/resume/restart/speeds/loop/scrub, camera views/orbit/zoom, garment switching, all 14 screens render without errors and share one engine, character swap, presets, project save/open/delete, PNG + GLB export (GLB magic checked), keyframe capture, **cloth consistency across playback speeds** (0.25× / 1× / 2× screenshots attached, garment RMS vs 1× asserted; desktop only) |
| Unit — Cinematic Studio | `npm test` | deterministic writer, duration fitting (30 s – 20 min), bibles, Fountain/SRT, camera paths + 180° rule, WAV I/O, music/ambience synthesis, scene audio tiling, JPEG frame validation, WER, ComfyUI client (mock server), FreeMoCap retargeting round trip |
| Pipeline end-to-end | `npm run studio -- produce <id>` | real render + Piper voices + mix + edit + OTIO/Kdenlive + QA report (see docs/CINEMATIC_STUDIO.md) |
| Blender skills | see SKILLS_REGISTRY.md | upstream suites under Blender 5.3 (29 pass) |
| Type check | `npm run typecheck` | strict TypeScript across app, tests, configs and the studio pipeline |

The e2e suite uses Chromium with SwiftShader (software WebGL), so FPS numbers measured there are not
representative of devices; performance is validated by the adaptive-quality logic and on-device testing.
