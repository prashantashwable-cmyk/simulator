# AIEC Motion Physics Simulator Pro

Mobile-first, real-time 3D human-motion and **clothing-physics** simulator (React + TypeScript + Three.js + Rapier), packaged as a PWA and an Android app (Capacitor), with the **AIEC Cinematic Studio** long-form vertical-movie pipeline on top.

> Status: **Milestone 1 (simulator) and milestone 2 (Cinematic Studio pipeline) implemented and tested.** See [docs/ROADMAP.md](docs/ROADMAP.md) for exactly what is done and what is not.

## What works today

| Area | Implementation |
| --- | --- |
| 3D preview | Three.js WebGL, ACES tone mapping, PCF soft shadows, neon studio stage, 5 environments (studio, rain, snow, golden hour, night city) |
| Avatars | 6 parametric adult avatars (rigged bone hierarchy, lathe-profiled body, animated eyelids/mouth, 5 hairstyles). Deterministic: same spec → same model |
| Motion modes | Idle, Breathing, Walking, Running, Jumping, Dancing, Stair climbing, Bending, Leaning, Sitting, Sleeping, Custom — procedural clips baked into `THREE.AnimationClip` and played/crossfaded by `THREE.AnimationMixer`. Analytic two-bone leg IK keeps feet planted |
| Physics sliders | Gravity, Motion speed, Acceleration, Elasticity, Damping, Inertia, Cloth flexibility, Fabric weight, Collision sensitivity, Motion smoothing — all live |
| Cloth engine | Custom XPBD/Verlet solver (fabric behaves the same at 0.25×, 1× and 2× playback and on slow devices): stretch/shear/bend constraints, per-triangle aerodynamic wind with turbulence, body capsule/sphere/box collisions, pinned waistbands, inertia (frame acceleration). Garments: **saree** (pleated skirt + pallu), **lehenga** (+ dupatta), **dress**, **sportswear** — all full-coverage |
| Secondary motion | Ponytail/braid hair strands and jhumka earrings simulated as PBD ropes |
| Rigid bodies | Rapier (WASM): ground, chair/bed/infinite-stairs props, kinematic body proxies, "drop props" |
| Animation controls | Play/pause/resume, restart, step ±0.5 s, slow (0.25×) / 0.5× / normal / 2×, loop, timeline scrubbing, filmstrip, pose-capture keyframes and a keyframe editor |
| Camera | Front, side, rear, close-up, wide, low angle, 360° orbit, dolly/crane/tracking/handheld moves, camera shake, focal length (9:18 sensor), zoom, full-screen, live view thumbnails |
| Export | PNG snapshot, MediaRecorder video (MP4 where supported, else WebM), GLB (rig + animation), project JSON |
| Storage | On-device projects (IndexedDB), optional Supabase sync (`supabase/migrations`) |
| Screens | Splash, Welcome, Dashboard, Characters, Studio, Motions, Physics, Clothing, Camera, Timeline, Presets, Projects, Export, Settings (+ More, Cinematic Studio) |
| Performance | Adaptive quality (pixel ratio, shadows, solver iterations, post FX) targeting 30–60 FPS; offline PWA |

The studio layout follows the supplied reference mock-up (three columns on tablets/desktop, stacked tabs on phones). Body-jiggle controls, bikini/lingerie outfits and the reference photograph were intentionally **not** implemented — garments are full-coverage per the specification.

## AIEC Cinematic Studio

Long-form vertical movie pipeline (story → screenplay → bibles → shot list → storyboard → voice →
deterministic render farm → music/ambience/foley mix → automated edit → OTIO/Kdenlive → QA). Runs from
the CLI (`npm run studio -- …`) or the in-app **Cinematic Studio** screen with the local render server
(`npm run studio:serve`). Details and the A–K requirement status: [docs/CINEMATIC_STUDIO.md](docs/CINEMATIC_STUDIO.md).

## Quick start

```bash
npm install
npm run dev          # http://localhost:5173
npm test             # unit tests (Vitest)
npm run e2e          # end-to-end tests (Playwright, desktop + phone)
npm run build        # production PWA in dist/
```

Requirements: Node ≥ 20 (Node ≥ 24 for the Capacitor CLI), a WebGL-capable browser.

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — modules, data flow, physics mapping, design decisions
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — web/PWA hosting, Android build, Supabase
- [docs/TESTING.md](docs/TESTING.md) — test strategy and how to run each suite
- [docs/ROADMAP.md](docs/ROADMAP.md) — milestone status, known limitations
- [docs/CINEMATIC_STUDIO.md](docs/CINEMATIC_STUDIO.md) — movie pipeline, departments, limitations
- [SKILLS_REGISTRY.md](SKILLS_REGISTRY.md) — inspected open-source agent skills
