import { describe, expect, it } from 'vitest';
import { generateMovie } from '../src/cinema/writer';
import { computeTimeline, movieDuration, timedDialogue, toFountain, toSRT, estimateStorage } from '../src/cinema/planner';
import { sampleCamera, cameraSide, type SubjectInfo } from '../src/cinema/cameraPaths';
import { characterFingerprint } from '../src/engine/avatar/characters';

const req = { genre: 'adventure' as const, duration: 90, cast: ['aria', 'kiran'], seed: 42 };

describe('offline writer', () => {
  it('is deterministic for the same seed', () => {
    const a = generateMovie(req);
    const b = generateMovie(req);
    expect(JSON.stringify({ ...a, id: '', createdAt: '' })).toBe(JSON.stringify({ ...b, id: '', createdAt: '' }));
  });

  for (const duration of [30, 90, 300, 1200]) {
    it(`fits a ${duration}s request within 3%`, () => {
      const m = generateMovie({ ...req, duration });
      const d = movieDuration(m);
      expect(Math.abs(d - duration) / duration).toBeLessThan(0.03);
      expect(m.scenes.length).toBeGreaterThanOrEqual(Math.max(1, Math.round(duration / 26)) - 0);
    });
  }

  it('builds bibles with consistent identities and per-scene wardrobe', () => {
    const m = generateMovie(req);
    expect(m.characters.length).toBe(2);
    for (const c of m.characters) {
      expect(c.fingerprint).toBe(characterFingerprint(c.spec));
      for (const s of m.scenes) expect(c.wardrobe[s.id]).toBeDefined();
    }
    expect(m.locations.length).toBeGreaterThan(0);
    for (const s of m.scenes) expect(m.locations.some((l) => l.id === s.locationId)).toBe(true);
  });

  it('exports Fountain and SRT consistent with the timeline', () => {
    const m = generateMovie(req);
    const f = toFountain(m);
    expect(f).toContain(`Title: ${m.title}`);
    for (const s of m.scenes) expect(f).toContain(s.heading.replace('—', '-'));
    const lines = timedDialogue(m);
    const srt = toSRT(m);
    expect(srt.split('-->').length - 1).toBe(lines.length);
    const tl = computeTimeline(m);
    for (let i = 1; i < tl.length; i++) expect(tl[i].start).toBeGreaterThanOrEqual(tl[i - 1].start);
    // dialogue never exceeds its shot
    for (const s of m.scenes) for (const sh of s.shots) for (const d of sh.dialogue) expect(d.start + d.duration).toBeLessThanOrEqual(sh.duration + 1e-6);
    expect(estimateStorage(m).frames).toBe(Math.round(movieDuration(m) * 24));
  });
});

describe('cinematic camera', () => {
  it('produces finite samples and respects the 180° line in dialogue coverage', () => {
    const m = generateMovie({ ...req, genre: 'drama', duration: 120 });
    for (const s of m.scenes)
      for (const sh of s.shots) {
        const subj = (id: string): SubjectInfo | undefined => {
          const a = sh.actors.find((x) => x.characterId === id);
          return a ? { position: [a.from[0], 0, a.from[1]], height: 1.7, facing: a.facing } : undefined;
        };
        for (const t of [0, sh.duration / 2, sh.duration]) {
          const c = sampleCamera(sh, t, subj);
          for (const v of [...c.position, ...c.target, c.fov, c.focus]) expect(Number.isFinite(v)).toBe(true);
          expect(c.position[1]).toBeGreaterThan(0.1);
        }
        const travel = sh.actors.some((a) => a.travel);
        if (!travel && sh.actors.length === 2 && ['closeup', 'over-shoulder', 'two-shot', 'medium'].includes(sh.type)) {
          const A = sh.actors[0].from;
          const B = sh.actors[1].from;
          const side = cameraSide(sampleCamera(sh, 0, subj), [A[0], 0, A[1]], [B[0], 0, B[1]]);
          expect(side, `${sh.id} ${sh.type}`).toBe(1);
        }
      }
  });
});
