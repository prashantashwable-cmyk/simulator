# Architecture

```
src/
  engine/                  pure TypeScript simulation core (no React)
    types.ts               shared types, slider specs, defaults
    settings.ts            EngineSettings consumed by the Engine
    avatar/
      rig.ts               bone hierarchy + body dimensions (parametric)
      characters.ts        built-in avatars + identity fingerprint
      AvatarBuilder.ts     body meshes, face, hair, fitted clothing layers
    motion/
      poseKit.ts           pose helpers, analytic two-bone leg IK
      clips.ts             12 procedural motion definitions
      bake.ts              MotionDefinition → THREE.AnimationClip
    cloth/
      ClothSystem.ts       PBD/Verlet cloth & rope solver
      garments.ts          saree / lehenga / dress / sportswear cloth parts
      bodyColliders.ts     capsule/sphere body proxies from bones
      SecondaryMotion.ts   hair strands + earrings
    physics/RapierWorld.ts rigid bodies (Rapier WASM)
    environment/Stage.ts   lights, backdrop, floor, props, weather
    camera/CameraRig.ts    presets, moves, orbit, shake, lens
    Actor.ts               one simulated character (rig+clips+cloth+hair)
    Engine.ts              renderer, loop, adaptive quality, post FX, export
  state/                   Zustand store (persisted) + quick presets
  lib/                     engine host singleton, projects (IndexedDB), Supabase
  components/, screens/    React UI (Tailwind CSS v4)
```

## Data flow

1. UI controls write to the Zustand store (`src/state/store.ts`), which is persisted to `localStorage`.
2. `lib/engineHost.ts` subscribes to the store and calls `Engine.update(settings)`; the engine diffs
   the settings and applies only what changed (e.g. a gravity change rebuilds the jump clip, a garment
   change rebuilds the cloth). Physics values are read every frame, so sliders apply instantly and
   persist across mode switches and playback.
3. The engine publishes telemetry (FPS, clip time, resolution, particle count…) at 10 Hz into a separate
   store so the UI does not re-render at frame rate.
4. A single `Engine` and canvas live for the whole session; screens borrow the canvas via `<Viewport/>`,
   so navigating never reloads the scene or resets the cloth state.

## Motion system

Each mode is a `MotionDefinition` (`motion/clips.ts`) — a function `t → PoseFrame` plus metadata
(forward speed, props, contacts). Locomotion is simulated in the character frame: the character walks
in place on a virtual floor that scrolls at exactly the gait speed, and leg IK keeps stance feet planted
on it (verified by unit tests). Definitions are baked at 30 fps into `AnimationClip`s with identical
track sets so the `AnimationMixer` can crossfade any two modes. Gravity affects the jump's ballistic arc
and the running flight phase (the clip is rebuilt when gravity changes).

## Physics mapping

| Slider | Effect |
| --- | --- |
| Gravity | cloth/hair/rigid-body acceleration; jump airtime; running flight arc |
| Motion speed | target `AnimationMixer` time scale |
| Acceleration | rate at which the time scale (and floor speed) ramps to the target |
| Elasticity | fabric stretch compliance (stretch 1.0→0.55, shear) + rigid-body restitution |
| Damping | per-step velocity damping (cloth, hair) + Rapier linear damping |
| Inertia | fictitious frame acceleration on cloth + blend of cloth velocity towards the body's |
| Cloth flexibility | bending-constraint stiffness (0.45 → 0.012) |
| Fabric weight | areal mass: heavier fabric gets less aerodynamic acceleration |
| Collision sensitivity | collider radius scale, collision margin, collision passes per iteration |
| Motion smoothing | crossfade duration + exponential pose low-pass filter |

## Timestep independence

The cloth substep changes with frame rate and playback speed (1/240 s in 0.25× slow motion at 60 fps,
1/60 s at 2× on a 30 fps phone). Plain PBD stiffness depends on the step size, so before this was
handled the same saree was ~4× stiffer in slow motion and ~4× stretchier at 2× on a slow device.
`ClothSystem` now defines stiffness and friction "per 1/120 s step" (`REF_DT`) and remaps them
(`stiffnessForStep`, equivalent XPBD compliance), exactly as damping is defined per 1/60 s. Friction
is applied once per step to particles in contact, so the quality tier and the collision-sensitivity
slider no longer change how slippery fabric is. At a 1/120 s step stiffness is unchanged, and friction
is calibrated to match the previous default desktop look (high tier, collision sensitivity 0.6).

## Why Capacitor instead of React Native / Expo

The specification prefers React Native/Expo. The simulation depends on WebGL2 shaders, WASM (Rapier)
and `three/examples` post-processing; Hermes has no WASM support and `expo-gl` lacks parts of WebGL2.
Capacitor wraps the same, tested web build in the Android System WebView (Chromium, WebGL2 + WASM),
so the mobile app and PWA share one code path and one test suite.

## Why a custom cloth solver

Rapier provides rigid bodies and joints but no cloth. Cloth and hair use `ClothSystem` (position-based
dynamics), which is deterministic, allocation-free per step and runs in Node for unit tests and in the
offline render farm.
