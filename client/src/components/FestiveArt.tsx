import React from 'react';

export function SnowflakeIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" className={className} aria-hidden="true">
      <path d="M12 2v20M2 12h20M4.93 4.93l14.14 14.14M19.07 4.93L4.93 19.07" />
      <path d="M10 4l2 2 2-2M10 20l2-2 2 2M4 10l2 2-2 2M20 10l-2 2 2 2" />
    </svg>
  );
}

const SNOWFLAKES = [
  { left: '4%', size: 14, dur: 15, delay: -3, op: 0.25 },
  { left: '11%', size: 10, dur: 19, delay: -11, op: 0.18 },
  { left: '17%', size: 18, dur: 14, delay: -7, op: 0.30 },
  { left: '23%', size: 12, dur: 21, delay: -15, op: 0.20 },
  { left: '29%', size: 16, dur: 17, delay: -5, op: 0.28 },
  { left: '36%', size: 11, dur: 23, delay: -18, op: 0.16 },
  { left: '42%', size: 19, dur: 16, delay: -9, op: 0.32 },
  { left: '49%', size: 13, dur: 20, delay: -2, op: 0.22 },
  { left: '56%', size: 15, dur: 18, delay: -13, op: 0.24 },
  { left: '62%', size: 11, dur: 22, delay: -6, op: 0.17 },
  { left: '68%', size: 20, dur: 15, delay: -16, op: 0.34 },
  { left: '74%', size: 12, dur: 19, delay: -8, op: 0.20 },
  { left: '80%', size: 17, dur: 16, delay: -12, op: 0.28 },
  { left: '86%', size: 14, dur: 21, delay: -4, op: 0.22 },
  { left: '92%', size: 16, dur: 14, delay: -10, op: 0.30 },
  { left: '96%', size: 10, dur: 24, delay: -17, op: 0.16 },
];

export function HeroSnowfall() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden z-0" aria-hidden="true">
      {SNOWFLAKES.map((sf, idx) => (
        <div
          key={idx}
          className="absolute top-0 animate-fh-snowfall text-[#FFF4DF]"
          style={{
            left: sf.left,
            width: sf.size,
            height: sf.size,
            opacity: sf.op,
            animationDuration: `${sf.dur}s`,
            animationDelay: `${sf.delay}s`,
          }}
        >
          <SnowflakeIcon className="w-full h-full" />
        </div>
      ))}
    </div>
  );
}

/** Properly proportioned leaping Christmas reindeer silhouette inspired by the FULL HOUSE poster */
export function ReindeerSilhouette({ className = 'w-56 h-40' }: { className?: string }) {
  return (
    <svg viewBox="0 0 280 200" fill="none" className={className} aria-hidden="true">
      {/* Antlers (curved main beams + distinct tines) */}
      <path
        d="M196 50 C192 34, 198 18, 210 10 M198 31 C206 27, 213 28, 218 32 M195 22 C188 18, 182 19, 178 24"
        stroke="currentColor"
        strokeWidth="4.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M185 52 C178 37, 175 22, 182 11 M180 35 C171 33, 165 36, 162 41 M178 24 C172 19, 166 19, 161 23"
        stroke="currentColor"
        strokeWidth="3.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Complete Reindeer Body: Head, Ear, Snout, Arched Neck, Torso, Tail, and All 4 Leaping Legs */}
      <path
        d="
          M182 55
          C187 49, 198 48, 206 53
          C214 57, 224 59, 232 58
          C237 58, 239 63, 234 67
          C227 71, 216 72, 207 71
          C199 77, 193 90, 190 103
          C198 108, 212 117, 226 122
          C232 124, 237 121, 240 125
          C242 128, 236 132, 229 131
          C213 128, 196 121, 184 114
          C188 126, 197 139, 208 148
          C212 151, 211 156, 206 155
          C194 152, 180 137, 171 120
          C154 127, 128 130, 104 126
          C92 142, 74 158, 54 170
          C49 173, 45 168, 50 163
          C68 149, 82 136, 92 121
          C78 131, 56 142, 32 149
          C26 150, 24 144, 30 141
          C54 132, 74 119, 88 106
          C78 102, 72 95, 71 86
          C65 86, 59 83, 57 78
          C63 75, 70 76, 75 79
          C87 72, 114 78, 146 77
          C160 76, 171 67, 177 57
          C173 53, 170 48, 172 44
          C177 45, 181 49, 182 55
          Z
        "
        fill="currentColor"
      />
    </svg>
  );
}

export function TreeSilhouette({ className = 'w-10 h-12' }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 60" fill="none" className={className} aria-hidden="true">
      <path d="M24 4L12 22h7L9 38h8L6 52h36L31 38h8L29 22h7L24 4z" fill="currentColor" />
      <rect x="21" y="52" width="6" height="6" rx="1" fill="#D9AE39" />
    </svg>
  );
}

/** Cute SVG Snowman with Scarf, Top Hat & Cozy Details for Boundary Scene */
export function SnowmanIllustration({ className = 'w-16 h-20' }: { className?: string }) {
  return (
    <svg viewBox="0 0 90 105" fill="none" className={className} aria-hidden="true">
      {/* Subtle ground shadow */}
      <ellipse cx="45" cy="99" rx="26" ry="4" fill="#D7C8A8" opacity="0.55" />

      {/* Stick Arms */}
      <path d="M23 58 L6 46 M12 50 L8 42" stroke="#6B4F35" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M67 58 L84 46 M78 50 L82 42" stroke="#6B4F35" strokeWidth="2.6" strokeLinecap="round" />

      {/* Lower Body */}
      <circle cx="45" cy="76" r="22" fill="#FFFFFF" stroke="#003A48" strokeWidth="1.8" />
      {/* Middle Torso */}
      <circle cx="45" cy="52" r="16" fill="#FFFFFF" stroke="#003A48" strokeWidth="1.8" />
      {/* Coal Buttons */}
      <circle cx="45" cy="56" r="2" fill="#003A48" />
      <circle cx="45" cy="66" r="2" fill="#003A48" />
      <circle cx="45" cy="76" r="2" fill="#003A48" />

      {/* Head */}
      <circle cx="45" cy="30" r="12" fill="#FFFFFF" stroke="#003A48" strokeWidth="1.8" />
      {/* Eyes */}
      <circle cx="41" cy="27" r="1.5" fill="#003A48" />
      <circle cx="49" cy="27" r="1.5" fill="#003A48" />
      {/* Carrot Nose */}
      <path d="M45 29 L55 31 L45 33 Z" fill="#E87A24" />
      {/* Smile */}
      <path d="M40 34 Q45 37 50 34" stroke="#003A48" strokeWidth="1.4" strokeLinecap="round" />

      {/* Deep Teal & Gold Scarf */}
      <rect x="33" y="38" width="24" height="6" rx="3" fill="#004B59" />
      <path d="M49 42 L56 57 L48 59 L44 43 Z" fill="#004B59" />
      <rect x="35" y="40" width="20" height="2" rx="1" fill="#D9AE39" />

      {/* Festive Top Hat */}
      <rect x="30" y="18" width="30" height="4" rx="2" fill="#17364C" />
      <rect x="35" y="6" width="20" height="13" rx="2" fill="#17364C" />
      <rect x="35" y="15" width="20" height="3" fill="#D9AE39" />
    </svg>
  );
}

/** Refined illustrated Santa Claus, Sleigh, Wrapped Gifts, and Proper Reindeer anchored on LEFT hero boundary */
export function SantaSleighScene({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 380 128"
      fill="none"
      className={`animate-fh-sleigh ${className}`}
      aria-hidden="true"
      data-testid="santa-sleigh-scene"
    >
      {/* Soft snow mounds directly under the sleigh and gifts */}
      <ellipse cx="155" cy="119" rx="145" ry="7" fill="#E9DEC4" opacity="0.7" />

      {/* Wrapped Christmas Gifts sitting beside sleigh on snowy left bank */}
      <g>
        <rect x="16" y="96" width="24" height="20" rx="2.5" fill="#B4232C" stroke="#003A48" strokeWidth="1.5" />
        <rect x="26" y="96" width="4" height="20" fill="#D9AE39" />
        <rect x="14" y="92" width="28" height="6" rx="1.5" fill="#C92E38" stroke="#003A48" strokeWidth="1.4" />
        <path d="M28 92 C24 87, 20 89, 23 92 M28 92 C32 87, 36 89, 33 92" stroke="#D9AE39" strokeWidth="1.8" strokeLinecap="round" />

        <rect x="44" y="101" width="20" height="15" rx="2" fill="#2E6F5E" stroke="#003A48" strokeWidth="1.4" />
        <rect x="52" y="101" width="4" height="15" fill="#D9AE39" />
        <rect x="42" y="98" width="24" height="4.5" rx="1.2" fill="#378571" stroke="#003A48" strokeWidth="1.3" />
      </g>

      {/* Ornate Sleigh & Gold Runners */}
      <g transform="translate(0, 8)">
        <path
          d="M72 108 C65 108, 60 103, 64 98 C66 96, 69 98, 68 101 C67 104, 72 104, 80 104 L174 104 C184 104, 192 98, 196 90 C198 86, 203 87, 201 92 C196 102, 187 108, 174 108 Z"
          fill="#D9AE39"
          stroke="#002D38"
          strokeWidth="1.3"
        />
        <line x1="94" y1="92" x2="94" y2="104" stroke="#D9AE39" strokeWidth="3.2" strokeLinecap="round" />
        <line x1="158" y1="92" x2="158" y2="104" stroke="#D9AE39" strokeWidth="3.2" strokeLinecap="round" />

        {/* Gift Sack & Presents Loaded Inside Rear Sleigh */}
        <ellipse cx="96" cy="70" rx="17" ry="15" fill="#8C1D24" stroke="#002D38" strokeWidth="1.4" />
        <rect x="78" y="59" width="14" height="13" rx="1.5" fill="#D9AE39" stroke="#002D38" strokeWidth="1.2" />
        <rect x="83.5" y="59" width="3" height="13" fill="#B4232C" />
        <rect x="94" y="55" width="13" height="14" rx="1.5" fill="#2E6F5E" stroke="#002D38" strokeWidth="1.2" />
        <rect x="99" y="55" width="3" height="14" fill="#FFF4DF" />

        {/* Santa Claus Seated in Sleigh */}
        <path d="M116 66 C116 55, 138 55, 142 66 L144 82 L114 82 Z" fill="#C92A35" stroke="#002D38" strokeWidth="1.4" />
        <rect x="115" y="73" width="28" height="4" fill="#17364C" />
        <rect x="126" y="72.5" width="6" height="5" rx="0.8" fill="#D9AE39" />
        <path d="M138 64 L154 67" stroke="#C92A35" strokeWidth="5.5" strokeLinecap="round" />
        <circle cx="155" cy="67" r="2.8" fill="#FFF4DF" stroke="#002D38" strokeWidth="1" />
        <circle cx="129" cy="49" r="8.2" fill="#FCE0C8" stroke="#002D38" strokeWidth="1.3" />
        <path d="M121 50 C121 60, 127 64, 131 64 C135 64, 139 59, 138 50 C134 52, 125 52, 121 50 Z" fill="#FFFFFF" stroke="#002D38" strokeWidth="1.1" />
        <circle cx="132.5" cy="47.5" r="1.1" fill="#17364C" />
        <path d="M121 44 C122 35, 131 32, 139 39 L136 45 Z" fill="#C92A35" stroke="#002D38" strokeWidth="1.2" />
        <path d="M122 39 C117 38, 114 41, 116 44" stroke="#C92A35" strokeWidth="4.2" strokeLinecap="round" />
        <circle cx="115" cy="44" r="3" fill="#FFFFFF" stroke="#002D38" strokeWidth="1" />
        <rect x="120" y="42.5" width="18" height="4" rx="2" fill="#FFFFFF" stroke="#002D38" strokeWidth="1" />

        {/* Sleigh Body Shell */}
        <path
          d="M74 68 C74 86, 86 94, 108 94 L164 94 C180 94, 189 82, 185 68 C178 68, 174 75, 166 77 C154 80, 146 72, 136 72 C122 72, 114 79, 98 76 C87 74, 83 66, 74 68 Z"
          fill="#004B59"
          stroke="#D9AE39"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <path d="M98 85 C115 89, 146 89, 166 84" stroke="#D9AE39" strokeWidth="1.6" strokeLinecap="round" opacity="0.85" />
      </g>

      {/* Reins & Harness Trace connecting Sleigh to Reindeer */}
      <path d="M156 75 C196 76, 248 58, 294 42" stroke="#D9AE39" strokeWidth="1.4" strokeDasharray="3 1.5" />
      <path d="M180 86 C214 84, 248 76, 278 64" stroke="#D9AE39" strokeWidth="1.4" opacity="0.85" />

      {/* Graceful Leaping Reindeer with Upright Neck, Slender Bent Legs, Hooves, Ear & Tined Antlers */}
      <g transform="translate(232, 10)">
        {/* Back Pair of Branching Antlers (slightly darker depth tone) */}
        <path
          d="M52 24 C49 14, 43 7, 36 4 M47 14 C51 11, 55 11, 58 13 M44 9 C45 5, 47 3, 50 2"
          stroke="#B88B1E"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Far Foreleg & Far Hindleg (behind torso for natural stride depth) */}
        <path
          d="M42 61 L51 74 L44 88"
          stroke="#59351C"
          strokeWidth="4.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M12 63 L-1 79 L-14 89"
          stroke="#59351C"
          strokeWidth="4.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Main Deer Silhouette: Slim Tapered Torso, Upright Curved Neck, Pointed Ear & Tapered Muzzle */}
        <path
          d="
            M 12 52
            C 20 53, 30 52, 37 49
            C 42 44, 46 34, 48 26
            C 44 23, 41 19, 43 17
            C 46 18, 49 20, 51 22
            C 55 21, 59 22, 62 24
            C 66 25, 71 26, 74 28
            C 75 31, 72 34, 67 34
            C 63 34, 59 33, 56 35
            C 54 43, 52 52, 48 59
            C 46 66, 39 70, 30 70
            C 21 70, 14 68, 7 66
            C 4 65, 2 61, 4 56
            C 2 53, 0 49, 2 47
            C 6 47, 9 50, 12 52
            Z
          "
          fill="#7A4B2A"
          stroke="#002D38"
          strokeWidth="1.3"
          strokeLinejoin="round"
        />

        {/* Cream Chest Ruff & Belly Highlight */}
        <path
          d="M46 43 C50 47, 50 56, 45 62 C41 59, 42 49, 46 43 Z"
          fill="#FFF4DF"
          opacity="0.9"
        />
        {/* Cute White Tail Underside */}
        <path d="M4 53 C1 50, 1 48, 3 47 C6 48, 8 51, 7 54 Z" fill="#FFF4DF" opacity="0.85" />

        {/* Near Foreleg (High Gallop Lift with Knee & Hoof) */}
        <path
          d="M41 62 L57 62 L69 75"
          stroke="#7A4B2A"
          strokeWidth="4.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="70" cy="76" r="2.2" fill="#17364C" />

        {/* Near Hindleg (Extended Gallop Push with Hock & Hoof) */}
        <path
          d="M11 61 L-2 78 L-16 93"
          stroke="#7A4B2A"
          strokeWidth="4.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="-17" cy="94" r="2.3" fill="#17364C" />

        {/* Far Fore/Hind Hooves */}
        <circle cx="44" cy="89" r="2" fill="#17364C" />
        <circle cx="-15" cy="90" r="2" fill="#17364C" />

        {/* Front Golden Antler Beam + Tines */}
        <path
          d="M54 22 C54 12, 60 5, 68 3 M56 14 C62 12, 66 13, 69 16 M55 9 C51 6, 48 6, 45 8"
          stroke="#D9AE39"
          strokeWidth="2.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Collar Strap, Gold Bell, Bright Eye & Rudolph Red Nose */}
        <path d="M43 39 L53 45" stroke="#B4232C" strokeWidth="3.5" strokeLinecap="round" />
        <circle cx="51" cy="47.5" r="2.6" fill="#D9AE39" stroke="#002D38" strokeWidth="0.8" />
        <circle cx="58.5" cy="26.5" r="1.2" fill="#002D38" />
        <circle cx="73.5" cy="28.5" r="2.4" fill="#C92A35" stroke="#002D38" strokeWidth="0.7" />
      </g>

      {/* Small Sparkling Gold Stars above Sleigh */}
      <circle cx="52" cy="42" r="1.8" fill="#D9AE39" opacity="0.85" />
      <circle cx="176" cy="46" r="1.6" fill="#D9AE39" opacity="0.8" />
      <circle cx="315" cy="26" r="2" fill="#FFF4DF" opacity="0.75" />
    </svg>
  );
}

export function GoldStarAccent({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M12 2l2.1 6.7L21 11l-6.9 2.3L12 20l-2.1-6.7L3 11l6.9-2.3L12 2z" />
    </svg>
  );
}

/** Full-width winter snowbank with Santa+Sleigh+Gifts on the LEFT and Snowman+Pine on the RIGHT */
export function WinterBoundaryScene() {
  return (
    <div className="relative w-full overflow-hidden select-none pointer-events-none pt-16 sm:pt-20" aria-hidden="true">
      {/* Snowbank drift curve transitioning cleanly into #FFF4DF */}
      <svg viewBox="0 0 1440 48" preserveAspectRatio="none" className="block w-full h-7 sm:h-10">
        <path
          d="M0,26 C220,42 440,12 710,24 C980,36 1180,10 1440,22 L1440,48 L0,48 Z"
          fill="#FFF4DF"
        />
      </svg>

      {/* Left Boundary Composition: Santa Claus, Sleigh, Gifts & Lead Reindeer */}
      <div className="max-w-6xl mx-auto px-2 sm:px-4 relative">
        <div className="absolute left-0 sm:left-3 bottom-1">
          <SantaSleighScene className="w-44 h-16 sm:w-64 sm:h-22 md:w-76 md:h-26" />
        </div>

        {/* Right Boundary Composition: Compact Snowman + Pine Trees + Gift Accent */}
        <div className="absolute right-1 sm:right-5 bottom-1 flex items-end gap-1 sm:gap-2">
          <svg viewBox="0 0 28 28" className="w-4 h-4 sm:w-6 sm:h-6 mb-1" fill="none">
            <rect x="3" y="9" width="22" height="17" rx="2" fill="#D9AE39" stroke="#003A48" strokeWidth="1.4" />
            <rect x="12" y="9" width="4" height="17" fill="#B4232C" />
            <rect x="2" y="6" width="24" height="5" rx="1.5" fill="#E6C35A" stroke="#003A48" strokeWidth="1.4" />
          </svg>
          <TreeSilhouette className="w-5 h-7 sm:w-8 sm:h-10 text-[#2E6F5E]" />
          <SnowmanIllustration className="w-10 h-12 sm:w-16 sm:h-20" />
          <TreeSilhouette className="w-4 h-6 sm:w-7 sm:h-9 text-[#004B59]" />
        </div>
      </div>

      {/* Preserved Gold / Candy-Cane Separator Stripe */}
      <CandyCaneStripe className="h-1.5 w-full rounded-none" />
    </div>
  );
}

export function CandyCaneStripe({ className = 'h-1.5 w-full' }: { className?: string }) {
  return (
    <div
      className={`rounded-full overflow-hidden ${className}`}
      style={{
        backgroundImage:
          'repeating-linear-gradient(125deg, #D9AE39 0px, #D9AE39 10px, #FFF4DF 10px, #FFF4DF 20px, #2E6F5E 20px, #2E6F5E 30px, #FFF4DF 30px, #FFF4DF 40px)',
      }}
      aria-hidden="true"
    />
  );
}

export function GoldRibbonBanner({ children }: { children: React.ReactNode }) {
  return (
    <div className="inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-[#C89B2B] via-[#E5BE52] to-[#C89B2B] px-4 py-1.5 text-[11px] sm:text-xs font-extrabold tracking-[0.16em] uppercase text-[#002D38] shadow-sm border border-[#FFF4DF]/40">
      <SnowflakeIcon className="w-3.5 h-3.5 text-[#003A48]" />
      <span>{children}</span>
      <SnowflakeIcon className="w-3.5 h-3.5 text-[#003A48]" />
    </div>
  );
}

export function PuzzleTileCluster({ className = '' }: { className?: string }) {
  return (
    <div className={`grid grid-cols-3 gap-1.5 w-24 sm:w-28 shrink-0 ${className}`} aria-hidden="true">
      {['#D9AE39', '#2E6F5E', '#FFF4DF', '#FFF4DF', '#D9AE39', '#00687B', '#2E6F5E', '#FFF4DF', '#D9AE39'].map((bg, i) => (
        <div
          key={i}
          className="aspect-square rounded-md border border-[#FFF4DF]/30 shadow-sm flex items-center justify-center text-[9px] font-mono font-bold"
          style={{
            backgroundColor: bg,
            color: bg === '#FFF4DF' || bg === '#D9AE39' ? '#003A48' : '#FFF4DF',
          }}
        >
          {i === 4 ? '★' : `P${i + 1}`}
        </div>
      ))}
    </div>
  );
}

/** Clean Santa Hat positioned symmetrically atop the circular DBIT crest's upper semi-circle */
function DbitSantaHat() {
  return (
    <svg
      viewBox="0 0 60 38"
      fill="none"
      style={{ left: '17.3%', top: '12%', width: '21.5%' }}
      className="h-auto -translate-x-1/2 -translate-y-[82%] absolute pointer-events-none drop-shadow-sm"
      aria-hidden="true"
      data-testid="dbit-santa-hat"
    >
      {/* Draped Left Tail & Fluffy White Pom-pom */}
      <path d="M20 14 C11 12, 7 18, 9 23 L16 21 Z" fill="#A31C26" stroke="#002D38" strokeWidth="1" strokeLinejoin="round" />
      <circle cx="9.5" cy="23.5" r="4.8" fill="#FFFFFF" stroke="#002D38" strokeWidth="1.1" />

      {/* Red Hat Crown (classic conical drape) */}
      <path
        d="M12 29 C14 14, 24 4, 35 6 C42 8, 46 17, 48 29 C38 25, 22 25, 12 29 Z"
        fill="#C92A35"
        stroke="#002D38"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path d="M21 21 C23 12, 29 8, 36 10" stroke="#E2525C" strokeWidth="1.8" strokeLinecap="round" />

      {/* Gently Curved White Fur Cuff Hugging the Upper Semi-Circle */}
      <path
        d="M8 29 Q30 21 52 29 Q54 32 51 35 Q30 27 9 35 Q6 32 8 29 Z"
        fill="#FFFFFF"
        stroke="#002D38"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function InstitutionalLogos({ variant = 'light' }: { variant?: 'light' | 'dark' }) {
  const dbitSrc = variant === 'light' ? '/logos/dbit-white.png' : '/logos/dbit-dark.png';
  const awsSrc = variant === 'light' ? '/logos/aws-sbg-white.png' : '/logos/aws-sbg-dark.png';

  return (
    <div className="flex flex-wrap items-center gap-3 sm:gap-4 pt-1">
      {/* DBIT Crest with Festive Santa Hat */}
      <div className="relative inline-flex items-center" data-testid="dbit-logo-wrapper">
        <DbitSantaHat />
        <img
          src={dbitSrc}
          alt="Don Bosco Institute of Technology"
          className="h-9 sm:h-11 w-auto object-contain"
          loading="eager"
        />
      </div>
      <div className={`h-7 w-px ${variant === 'light' ? 'bg-white/25' : 'bg-[#17364C]/20'}`} />
      {/* AWS Student Builder Group Logo — kept strictly unaltered without any hat */}
      <img
        src={awsSrc}
        alt="AWS Student Builder Group — Don Bosco Institute of Technology"
        className="h-9 sm:h-11 w-auto object-contain"
        loading="eager"
        data-testid="aws-logo-img"
      />
    </div>
  );
}
