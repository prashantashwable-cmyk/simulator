import { CHARACTERS, characterFingerprint, getCharacter } from '../engine/avatar/characters';
import type { MotionMode } from '../engine/types';
import type {
  CharacterBibleEntry,
  Genre,
  LocationBibleEntry,
  LocationKind,
  Mood,
  MovieProject,
  Scene,
  Story,
  StoryRequest,
  TimeOfDay,
  Wardrobe,
  Weather,
} from './types';
import { planShots, fitToDuration, buildMusic } from './planner';
import { rng } from './rng';
export { rng };

/**
 * Offline, deterministic story & screenplay writer. The same request + seed
 * always produces the same movie, so a project can be regenerated exactly.
 * An LLM writer (studio/adapters/llm.ts) can replace the story/scene text
 * while keeping this structure.
 */

const pick = <T,>(r: () => number, arr: readonly T[]) => arr[Math.floor(r() * arr.length) % arr.length];

const GOALS: Record<Genre, string[]> = {
  drama: ['the old dance studio', "their father's workshop", 'the family house by the sea'],
  romance: ['the unsent letter', 'the song they wrote together', 'the promise at the lighthouse'],
  adventure: ['the lost map', 'the summit beacon', 'the hidden temple bell'],
  comedy: ['the wedding cake', "the neighbour's runaway goat", 'the talent-show trophy'],
  mystery: ['the missing key', 'the stopped clock', 'the photograph with no faces'],
  inspirational: ['the championship', 'the first solo performance', 'the marathon finish line'],
};

const LOCATION_NAMES: Record<LocationKind, string[]> = {
  'city-modern': ['Marine Drive', 'Neon Avenue', 'Skyline Plaza'],
  'city-historic': ['Old Fort Quarter', 'Heritage Lane', 'Lantern Bazaar'],
  village: ['Kesar Village', 'Riverside Hamlet', 'Mango Grove Village'],
  forest: ['Silverpine Forest', 'Whispering Woods', 'Monsoon Grove'],
  mountains: ['Himadri Pass', 'Cloud Ridge', 'Eagle Peak Trail'],
  beach: ['Coral Bay', 'Sunset Shore', 'Lighthouse Beach'],
  interior: ['The Studio Apartment', 'Grandmother’s Courtyard House', 'The Rehearsal Hall'],
  road: ['Coastal Highway', 'Desert Road', 'Ghat Road'],
};

const GENRE_LOCATIONS: Record<Genre, LocationKind[]> = {
  drama: ['interior', 'city-historic', 'beach', 'village'],
  romance: ['beach', 'city-modern', 'city-historic', 'interior'],
  adventure: ['forest', 'mountains', 'road', 'village'],
  comedy: ['village', 'interior', 'city-modern', 'beach'],
  mystery: ['city-historic', 'forest', 'interior', 'road'],
  inspirational: ['city-modern', 'mountains', 'interior', 'road'],
};

interface BeatDef {
  key: string;
  mood: Mood;
  activity: Activity;
  synopsis: string;
  action: string[];
  lines: [0 | 1, string][][];
}

type Activity = 'walk-and-talk' | 'sit-and-talk' | 'dance' | 'chase' | 'climb' | 'search' | 'stretch' | 'rest' | 'celebrate' | 'wait' | 'breathe';

const ACTIVITY_MOTIONS: Record<Activity, { motion: MotionMode; travel: boolean; partner?: MotionMode }> = {
  'walk-and-talk': { motion: 'walking', travel: true },
  'sit-and-talk': { motion: 'sitting', travel: false },
  dance: { motion: 'dancing', travel: false },
  chase: { motion: 'running', travel: true },
  climb: { motion: 'stairs', travel: true },
  search: { motion: 'bending', travel: false, partner: 'idle' },
  stretch: { motion: 'leaning', travel: false, partner: 'breathing' },
  rest: { motion: 'sleeping', travel: false, partner: 'sitting' },
  celebrate: { motion: 'jumping', travel: false, partner: 'dancing' },
  wait: { motion: 'idle', travel: false },
  breathe: { motion: 'breathing', travel: false, partner: 'idle' },
};

// Beat library. {A}/{B} = characters, {LOC} = location, {GOAL} = the story goal.
const BEATS: BeatDef[] = [
  {
    key: 'opening',
    mood: 'warm',
    activity: 'walk-and-talk',
    synopsis: '{A} and {B} walk through {LOC} at the start of an ordinary day.',
    action: ['Morning light spills across {LOC}.', '{A} walks with easy confidence; {B} keeps pace, smiling.'],
    lines: [
      [[0, 'Every morning this place feels brand new.'], [1, 'Only because you never look at it the same way twice.'], [0, 'Maybe today is the day something changes.']],
      [[1, 'You are up early.'], [0, 'I could not sleep. I kept thinking about {GOAL}.'], [1, 'Then let us walk until you can.']],
    ],
  },
  {
    key: 'setup',
    mood: 'warm',
    activity: 'sit-and-talk',
    synopsis: '{A} tells {B} about {GOAL} and what it means to them.',
    action: ['They settle down; the bustle of {LOC} fades behind them.'],
    lines: [
      [[0, 'Do you remember {GOAL}?'], [1, 'How could I forget? We were children.'], [0, 'I think it is time we found our way back to it.'], [1, 'Then we start today.']],
      [[1, 'You have that look again.'], [0, 'What look?'], [1, 'The one that means {GOAL} is on your mind.'], [0, 'It never really left.']],
    ],
  },
  {
    key: 'inciting',
    mood: 'mysterious',
    activity: 'search',
    synopsis: 'Something unexpected about {GOAL} surfaces at {LOC}.',
    action: ['{A} stops, bends down and picks up something half-hidden.', '{B} steps closer, curious.'],
    lines: [
      [[0, 'Wait. Look at this.'], [1, 'Where did that come from?'], [0, 'It is a clue. It has to be.']],
      [[1, 'That was not here yesterday.'], [0, 'Someone wants us to find {GOAL}.'], [1, 'Or wants us to stop looking.']],
    ],
  },
  {
    key: 'decision',
    mood: 'tense',
    activity: 'stretch',
    synopsis: '{A} decides to follow the trail, despite {B}’s doubts.',
    action: ['{A} stretches, restless; {B} watches, arms folded.'],
    lines: [
      [[1, 'This could go wrong in a hundred ways.'], [0, 'And right in one. I only need one.'], [1, 'Fine. But I am coming with you.']],
      [[0, 'I am going, with or without a plan.'], [1, 'You always say that.'], [0, 'And I am always right.'], [1, 'Mostly right.']],
    ],
  },
  {
    key: 'journey',
    mood: 'joyful',
    activity: 'chase',
    synopsis: 'The two race through {LOC}, energised by the search.',
    action: ['They break into a run, laughing, the wind tugging at their clothes.'],
    lines: [
      [[0, 'Come on, faster!'], [1, 'You said this would be a walk!'], [0, 'I lied!']],
      [[1, 'Which way now?'], [0, 'Follow the light!']],
    ],
  },
  {
    key: 'ascent',
    mood: 'tense',
    activity: 'climb',
    synopsis: 'They climb towards the heart of {LOC}.',
    action: ['Step after step, the climb grows steeper.', '{B} glances back at how far they have come.'],
    lines: [
      [[1, 'How many more steps?'], [0, 'Do not count them. Just climb.'], [1, 'Easy for you to say.']],
      [[0, 'Almost there.'], [1, 'You said that two hundred steps ago.']],
    ],
  },
  {
    key: 'midpoint',
    mood: 'joyful',
    activity: 'dance',
    synopsis: 'A moment of joy: {A} and {B} celebrate how far they have come.',
    action: ['Music drifts from somewhere nearby; {A} begins to dance and pulls {B} in.'],
    lines: [
      [[0, 'Dance with me.'], [1, 'Here? Now?'], [0, 'Where else? When else?'], [1, 'You are impossible.']],
      [[1, 'I have not danced in years.'], [0, 'Your feet remember. Trust them.']],
    ],
  },
  {
    key: 'setback',
    mood: 'melancholy',
    activity: 'breathe',
    synopsis: 'The trail goes cold; doubt settles over {A}.',
    action: ['Rain-grey light. {A} stands very still, breathing slowly.', '{B} waits, not knowing what to say.'],
    lines: [
      [[0, 'Maybe it was never real.'], [1, 'It was real to us. That counts.'], [0, 'Does it?'], [1, 'It is the only thing that counts.']],
      [[1, 'Talk to me.'], [0, 'I thought {GOAL} would fix everything.'], [1, 'Maybe it was never about fixing.']],
    ],
  },
  {
    key: 'night',
    mood: 'melancholy',
    activity: 'rest',
    synopsis: 'Night falls. {A} rests while {B} keeps watch and finds the missing piece.',
    action: ['The world is quiet. {A} sleeps; {B} sits nearby, thinking.'],
    lines: [
      [[1, 'Sleep. I will keep watch.'], [1, 'Wait... the pattern. It was in front of us the whole time.']],
      [[1, 'You were right all along.'], [1, 'Tomorrow, I will show you.']],
    ],
  },
  {
    key: 'climax',
    mood: 'tense',
    activity: 'walk-and-talk',
    synopsis: 'Together they reach {GOAL} and face what it really means.',
    action: ['They walk side by side towards the final answer.', 'Neither speaks for a long moment.'],
    lines: [
      [[0, 'Whatever we find, we find it together.'], [1, 'Together.'], [0, 'Then let us finish this.']],
      [[1, 'Are you afraid?'], [0, 'Terrified. Let us go anyway.']],
    ],
  },
  {
    key: 'triumph',
    mood: 'triumphant',
    activity: 'celebrate',
    synopsis: 'Triumph: {GOAL} is found, and with it, something better.',
    action: ['{A} leaps with joy; {B} laughs and dances.'],
    lines: [
      [[0, 'We did it!'], [1, 'You did it.'], [0, 'No. We did.']],
      [[1, 'I cannot believe it.'], [0, 'Believe it. We earned this.']],
    ],
  },
  {
    key: 'resolution',
    mood: 'warm',
    activity: 'sit-and-talk',
    synopsis: 'At rest at last, {A} and {B} look back on the journey.',
    action: ['Golden light. They sit, at peace.'],
    lines: [
      [[1, 'So, what now?'], [0, 'Now? Now we live the story we just found.'], [1, 'Sounds like a beginning.'], [0, 'It always was.']],
      [[0, 'Thank you for coming with me.'], [1, 'Thank you for asking.']],
    ],
  },
];

/** Beat order along the three-act structure. */
const ACT_BEATS: { act: string; beats: string[] }[] = [
  { act: 'Act I — Setup', beats: ['opening', 'setup', 'inciting', 'decision'] },
  { act: 'Act II — Confrontation', beats: ['journey', 'ascent', 'midpoint', 'setback', 'night'] },
  { act: 'Act III — Resolution', beats: ['climax', 'triumph', 'resolution'] },
];
const BEAT_SEQUENCE = ACT_BEATS.flatMap((a) => a.beats);

const MOOD_WEATHER: Record<Mood, Weather[]> = {
  warm: ['clear', 'clear', 'wind'],
  tense: ['wind', 'fog', 'rain'],
  joyful: ['clear', 'wind'],
  melancholy: ['rain', 'fog', 'snow'],
  mysterious: ['fog', 'clear', 'dust'],
  triumphant: ['clear', 'wind'],
};

const fill = (s: string, ctx: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k) => ctx[k] ?? k);

function timeForProgress(p: number, beat: string): TimeOfDay {
  if (beat === 'night') return 'night';
  if (beat === 'setback') return 'dusk';
  if (beat === 'resolution') return 'golden';
  if (p < 0.12) return 'dawn';
  if (p < 0.55) return 'day';
  if (p < 0.75) return 'golden';
  return 'dusk';
}

function festive(w: Wardrobe): Wardrobe {
  if (w.kind === 'saree') return { ...w, kind: 'lehenga' };
  return w;
}

export function buildCharacterBible(cast: string[], seed: number): CharacterBibleEntry[] {
  const r = rng(seed ^ 0x9e3779b9);
  const ids = cast.length ? cast : [CHARACTERS[0].id, CHARACTERS[2].id];
  const roles = ['Protagonist', 'Ally', 'Mentor', 'Rival', 'Friend', 'Stranger'];
  const personalities = ['determined and warm', 'witty and loyal', 'calm and observant', 'bold and restless', 'gentle and curious', 'quiet and wise'];
  let femaleVoices = 0;
  let maleVoices = 0;
  return ids.map((id, i) => {
    const spec = getCharacter(id);
    const feminine = spec.frame >= 0.5;
    const voiceId = feminine ? 'en_US-lessac-medium' : 'en_US-ryan-medium';
    const n = feminine ? femaleVoices++ : maleVoices++;
    const w: Wardrobe = { kind: spec.defaultClothing, primary: spec.primaryColor, accent: spec.accentColor };
    return {
      id: `char_${id}`,
      name: spec.name,
      role: roles[i] ?? 'Supporting',
      personality: personalities[(i + Math.floor(r() * 3)) % personalities.length],
      spec,
      fingerprint: characterFingerprint(spec),
      voice: { provider: 'piper', voiceId, rate: 0.95 + spec.energy * 0.12, pitch: [0, 2, -2, 3, -3][n % 5] },
      movement: { energy: spec.energy, walkRate: 0.9 + spec.energy * 0.2 },
      wardrobe: {},
      defaultWardrobe: w,
    };
  });
}

export function generateMovie(req: StoryRequest): MovieProject {
  const seed = req.seed ?? 1234;
  const r = rng(seed);
  const genre = req.genre;
  const goal = pick(r, GOALS[genre]);
  const characters = buildCharacterBible(req.cast, seed);
  const A = characters[0];
  const B = characters[1] ?? characters[0];

  // locations
  const kinds = req.locations && req.locations.length ? req.locations : GENRE_LOCATIONS[genre];
  const locations: LocationBibleEntry[] = kinds.map((k, i) => ({
    id: `loc_${i + 1}_${k}`,
    name: pick(r, LOCATION_NAMES[k]),
    kind: k,
    seed: Math.floor(r() * 1e9),
    description: `${k.replace('-', ' ')} set, persistent across every shot (seed-based).`,
  }));

  const sceneCount = Math.max(1, Math.round(req.duration / 26));
  const scenes: Scene[] = [];
  for (let s = 0; s < sceneCount; s++) {
    const p = sceneCount === 1 ? 0.5 : s / (sceneCount - 1);
    const beatKey = sceneCount === 1 ? 'midpoint' : BEAT_SEQUENCE[Math.min(BEAT_SEQUENCE.length - 1, Math.round(p * (BEAT_SEQUENCE.length - 1)))];
    const beat = BEATS.find((b) => b.key === beatKey)!;
    // locations persist for runs of scenes
    const loc = locations[Math.floor((s / Math.max(1, sceneCount)) * locations.length * 1.5) % locations.length];
    const ctx = { A: A.name, B: B.name, LOC: loc.name, GOAL: goal };
    const tod = timeForProgress(p, beatKey);
    const weather = loc.kind === 'interior' ? 'clear' : pick(r, MOOD_WEATHER[beat.mood]);
    const variant = beat.lines[Math.floor(r() * beat.lines.length)];
    const id = `sc_${String(s + 1).padStart(3, '0')}`;
    const interior = loc.kind === 'interior';
    const scene: Scene = {
      id,
      number: s + 1,
      heading: `${interior ? 'INT.' : 'EXT.'} ${loc.name.toUpperCase()} — ${tod.toUpperCase()}`,
      locationId: loc.id,
      timeOfDay: tod,
      weather,
      mood: beat.mood,
      beat: beatKey,
      synopsis: fill(beat.synopsis, ctx),
      characters: B === A ? [A.id] : [A.id, B.id],
      action: beat.action.map((a) => fill(a, ctx)),
      shots: [],
    };
    const lines = variant.map(([who, text]) => ({ characterId: who === 0 ? A.id : B.id, text: fill(text, ctx) }));
    scene.shots = planShots(scene, lines, ACTIVITY_MOTIONS[beat.activity], characters, seed + s * 101);
    scenes.push(scene);
    for (const c of characters) {
      c.wardrobe[id] = beatKey === 'triumph' || beatKey === 'midpoint' ? festive(c.defaultWardrobe) : c.defaultWardrobe;
    }
  }

  const title = req.title?.trim() || `${pick(r, ['The', 'A'])} ${pick(r, ['Search for', 'Road to', 'Song of', 'Light of', 'Secret of'])} ${goal.replace(/^the /, '').replace(/\b\w/g, (m) => m.toUpperCase())}`;
  const story: Story = {
    title,
    genre,
    logline: req.premise?.trim() || `When ${A.name} rediscovers ${goal}, ${A.name} and ${B.name} set out across ${locations.map((l) => l.name).slice(0, 3).join(', ')} to find what it really means.`,
    synopsis: scenes.map((s) => s.synopsis).join(' '),
    acts: ACT_BEATS.map((a) => ({
      name: a.act,
      summary: a.beats
        .map((b) => BEATS.find((x) => x.key === b)!.synopsis)
        .map((x) => fill(x, { A: A.name, B: B.name, LOC: locations[0].name, GOAL: goal }))
        .join(' '),
      beats: a.beats,
    })),
  };

  const project: MovieProject = {
    version: 1,
    id: `movie_${seed.toString(36)}_${Date.now().toString(36)}`,
    title,
    createdAt: new Date().toISOString(),
    generator: { kind: 'offline' },
    settings: { fps: 24, width: 1080, height: 2160, targetDuration: req.duration, codec: 'h264', seed, motionBlurSamples: 1, audioSampleRate: 48000 },
    story,
    characters,
    locations,
    scenes,
    music: { bpm: 90, key: 'D', mode: 'major', cues: [] },
  };
  fitToDuration(project, req.duration);
  project.music = buildMusic(project);
  return project;
}

export { ACTIVITY_MOTIONS, BEATS };
export type { Activity };
