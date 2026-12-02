# Roadmap & status

## Milestone 1 — Simulator MVP ✅
All items in "What works today" (README) are implemented and covered by unit + e2e tests.

### Known limitations (honest list)
- Avatars are stylised parametric mannequins built from primitives, not scanned/photoreal humans. GLB
  import of external rigged characters is not implemented yet.
- In the dancing clip a knee can poke through the front of the saree (body-cloth clipping; visible in
  the `e2e/cloth-consistency.spec.ts` screenshots both before and after the XPBD change).
- Friction is applied on every collision pass, so the quality tier and the collision-sensitivity slider
  still change how slippery fabric is.
- Cloth has no self-collision; fast running in long skirts can show minor interpenetration.
- Fitted clothing (bodices, sleeves, leggings) follows bones rigidly; only skirts, pallu/dupatta and
  hems are simulated.
- In-browser video export records the live canvas (MP4 only where the browser's MediaRecorder supports
  it, otherwise WebM). Deterministic 1080×2160 MP4 renders come from the Cinematic Studio pipeline.
- The Android APK must be built on a machine with the Android SDK (not available in CI container).

## Milestone 2 — AIEC Cinematic Studio ✅ (core pipeline)
Implemented and verified end to end: see the A–K table in `docs/CINEMATIC_STUDIO.md`.

### Next
- Bake simulated cloth/hair into the Blender GLB path (or re-simulate with the blender-simulation skill).
- Viseme-based mouth shapes; richer facial expressions.
- Rapier rigid-body props inside movie scenes; fluid simulation.
- Frame interpolation for proxy previews; HDR (PQ/HLG) delivery.
- Distributed rendering across several render nodes.
