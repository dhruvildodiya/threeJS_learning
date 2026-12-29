import type { SoundLayer } from "./handlingSounds";

/** Layers start `at` seconds after the sound does. */
type MenuLayer = SoundLayer & { readonly at?: number };

/** A short note that rings out; the arena's interface, not a gun part. */
const note = (
  frequency: number,
  seconds: number,
  gain: number,
  at = 0
): MenuLayer => ({
  kind: "tone",
  from: frequency,
  to: frequency * 0.995,
  seconds,
  gain,
  at,
});

/** Buttons click with pieces of the reload recording, like the guns do. */
export const MENU_SOUNDS = {
  hover: [
    { kind: "noise", frequency: 3600, q: 1.4, attack: 0, seconds: 0.025, gain: 0.07 },
  ],
  press: [{ kind: "clip", clip: "click", rate: 1.2, gain: 0.4 }],
  back: [{ kind: "clip", clip: "knock", rate: 0.8, gain: 0.35 }],
  confirm: [
    { kind: "clip", clip: "slam", rate: 1.15, gain: 0.4 },
    { kind: "tone", from: 130, to: 65, seconds: 0.12, gain: 0.3 },
  ],
  slide: [
    { kind: "noise", frequency: 2300, q: 3, attack: 0, seconds: 0.02, gain: 0.12 },
  ],
  playerJoined: [note(523, 0.16, 0.12), note(784, 0.3, 0.12, 0.09)],
  victory: [
    note(392, 0.3, 0.14),
    note(523, 0.3, 0.14, 0.13),
    note(659, 0.3, 0.14, 0.26),
    note(784, 0.9, 0.16, 0.39),
    note(392, 0.9, 0.1, 0.39),
  ],
  defeat: [
    note(330, 0.4, 0.14),
    note(262, 0.45, 0.14, 0.22),
    note(196, 1, 0.16, 0.46),
  ],
} as const satisfies Record<string, readonly MenuLayer[]>;

export type MenuSound = keyof typeof MENU_SOUNDS;
