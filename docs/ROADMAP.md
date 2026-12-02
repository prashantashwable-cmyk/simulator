# Roadmap & status

## Milestone 1 — Simulator MVP ✅
All items in "What works today" (README) are implemented and covered by unit + e2e tests.

### Known limitations (honest list)
- Avatars are stylised parametric mannequins built from primitives, not scanned/photoreal humans. GLB
  import of external rigged characters is not implemented yet.
- Cloth stiffness still varies a little with step size (elastic test sheet: 1.044 m / 1.061 m / 1.105 m
  sag at 1/240, 1/120, 1/60 s steps; was 1.016 / 1.061 / 1.230). A full XPBD solver measured
  1.040 / 1.040 / 1.041 but makes fabric stiffer at normal speed, so it needs the sliders recalibrated.
- Cloth has no self-collision; fast running in long skirts can show minor interpenetration.
- Fitted clothing (bodices, sleeves, leggings) follows bones rigidly; only skirts, pallu/dupatta and
  hems are simulated.
- In-browser video export records the live canvas (MP4 only where the browser's MediaRecorder supports
  it, otherwise WebM). Deterministic 1080×2160 MP4 renders come from the Cinematic Studio pipeline.
- The Android APK must be built on a machine with the Android SDK (not available in CI container).

## Milestone 2 — AIEC Cinematic Studio 🚧
Long-form vertical (9:18) movie pipeline — story → screenplay → bibles → shots → render → edit → QA.
Tracked in `docs/CINEMATIC_STUDIO.md` once implemented.
