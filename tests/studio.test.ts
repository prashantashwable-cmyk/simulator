import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as THREE from 'three';
import { writeWav, readWavMono, composeCue, synthAmbience, sceneSpans, SR } from '../studio/pipeline/audio';
import { wordErrorRate } from '../studio/adapters/whisper';
import { ComfyClient, wan22Workflow, ltx2Workflow } from '../studio/adapters/comfyui';
import { validFrame } from '../studio/pipeline/renderFarm';
import { generateMovie } from '../src/cinema/writer';
import { movieDuration } from '../src/cinema/planner';
import { parseFreeMocapCsv, retargetToCustom, LANDMARKS } from '../src/cinema/mocap';
import { buildMotion } from '../src/engine/motion/clips';
import { getCharacter } from '../src/engine/avatar/characters';
import { computeDims } from '../src/engine/avatar/rig';
import { applyPose, makeRig, worldPos } from './helpers';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aiec-'));

describe('audio', () => {
  it('writes and reads 48 kHz WAV losslessly (16-bit)', () => {
    const f = path.join(tmp(), 'a.wav');
    const x = new Float32Array(4800).map((_, i) => Math.sin(i / 10) * 0.5);
    writeWav(f, x);
    const { samples, sampleRate } = readWavMono(f);
    expect(sampleRate).toBe(SR);
    expect(samples.length).toBe(4800);
    expect(Math.abs(samples[100] - x[100])).toBeLessThan(1e-3);
  });
  it('composes bounded, non-silent music cues and ambience', () => {
    for (const mood of ['warm', 'tense', 'joyful', 'melancholy', 'mysterious', 'triumphant'] as const) {
      const { L } = composeCue(3, mood, 96, 'D', 'major', 7);
      expect(L.length).toBe(3 * SR);
      let peak = 0;
      let energy = 0;
      for (const v of L) {
        peak = Math.max(peak, Math.abs(v));
        energy += v * v;
      }
      expect(peak).toBeLessThan(1.2);
      expect(energy / L.length).toBeGreaterThan(1e-6);
    }
    const amb = synthAmbience(2, 'beach', 'rain', false, 3);
    expect(amb.L.every((v) => Number.isFinite(v))).toBe(true);
  });
  it('scene audio spans tile the movie timeline exactly', () => {
    const m = generateMovie({ genre: 'drama', duration: 120, cast: ['aria', 'kiran'], seed: 5 });
    const spans = sceneSpans(m);
    expect(spans[0].start).toBe(0);
    for (let i = 1; i < spans.length; i++) expect(spans[i].start).toBeCloseTo(spans[i - 1].start + spans[i - 1].length, 6);
    const last = spans[spans.length - 1];
    expect(last.start + last.length).toBeCloseTo(movieDuration(m), 6);
  });
});

describe('render queue', () => {
  it('detects truncated / corrupt JPEG frames', () => {
    const d = tmp();
    const good = path.join(d, 'g.jpg');
    const bad = path.join(d, 'b.jpg');
    fs.writeFileSync(good, Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(4096, 1), Buffer.from([0xff, 0xd9])]));
    fs.writeFileSync(bad, Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(4096, 1)]));
    expect(validFrame(good)).toBe(true);
    expect(validFrame(bad)).toBe(false);
    expect(validFrame(path.join(d, 'missing.jpg'))).toBe(false);
  });
});

describe('QA helpers', () => {
  it('computes word error rate', () => {
    expect(wordErrorRate('Your feet remember. Trust them.', 'your feet remember trust them')).toBe(0);
    expect(wordErrorRate('one two three four', 'one two four')).toBeCloseTo(0.25);
  });
});

describe('ComfyUI adapter (mock server)', () => {
  it('queues a Wan 2.2 workflow, waits for history and downloads the output', async () => {
    let received: Record<string, unknown> | null = null;
    const server = http.createServer((req, res) => {
      if (req.url === '/prompt' && req.method === 'POST') {
        let b = '';
        req.on('data', (c) => (b += c));
        req.on('end', () => {
          received = JSON.parse(b).prompt;
          res.end(JSON.stringify({ prompt_id: 'p1' }));
        });
      } else if (req.url?.startsWith('/history/p1')) res.end(JSON.stringify({ p1: { status: { status_str: 'success' }, outputs: { '11': { videos: [{ filename: 'wan.mp4', subfolder: 'aiec', type: 'output' }] } } } }));
      else if (req.url?.startsWith('/view')) res.end('MP4DATA');
      else res.writeHead(404).end();
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const c = new ComfyClient(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    const wf = wan22Workflow({ prompt: 'two dancers on a beach at golden hour', width: 480, height: 960, frames: 49, fps: 24, seed: 1 });
    const id = await c.queue(wf);
    const files = await c.wait(id, 5000, 10);
    const data = await c.download(files[0]);
    server.close();
    expect(id).toBe('p1');
    expect((received as unknown as Record<string, { class_type: string }>)['7'].class_type).toBe('Wan22ImageToVideoLatent');
    expect(data.toString()).toBe('MP4DATA');
    expect(Object.keys(ltx2Workflow({ prompt: 'x', width: 480, height: 960, frames: 49, fps: 24, seed: 1 })).length).toBeGreaterThan(5);
  });
});

describe('FreeMoCap import', () => {
  it('round-trips synthetic landmarks back onto the rig (retargeting accuracy)', () => {
    const spec = getCharacter('maya');
    const dims = computeDims(spec);
    const def = buildMotion('dancing', { dims, energy: 0.5, gravity: 9.81 });
    const rig = makeRig('maya');
    const joint: Record<string, (r: typeof rig) => THREE.Object3D> = {
      left_shoulder: (r) => r.upperArmL, right_shoulder: (r) => r.upperArmR, left_elbow: (r) => r.lowerArmL, right_elbow: (r) => r.lowerArmR,
      left_wrist: (r) => r.handL, right_wrist: (r) => r.handR, left_hip: (r) => r.upperLegL, right_hip: (r) => r.upperLegR,
      left_knee: (r) => r.lowerLegL, right_knee: (r) => r.lowerLegR, left_ankle: (r) => r.footL, right_ankle: (r) => r.footR,
    };
    // write a FreeMoCap-style CSV (z-up, millimetres)
    const header = LANDMARKS.flatMap((l) => [`${l}_x`, `${l}_y`, `${l}_z`]).join(',');
    const rows: string[] = [];
    const truth: THREE.Vector3[] = [];
    for (let i = 0; i < 30; i++) {
      applyPose(rig, def.sample((i / 30) * def.duration));
      const cells: number[] = [];
      for (const l of LANDMARKS) {
        const p = l === 'nose' ? new THREE.Vector3(0, rig.dims.headR * 0.84, rig.dims.headR).applyMatrix4(rig.head.matrixWorld) : worldPos(joint[l](rig));
        cells.push(p.x * 1000, -p.z * 1000, p.y * 1000);
      }
      truth.push(worldPos(rig.handL));
      rows.push(cells.join(','));
    }
    const frames = parseFreeMocapCsv([header, ...rows].join('\n'));
    expect(frames.length).toBe(30);
    const anim = retargetToCustom(frames, spec, { fps: 30, step: 1 });
    expect(anim.keys.length).toBe(30);
    // apply the retargeted keys and compare the left wrist position
    const check = makeRig('maya');
    let maxErr = 0;
    anim.keys.forEach((k, i) => {
      check.hips.position.set(k.hipsOffset[0], dims.hipsY - 0.006 * dims.height + k.hipsOffset[1], k.hipsOffset[2]);
      for (const [b, r] of Object.entries(k.rotations)) (check as unknown as Record<string, THREE.Object3D>)[b].quaternion.setFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(r[0]), THREE.MathUtils.degToRad(r[1]), THREE.MathUtils.degToRad(r[2]), 'XYZ'));
      check.root.updateMatrixWorld(true);
      maxErr = Math.max(maxErr, worldPos(check.handL).distanceTo(truth[i]));
    });
    expect(maxErr).toBeLessThan(0.12);
  });
});
