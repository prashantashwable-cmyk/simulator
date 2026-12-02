import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { computeTimeline } from '../../src/cinema/planner';
import { run, toolPaths } from '../tools';
import type { ProjectDir } from './project';
import { dialogueClips } from './voice';
import { sceneSpans } from './audio';

/**
 * OpenTimelineIO export (native JSON writer, no Python needed) plus optional
 * validation and Kdenlive conversion through the official Python package and
 * its kdenlive adapter when available.
 */

const RT = (value: number, rate: number) => ({ OTIO_SCHEMA: 'RationalTime.1', rate, value });
const TR = (start: number, dur: number, rate: number) => ({ OTIO_SCHEMA: 'TimeRange.1', start_time: RT(start, rate), duration: RT(dur, rate) });

function clip(name: string, file: string, startFrame: number, durFrames: number, availFrames: number, rate: number, metadata: Record<string, unknown> = {}) {
  return {
    OTIO_SCHEMA: 'Clip.2',
    name,
    source_range: TR(startFrame, durFrames, rate),
    media_references: {
      DEFAULT_MEDIA: { OTIO_SCHEMA: 'ExternalReference.1', name: path.basename(file), target_url: pathToFileURL(file).href, available_range: TR(0, availFrames, rate), available_image_bounds: null, metadata: {} },
    },
    active_media_reference_key: 'DEFAULT_MEDIA',
    effects: [],
    markers: [],
    enabled: true,
    color: null,
    metadata: { aiec: metadata },
  };
}

const gap = (frames: number, rate: number) => ({ OTIO_SCHEMA: 'Gap.1', name: '', source_range: TR(0, frames, rate), effects: [], markers: [], enabled: true, color: null, metadata: {} });

function track(name: string, kind: 'Video' | 'Audio', children: unknown[]) {
  return { OTIO_SCHEMA: 'Track.1', name, kind, children, source_range: null, effects: [], markers: [], enabled: true, color: null, metadata: {} };
}

export function buildOtio(pd: ProjectDir) {
  const p = pd.load();
  const fps = p.settings.fps;
  const tl = computeTimeline(p);
  const fr = (s: number) => Math.round(s * fps);
  // video: dissolves split the overlap evenly between the outgoing and incoming clip
  const video: unknown[] = [];
  const shots = p.scenes.flatMap((s) => s.shots);
  shots.forEach((sh, i) => {
    const e = tl.find((x) => x.shotId === sh.id)!;
    const total = fr(sh.duration);
    const next = shots[i + 1];
    const nextE = next ? tl.find((x) => x.shotId === next.id)! : null;
    const inTrim = Math.round(fr(e.overlapIn) / 2);
    const outTrim = nextE ? fr(nextE.overlapIn) - Math.round(fr(nextE.overlapIn) / 2) : 0;
    if (e.overlapIn > 0) {
      const half = Math.round(fr(e.overlapIn) / 2);
      video.push({ OTIO_SCHEMA: 'Transition.1', name: 'dissolve', transition_type: 'SMPTE_Dissolve', in_offset: RT(half, fps), out_offset: RT(fr(e.overlapIn) - half, fps), metadata: {} });
    }
    video.push(clip(sh.id, pd.p('shots', `${sh.id}.mp4`), inTrim, total - inTrim - outTrim, total, fps, { scene: sh.sceneId, type: sh.type, camera: sh.camera.move, lens: sh.camera.lensMm }));
  });
  // dialogue track (absolute placement with gaps)
  const dlg: unknown[] = [];
  let cursor = 0;
  for (const d of dialogueClips(p, pd)) {
    const s = fr(d.start);
    if (s > cursor) dlg.push(gap(s - cursor, fps));
    const len = Math.max(1, fr(d.duration));
    dlg.push(clip(`${d.characterId}: ${d.text.slice(0, 40)}`, d.file, 0, len, len, fps, { text: d.text, character: d.characterId }));
    cursor = Math.max(cursor, s) + len;
  }
  // scene audio (music + ambience + foley + dialogue premix) as one track for review
  const mixTrack: unknown[] = [];
  for (const span of sceneSpans(p)) {
    const f = pd.p('audio', 'scenes', `${span.sceneId}.wav`);
    mixTrack.push(clip(`mix ${span.sceneId}`, f, 0, fr(span.length), fr(span.length), fps));
  }
  const timeline = {
    OTIO_SCHEMA: 'Timeline.1',
    name: p.title,
    global_start_time: RT(0, fps),
    tracks: { OTIO_SCHEMA: 'Stack.1', name: 'tracks', children: [track('V1 Picture', 'Video', video), track('A1 Dialogue', 'Audio', dlg), track('A2 Scene mix', 'Audio', mixTrack)], source_range: null, effects: [], markers: [], enabled: true, color: null, metadata: {} },
    metadata: { aiec: { project: p.id, fps, width: p.settings.width, height: p.settings.height, aspect: '9:18' } },
  };
  pd.ensure('edit');
  const file = pd.p('edit', 'timeline.otio');
  fs.writeFileSync(file, JSON.stringify(timeline, null, 2));
  return file;
}

/** Validate with the official OpenTimelineIO package and convert to Kdenlive. */
export async function validateAndConvert(file: string) {
  const py = toolPaths().python;
  if (!py) return { validated: false, reason: 'Python not found' };
  const script = `
import json, sys, opentimelineio as otio
tl = otio.adapters.read_from_file(sys.argv[1])
dur = tl.duration().to_seconds()
vt = [t for t in tl.tracks if t.kind == otio.schema.TrackKind.Video][0]
out = {"duration": dur, "video_items": len(vt), "tracks": len(tl.tracks)}
try:
    otio.adapters.write_to_file(tl, sys.argv[2], adapter_name="kdenlive")
    out["kdenlive"] = sys.argv[2]
except Exception as e:
    out["kdenlive_error"] = str(e)
print(json.dumps(out))
`;
  const kdenlive = file.replace(/\.otio$/, '.kdenlive');
  const r = await run(py, ['-c', script, file, kdenlive], { allowFail: true });
  if (r.code !== 0) return { validated: false, reason: r.stderr.trim().split('\n').slice(-1)[0] };
  return { validated: true, ...JSON.parse(r.stdout.trim().split('\n').pop()!) } as { validated: true; duration: number; video_items: number; tracks: number; kdenlive?: string; kdenlive_error?: string };
}
