import fs from 'node:fs';
import { run, toolPaths } from '../tools';
import type { MovieProject } from '../../src/cinema/types';
import type { ProjectDir } from '../pipeline/project';

/**
 * Colour management: bakes a show "look" (ASC CDL) into a 33³ .cube LUT using
 * OpenColorIO's CDLTransform, applied in the final encode (FFmpeg lut3d).
 * Output is tagged Rec.709 / BT.709 throughout. Returns null when PyOpenColorIO
 * is unavailable (the edit then runs without a look LUT).
 */
const LOOKS: Record<string, { slope: number[]; offset: number[]; power: number[]; sat: number }> = {
  drama: { slope: [1.02, 1.0, 0.97], offset: [0.005, 0.0, -0.005], power: [1.02, 1.02, 1.04], sat: 0.92 },
  romance: { slope: [1.05, 1.0, 0.95], offset: [0.01, 0.004, 0.0], power: [0.98, 1.0, 1.02], sat: 1.05 },
  adventure: { slope: [1.06, 1.0, 0.94], offset: [0.0, -0.002, 0.01], power: [1.0, 1.0, 0.98], sat: 1.1 },
  comedy: { slope: [1.03, 1.02, 0.98], offset: [0.01, 0.01, 0.0], power: [0.97, 0.98, 1.0], sat: 1.12 },
  mystery: { slope: [0.95, 1.0, 1.06], offset: [-0.005, 0.0, 0.01], power: [1.05, 1.03, 1.0], sat: 0.85 },
  inspirational: { slope: [1.04, 1.02, 0.98], offset: [0.005, 0.005, 0.0], power: [0.98, 0.98, 1.0], sat: 1.06 },
};

export async function bakeLookLut(pd: ProjectDir, p: MovieProject): Promise<string | null> {
  const py = toolPaths().python;
  if (!py) return null;
  const look = LOOKS[p.story.genre] ?? LOOKS.drama;
  const out = pd.p('edit', `look_${p.story.genre}.cube`);
  pd.ensure('edit');
  const script = `
import sys, json, PyOpenColorIO as OCIO
l = json.loads(sys.argv[1])
cfg = OCIO.Config.CreateRaw()
cdl = OCIO.CDLTransform()
cdl.setSlope(l["slope"]); cdl.setOffset(l["offset"]); cdl.setPower(l["power"]); cdl.setSat(l["sat"])
cpu = cfg.getProcessor(cdl).getDefaultCPUProcessor()
N = 33
lines = ["TITLE \\"AIEC look (OCIO CDL)\\"", "LUT_3D_SIZE %d" % N, "DOMAIN_MIN 0 0 0", "DOMAIN_MAX 1 1 1"]
for b in range(N):
    for g in range(N):
        for r in range(N):
            v = cpu.applyRGB([r/(N-1), g/(N-1), b/(N-1)])
            lines.append("%.6f %.6f %.6f" % tuple(min(1.0, max(0.0, x)) for x in v))
open(sys.argv[2], "w").write("\\n".join(lines) + "\\n")
print(OCIO.__version__)
`;
  const r = await run(py, ['-c', script, JSON.stringify(look), out], { allowFail: true });
  if (r.code !== 0 || !fs.existsSync(out)) return null;
  return out;
}
