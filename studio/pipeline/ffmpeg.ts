import { run, toolPaths } from '../tools';

export function ffmpegBin() {
  const p = toolPaths().ffmpeg;
  if (!p) throw new Error('FFmpeg not found. Install it (apt install ffmpeg / brew install ffmpeg) or set AIEC_FFMPEG.');
  return p;
}
export function ffprobeBin() {
  const p = toolPaths().ffprobe;
  if (!p) throw new Error('ffprobe not found (ships with FFmpeg).');
  return p;
}

export async function ffmpeg(args: string[], allowFail = false) {
  return run(ffmpegBin(), ['-hide_banner', '-y', ...args], { allowFail });
}

export interface ProbeInfo {
  duration: number;
  width: number;
  height: number;
  fps: number;
  vcodec: string;
  pixFmt: string;
  frames: number;
  audioRate: number;
  audioChannels: number;
  acodec: string;
  subtitleStreams: number;
  formatName: string;
  bitRate: number;
  colorPrimaries: string;
}

export async function probe(file: string, countFrames = false): Promise<ProbeInfo> {
  const args = ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams'];
  if (countFrames) args.push('-count_packets');
  const r = await run(ffprobeBin(), [...args, file]);
  const j = JSON.parse(r.stdout);
  const v = j.streams.find((s: { codec_type: string }) => s.codec_type === 'video') ?? {};
  const a = j.streams.find((s: { codec_type: string }) => s.codec_type === 'audio') ?? {};
  const [n, d] = String(v.r_frame_rate ?? '0/1').split('/').map(Number);
  return {
    duration: Number(j.format?.duration ?? v.duration ?? 0),
    width: v.width ?? 0,
    height: v.height ?? 0,
    fps: d ? n / d : 0,
    vcodec: v.codec_name ?? '',
    pixFmt: v.pix_fmt ?? '',
    frames: Number(v.nb_read_packets ?? v.nb_frames ?? 0),
    audioRate: Number(a.sample_rate ?? 0),
    audioChannels: Number(a.channels ?? 0),
    acodec: a.codec_name ?? '',
    subtitleStreams: j.streams.filter((s: { codec_type: string }) => s.codec_type === 'subtitle').length,
    formatName: j.format?.format_name ?? '',
    bitRate: Number(j.format?.bit_rate ?? 0),
    colorPrimaries: v.color_primaries ?? '',
  };
}
