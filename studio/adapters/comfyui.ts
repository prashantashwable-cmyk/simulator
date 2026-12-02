/**
 * ComfyUI adapter (optional AI department): queues Wan 2.2 or LTX-2 workflows
 * on a user-provided ComfyUI server (COMFYUI_URL) and downloads the results.
 * AI clips are saved as *previews/stylisation references* next to the real 3D
 * renders; they never replace rendered shots automatically.
 *
 * The workflow templates target ComfyUI's API format; node class names follow
 * ComfyUI core at the time of writing — check them against your install
 * (custom node packs and model filenames vary).
 */
export interface ComfyOutputFile {
  filename: string;
  subfolder: string;
  type: string;
}

export class ComfyClient {
  constructor(readonly baseUrl = process.env.COMFYUI_URL ?? '') {
    if (!baseUrl) throw new Error('COMFYUI_URL is not set — ComfyUI integration unavailable');
  }

  async queue(workflow: Record<string, unknown>, clientId = 'aiec-studio'): Promise<string> {
    const r = await fetch(`${this.baseUrl}/prompt`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: workflow, client_id: clientId }) });
    if (!r.ok) throw new Error(`ComfyUI rejected the workflow: ${r.status} ${await r.text()}`);
    return ((await r.json()) as { prompt_id: string }).prompt_id;
  }

  async wait(promptId: string, timeoutMs = 30 * 60 * 1000, pollMs = 2000): Promise<ComfyOutputFile[]> {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      const r = await fetch(`${this.baseUrl}/history/${promptId}`);
      if (r.ok) {
        const h = (await r.json()) as Record<string, { outputs?: Record<string, Record<string, ComfyOutputFile[]>>; status?: { status_str?: string } }>;
        const entry = h[promptId];
        if (entry?.status?.status_str === 'error') throw new Error('ComfyUI workflow failed');
        if (entry?.outputs) {
          const files = Object.values(entry.outputs).flatMap((o) => Object.values(o).flat()).filter((f): f is ComfyOutputFile => !!f && typeof f === 'object' && 'filename' in f);
          if (files.length) return files;
        }
      }
      await new Promise((res) => setTimeout(res, pollMs));
    }
    throw new Error('Timed out waiting for ComfyUI');
  }

  async download(f: ComfyOutputFile): Promise<Buffer> {
    const q = new URLSearchParams({ filename: f.filename, subfolder: f.subfolder, type: f.type });
    const r = await fetch(`${this.baseUrl}/view?${q}`);
    if (!r.ok) throw new Error(`download failed: ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  }

  async uploadImage(png: Buffer, name: string): Promise<string> {
    const fd = new FormData();
    fd.append('image', new Blob([new Uint8Array(png)], { type: 'image/png' }), name);
    fd.append('overwrite', 'true');
    const r = await fetch(`${this.baseUrl}/upload/image`, { method: 'POST', body: fd });
    if (!r.ok) throw new Error(`upload failed: ${r.status}`);
    return ((await r.json()) as { name: string }).name;
  }
}

export interface VideoJob {
  prompt: string;
  negative?: string;
  /** uploaded input image name (image-to-video), e.g. a rendered storyboard frame */
  image?: string;
  width: number;
  height: number;
  frames: number;
  fps: number;
  seed: number;
}

/** Wan 2.2 TI2V-5B (text/image → video) API-format workflow template. */
export function wan22Workflow(j: VideoJob) {
  return {
    '1': { class_type: 'UNETLoader', inputs: { unet_name: 'wan2.2_ti2v_5B_fp16.safetensors', weight_dtype: 'default' } },
    '2': { class_type: 'CLIPLoader', inputs: { clip_name: 'umt5_xxl_fp8_e4m3fn_scaled.safetensors', type: 'wan', device: 'default' } },
    '3': { class_type: 'VAELoader', inputs: { vae_name: 'wan2.2_vae.safetensors' } },
    '4': { class_type: 'CLIPTextEncode', inputs: { text: j.prompt, clip: ['2', 0] } },
    '5': { class_type: 'CLIPTextEncode', inputs: { text: j.negative ?? 'blurry, distorted anatomy, extra limbs, text, watermark', clip: ['2', 0] } },
    ...(j.image ? { '6': { class_type: 'LoadImage', inputs: { image: j.image } } } : {}),
    '7': { class_type: 'Wan22ImageToVideoLatent', inputs: { vae: ['3', 0], width: j.width, height: j.height, length: j.frames, batch_size: 1, ...(j.image ? { start_image: ['6', 0] } : {}) } },
    '8': { class_type: 'KSampler', inputs: { model: ['1', 0], positive: ['4', 0], negative: ['5', 0], latent_image: ['7', 0], seed: j.seed, steps: 20, cfg: 5, sampler_name: 'uni_pc', scheduler: 'simple', denoise: 1 } },
    '9': { class_type: 'VAEDecode', inputs: { samples: ['8', 0], vae: ['3', 0] } },
    '10': { class_type: 'CreateVideo', inputs: { images: ['9', 0], fps: j.fps } },
    '11': { class_type: 'SaveVideo', inputs: { video: ['10', 0], filename_prefix: 'aiec/wan22', format: 'mp4', codec: 'h264' } },
  };
}

/** LTX-2 (audio + video) API-format workflow template. */
export function ltx2Workflow(j: VideoJob) {
  return {
    '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'ltx-2-19b-dev.safetensors' } },
    '2': { class_type: 'CLIPTextEncode', inputs: { text: j.prompt, clip: ['1', 1] } },
    '3': { class_type: 'CLIPTextEncode', inputs: { text: j.negative ?? 'low quality, distorted', clip: ['1', 1] } },
    '4': { class_type: 'LTXVConditioning', inputs: { positive: ['2', 0], negative: ['3', 0], frame_rate: j.fps } },
    '5': { class_type: 'EmptyLTXVLatentVideo', inputs: { width: j.width, height: j.height, length: j.frames, batch_size: 1 } },
    '6': { class_type: 'KSampler', inputs: { model: ['1', 0], positive: ['4', 0], negative: ['4', 1], latent_image: ['5', 0], seed: j.seed, steps: 30, cfg: 3, sampler_name: 'euler', scheduler: 'simple', denoise: 1 } },
    '7': { class_type: 'VAEDecode', inputs: { samples: ['6', 0], vae: ['1', 2] } },
    '8': { class_type: 'CreateVideo', inputs: { images: ['7', 0], fps: j.fps } },
    '9': { class_type: 'SaveVideo', inputs: { video: ['8', 0], filename_prefix: 'aiec/ltx2', format: 'mp4', codec: 'h264' } },
  };
}
