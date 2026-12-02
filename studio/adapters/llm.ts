import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { planShots, fitToDuration, buildMusic } from '../../src/cinema/planner';
import { ACTIVITY_MOTIONS, BEATS } from '../../src/cinema/writer';
import type { MovieProject } from '../../src/cinema/types';

/**
 * Optional Claude writer. Keeps the offline structure (beats, locations, cast,
 * activities) and asks Claude to write the story, scene synopses, action
 * lines and dialogue, then re-plans coverage from the new dialogue.
 * Requires Anthropic credentials (ANTHROPIC_API_KEY or an `ant auth login`
 * profile); without them the offline writer's text is kept.
 */
const SceneText = z.object({
  id: z.string(),
  synopsis: z.string(),
  action: z.array(z.string()).min(1).max(4),
  dialogue: z
    .array(z.object({ speaker: z.string().describe('character id from the cast list'), text: z.string().max(160) }))
    .min(1)
    .max(6),
});
const StoryText = z.object({ title: z.string(), logline: z.string(), synopsis: z.string(), scenes: z.array(SceneText) });

export async function writeAnthropicStory(project: MovieProject, opts: { premise?: string } = {}): Promise<MovieProject> {
  const client = new Anthropic();
  const cast = project.characters.map((c) => `${c.id} (${c.name}, ${c.role}, ${c.personality})`).join('; ');
  const scenes = project.scenes.map((s) => ({ id: s.id, heading: s.heading, beat: s.beat, mood: s.mood, weather: s.weather, characters: s.characters, currentSynopsis: s.synopsis }));
  const prompt = [
    `Write a ${project.story.genre} short film for a vertical (9:18) 3D animated movie.`,
    opts.premise ? `Premise from the director: ${opts.premise}` : '',
    `Cast (use these ids as speakers): ${cast}.`,
    'Keep every scene id, heading, beat, mood and cast exactly as given; write family-friendly content.',
    'For each scene write a one-sentence synopsis, 1–3 short action lines and 2–5 lines of natural dialogue that fit the beat and mood.',
    `Scenes: ${JSON.stringify(scenes)}`,
  ]
    .filter(Boolean)
    .join('\n');
  const msg = await client.beta.messages.create({
    model: 'claude-opus-5-5',
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: z.toJSONSchema(StoryText) as Record<string, unknown> } },
    messages: [{ role: 'user', content: prompt }],
  } as unknown as Anthropic.Beta.Messages.MessageCreateParamsNonStreaming);
  if (msg.stop_reason === 'refusal') throw new Error('The story request was declined by the model; keeping the offline draft.');
  const text = msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  const story = StoryText.parse(JSON.parse(text));
  const out: MovieProject = structuredClone(project);
  out.title = story.title;
  out.story = { ...out.story, title: story.title, logline: story.logline, synopsis: story.synopsis };
  out.generator = { kind: 'anthropic', model: msg.model };
  for (const st of story.scenes) {
    const sc = out.scenes.find((s) => s.id === st.id);
    if (!sc) continue;
    sc.synopsis = st.synopsis;
    sc.action = st.action;
    const lines = st.dialogue.filter((d) => sc.characters.includes(d.speaker)).map((d) => ({ characterId: d.speaker, text: d.text }));
    if (!lines.length) continue;
    const beat = BEATS.find((b) => b.key === sc.beat)!;
    sc.shots = planShots(sc, lines, ACTIVITY_MOTIONS[beat.activity], out.characters, out.settings.seed + sc.number * 101);
  }
  fitToDuration(out, out.settings.targetDuration);
  out.music = buildMusic(out);
  return out;
}
