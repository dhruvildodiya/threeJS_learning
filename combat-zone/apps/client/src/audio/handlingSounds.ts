/** Pieces of reload.mp3, in seconds after its first clack. */
export const RELOAD_CLIPS = {
  clack: { start: 0, seconds: 0.12 },
  click: { start: 0.66, seconds: 0.045 },
  knock: { start: 0.71, seconds: 0.04 },
  slam: { start: 0.752, seconds: 0.17 },
} as const;

export type SoundLayer =
  | {
      readonly kind: "clip";
      readonly clip: keyof typeof RELOAD_CLIPS;
      readonly rate: number;
      readonly gain: number;
    }
  | {
      readonly kind: "noise";
      readonly frequency: number;
      readonly q: number;
      /** Time to swell to full volume; sliding parts build up, hits do not. */
      readonly attack: number;
      readonly seconds: number;
      readonly gain: number;
    }
  | {
      readonly kind: "tone";
      readonly from: number;
      readonly to: number;
      readonly seconds: number;
      readonly gain: number;
    };

const clip = (
  name: keyof typeof RELOAD_CLIPS,
  rate: number,
  gain: number
): SoundLayer => ({ kind: "clip", clip: name, rate, gain });
const noise = (
  frequency: number,
  q: number,
  attack: number,
  seconds: number,
  gain: number
): SoundLayer => ({ kind: "noise", frequency, q, attack, seconds, gain });
const tone = (
  from: number,
  to: number,
  seconds: number,
  gain: number
): SoundLayer => ({ kind: "tone", from, to, seconds, gain });

/** Every mechanical sound a weapon makes while it is handled. */
export const HANDLING_SOUNDS = {
  rustle: [noise(700, 0.5, 0.05, 0.14, 0.12)],
  scrape: [noise(2600, 1.2, 0.07, 0.12, 0.22)],
  magOut: [clip("clack", 1, 0.5), noise(1800, 0.8, 0.02, 0.1, 0.1)],
  magIn: [clip("slam", 1, 0.6), tone(150, 70, 0.09, 0.3)],
  cellIn: [clip("click", 0.9, 1), tone(340, 640, 0.15, 0.09)],
  boltBack: [clip("knock", 1, 0.8)],
  boltHome: [clip("slam", 1.25, 0.55)],
  boltTurn: [clip("click", 1.05, 0.9)],
  boltLock: [clip("click", 0.8, 1), tone(260, 180, 0.04, 0.12)],
  pumpBack: [clip("clack", 0.85, 0.7), tone(180, 110, 0.06, 0.25)],
  pumpHome: [clip("slam", 0.95, 0.7), tone(140, 80, 0.07, 0.25)],
  coverOpen: [clip("knock", 0.85, 0.8)],
  coverShut: [clip("slam", 0.85, 0.75), tone(120, 55, 0.14, 0.4)],
  slap: [noise(900, 0.6, 0, 0.07, 1.4), tone(210, 90, 0.06, 0.45)],
} as const satisfies Record<string, readonly SoundLayer[]>;

export type HandlingSound = keyof typeof HANDLING_SOUNDS;
