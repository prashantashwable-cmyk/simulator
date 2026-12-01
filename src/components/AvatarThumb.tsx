import type { CharacterSpec, ClothingPreset } from '../engine/types';

/**
 * Lightweight vector portrait generated from the character spec (skin tone,
 * hair style/colour, outfit colours) – used for selection cards. The live 3D
 * preview is shown alongside in the viewport.
 */
export function AvatarThumb({ spec, outfit, size = 64, className }: { spec: CharacterSpec; outfit?: ClothingPreset; size?: number; className?: string }) {
  const o = outfit ?? spec.defaultClothing;
  const shoulders = 18 + (1 - spec.frame) * 6 + spec.build * 3;
  const hair = spec.hairColor;
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} className={className} role="img" aria-label={`${spec.name} portrait`}>
      <defs>
        <radialGradient id={`bg-${spec.id}`} cx="50%" cy="35%" r="70%">
          <stop offset="0%" stopColor="#3d1658" />
          <stop offset="100%" stopColor="#0b0614" />
        </radialGradient>
        <linearGradient id={`cloth-${spec.id}-${o}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={spec.primaryColor} />
          <stop offset="100%" stopColor="#000" stopOpacity="0.6" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="12" fill={`url(#bg-${spec.id})`} />
      {(spec.hairStyle === 'braid' || spec.hairStyle === 'ponytail') && <path d="M38 22 q10 10 4 30" stroke={hair} strokeWidth="6" fill="none" strokeLinecap="round" />}
      {spec.hairStyle === 'bob' && <path d="M19 26 q13 -22 26 0 v10 h-26 z" fill={hair} />}
      {/* shoulders / outfit */}
      <path d={`M${32 - shoulders} 64 q2 -16 ${shoulders} -18 q${shoulders - 2} 2 ${shoulders} 18 z`} fill={`url(#cloth-${spec.id}-${o})`} />
      {o === 'saree' && <path d={`M${32 + shoulders - 6} 50 L${32 - 8} 64 h8 L${32 + shoulders} 54 z`} fill={spec.accentColor} opacity="0.9" />}
      {o === 'sportswear' && <path d={`M${32 - shoulders + 4} 58 h${2 * shoulders - 8}`} stroke={spec.accentColor} strokeWidth="2" />}
      {o === 'dress' && <path d="M24 50 q8 6 16 0" stroke={spec.accentColor} strokeWidth="1.5" fill="none" />}
      {/* neck + head */}
      <rect x="28.5" y="38" width="7" height="9" rx="3" fill={spec.skinTone} />
      <ellipse cx="32" cy="28" rx="10" ry="12" fill={spec.skinTone} />
      <path d="M21.5 27 q1 -14 10.5 -14 q9.5 0 10.5 14 q-3 -7 -10.5 -8 q-7.5 1 -10.5 8 z" fill={hair} />
      {spec.hairStyle === 'bun' && <circle cx="32" cy="13" r="5" fill={hair} />}
      <ellipse cx="28.3" cy="29" rx="1.3" ry="1" fill="#1b0f0a" />
      <ellipse cx="35.7" cy="29" rx="1.3" ry="1" fill="#1b0f0a" />
      <path d="M29.5 34.5 q2.5 1.6 5 0" stroke="#7a2638" strokeWidth="1.2" fill="none" strokeLinecap="round" />
      {(o === 'saree' || o === 'lehenga') && <circle cx="32" cy="23.5" r="0.9" fill="#c2185b" />}
    </svg>
  );
}
