import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { CameraMove, CameraParams, CameraView } from '../types';

/** Portrait (9:18) sensor: Super-35 width used as the long (vertical) edge. */
export const SENSOR_HEIGHT_MM = 24.89;
export function focalToVFov(mm: number) {
  return THREE.MathUtils.radToDeg(2 * Math.atan(SENSOR_HEIGHT_MM / (2 * mm)));
}

interface ViewDef {
  azimuth: number; // deg, 0 = camera on +Z (front)
  polar: number; // deg from +Y
  distance: number; // in units of character height
  targetY: number; // in units of character height
}

export const VIEW_DEFS: Record<CameraView, ViewDef> = {
  front: { azimuth: 0, polar: 84, distance: 1.95, targetY: 0.55 },
  side: { azimuth: 90, polar: 84, distance: 1.95, targetY: 0.55 },
  rear: { azimuth: 180, polar: 84, distance: 1.95, targetY: 0.55 },
  closeup: { azimuth: 8, polar: 86, distance: 0.62, targetY: 0.9 },
  wide: { azimuth: 25, polar: 74, distance: 4.0, targetY: 0.45 },
  low: { azimuth: 12, polar: 104, distance: 1.55, targetY: 0.5 },
};

/**
 * Cinematic camera rig: orbit controls for direct manipulation, smooth
 * transitions between preset views, automated moves (dolly, crane, tracking,
 * handheld), 360° orbit, zoom, focal length and optional camera shake.
 */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  controls: OrbitControls | null = null;
  private target = new THREE.Vector3(0, 1, 0);
  private desired = { azimuth: 0, polar: 84, distance: 3.3, targetY: 0.94 };
  private current = { azimuth: 0, polar: 84, distance: 3.3, targetY: 0.94 };
  private userDriven = false;
  private time = 0;
  private zoom = 1;
  height = 1.7;
  params: CameraParams = {
    view: 'front',
    orbit: false,
    orbitSpeed: 0.5,
    shake: false,
    shakeIntensity: 0.5,
    move: 'static',
    focalLength: 35,
    follow: true,
  };
  onUserControl?: () => void;

  constructor(aspect: number, dom?: HTMLElement) {
    this.camera = new THREE.PerspectiveCamera(focalToVFov(35), aspect, 0.05, 80);
    if (dom) {
      this.controls = new OrbitControls(this.camera, dom);
      this.controls.enableDamping = true;
      this.controls.dampingFactor = 0.08;
      this.controls.minDistance = 0.5;
      this.controls.maxDistance = 12;
      this.controls.maxPolarAngle = Math.PI * 0.62;
      this.controls.enablePan = true;
      this.controls.addEventListener('start', () => {
        this.userDriven = true;
        this.onUserControl?.();
      });
    }
    this.setView('front', true);
  }

  setHeight(h: number) {
    this.height = h;
    this.setView(this.params.view, true);
  }

  setParams(p: CameraParams) {
    const viewChanged = p.view !== this.params.view;
    this.params = { ...p };
    this.camera.fov = focalToVFov(p.focalLength);
    this.camera.updateProjectionMatrix();
    if (viewChanged) this.setView(p.view);
    if (this.controls) {
      this.controls.autoRotate = p.orbit;
      this.controls.autoRotateSpeed = 1 + p.orbitSpeed * 6;
    }
  }

  setView(view: CameraView, instant = false) {
    const v = VIEW_DEFS[view];
    this.params.view = view;
    this.desired = { azimuth: v.azimuth, polar: v.polar, distance: v.distance * this.height, targetY: v.targetY * this.height };
    this.zoom = 1;
    this.userDriven = false;
    if (instant) this.current = { ...this.desired };
  }

  /** Re-applies the current preset (e.g. "reset camera"). */
  reset() {
    this.setView(this.params.view);
  }

  zoomBy(f: number) {
    this.zoom = THREE.MathUtils.clamp(this.zoom * f, 0.3, 3);
    if (this.userDriven && this.controls) {
      const off = this.camera.position.clone().sub(this.controls.target);
      off.multiplyScalar(f);
      this.camera.position.copy(this.controls.target).add(off);
    }
  }

  /** Spherical position for a view (used by thumbnail renders). */
  static positionFor(view: CameraView, height: number, out = new THREE.Vector3()) {
    const v = VIEW_DEFS[view];
    const az = THREE.MathUtils.degToRad(v.azimuth);
    const po = THREE.MathUtils.degToRad(v.polar);
    const d = v.distance * height;
    out.set(Math.sin(po) * Math.sin(az) * d, Math.cos(po) * d + v.targetY * height, Math.sin(po) * Math.cos(az) * d);
    return { position: out, target: new THREE.Vector3(0, v.targetY * height, 0) };
  }

  update(dt: number, focus: THREE.Vector3) {
    this.time += dt;
    const p = this.params;
    if (p.follow) {
      this.target.lerp(new THREE.Vector3(focus.x * 0.6, this.current.targetY + (focus.y - this.height * 0.55) * 0.5, focus.z * 0.6), 1 - Math.exp(-dt * 4));
    } else {
      this.target.set(0, this.current.targetY, 0);
    }
    if (this.userDriven && this.controls) {
      this.controls.update(dt);
      this.applyShake(dt);
      return;
    }
    // smooth approach to desired preset
    const k = 1 - Math.exp(-dt * 3.5);
    const daz = ((this.desired.azimuth - this.current.azimuth + 540) % 360) - 180;
    this.current.azimuth += daz * k;
    this.current.polar += (this.desired.polar - this.current.polar) * k;
    this.current.distance += (this.desired.distance * this.zoom - this.current.distance) * k;
    this.current.targetY += (this.desired.targetY - this.current.targetY) * k;
    if (p.orbit) this.desired.azimuth = (this.desired.azimuth + dt * (10 + p.orbitSpeed * 60)) % 360;

    let az = this.current.azimuth;
    let po = this.current.polar;
    let dist = this.current.distance;
    let ty = 0;
    const t = this.time;
    switch (p.move as CameraMove) {
      case 'dolly':
        dist *= 1 - 0.28 * (0.5 - 0.5 * Math.cos(t * 0.6));
        break;
      case 'crane':
        po += -16 * (0.5 - 0.5 * Math.cos(t * 0.5));
        ty = this.height * 0.25 * (0.5 - 0.5 * Math.cos(t * 0.5));
        break;
      case 'tracking':
        az += 35 * Math.sin(t * 0.45);
        break;
      case 'handheld':
        az += 1.2 * Math.sin(t * 0.7) + 0.6 * Math.sin(t * 1.9);
        po += 0.8 * Math.sin(t * 0.9 + 1.2);
        dist *= 1 + 0.015 * Math.sin(t * 0.5);
        break;
      default:
        break;
    }
    const azr = THREE.MathUtils.degToRad(az);
    const por = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(po, 10, 120));
    const tgt = this.target.clone();
    tgt.y += ty;
    this.camera.position.set(
      tgt.x + Math.sin(por) * Math.sin(azr) * dist,
      Math.max(0.12, tgt.y + Math.cos(por) * dist),
      tgt.z + Math.sin(por) * Math.cos(azr) * dist,
    );
    this.camera.lookAt(tgt);
    if (this.controls) {
      this.controls.target.copy(tgt);
    }
    this.applyShake(dt);
  }

  private applyShake(_dt: number) {
    const p = this.params;
    const handheld = p.move === 'handheld';
    if (!p.shake && !handheld) return;
    const t = this.time;
    const a = (p.shake ? p.shakeIntensity : 0.25) * 0.012;
    const n = (f: number, o: number) => Math.sin(t * f + o) * 0.6 + Math.sin(t * f * 2.3 + o * 1.7) * 0.3 + Math.sin(t * f * 5.1 + o * 0.3) * 0.1;
    this.camera.position.x += n(7.3, 0.2) * a;
    this.camera.position.y += n(6.1, 1.4) * a;
    this.camera.rotateZ(n(4.7, 2.9) * a * 0.8);
  }

  setAspect(aspect: number) {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  dispose() {
    this.controls?.dispose();
  }
}
