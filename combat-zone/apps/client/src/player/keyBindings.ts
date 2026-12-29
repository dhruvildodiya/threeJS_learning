export const ACTIONS = {
  forward: { label: "Forward", code: "KeyW" },
  back: { label: "Back", code: "KeyS" },
  left: { label: "Left", code: "KeyA" },
  right: { label: "Right", code: "KeyD" },
  jump: { label: "Jump", code: "Space" },
  sprint: { label: "Sprint", code: "ShiftLeft" },
  crouch: { label: "Crouch", code: "KeyC" },
  scoreboard: { label: "Scoreboard", code: "Tab" },
  fire: { label: "Fire", code: "Mouse0" },
  aim: { label: "Aim", code: "Mouse2" },
  reload: { label: "Reload", code: "KeyR" },
  lastWeapon: { label: "Last weapon", code: "KeyQ" },
  weapon1: { label: "Weapon 1", code: "Digit1" },
  weapon2: { label: "Weapon 2", code: "Digit2" },
  weapon3: { label: "Weapon 3", code: "Digit3" },
  weapon4: { label: "Weapon 4", code: "Digit4" },
  weapon5: { label: "Weapon 5", code: "Digit5" },
  weapon6: { label: "Weapon 6", code: "Digit6" },
} as const satisfies Record<string, { label: string; code: string }>;

export type Action = keyof typeof ACTIONS;
/** A KeyboardEvent.code, or "Mouse0" to "Mouse4", for every action. */
export type KeyBindings = Readonly<Record<Action, string>>;

export const ACTION_IDS = Object.keys(ACTIONS) as Action[];

export const DEFAULT_BINDINGS = Object.fromEntries(
  ACTION_IDS.map((action) => [action, ACTIONS[action].code])
) as KeyBindings;

/** Both Shift keys count as one, so either hand works. */
export function codeOf(event: KeyboardEvent | MouseEvent): string {
  if (!("code" in event)) {
    return `Mouse${event.button}`;
  }
  return event.code === "ShiftRight" ? "ShiftLeft" : event.code;
}

/** Why a key cannot be used, or null if it can. */
export function refuseKey(code: string): string | null {
  if (/^(Control|Meta|Alt|OS)/.test(code)) {
    // Ctrl+W, walking forward while holding Ctrl, closes the tab.
    return "Ctrl, Alt and Cmd set off browser shortcuts. Pick another key.";
  }
  if (!code || /^(Escape|F\d+|Unidentified)$/.test(code)) {
    return "That key is taken. Pick another one.";
  }
  return null;
}

/** Binds a key. An action that already used it gets the old key in return. */
export function rebind(
  bindings: KeyBindings,
  action: Action,
  code: string
): { bindings: KeyBindings; swappedWith: Action | null } {
  const swappedWith =
    ACTION_IDS.find((other) => other !== action && bindings[other] === code) ??
    null;
  return {
    bindings: {
      ...bindings,
      ...(swappedWith && { [swappedWith]: bindings[action] }),
      [action]: code,
    },
    swappedWith,
  };
}

/** Saved bindings, or the defaults if anything about them is off. */
export function parseBindings(raw: unknown): KeyBindings {
  const saved = (raw ?? {}) as Record<string, unknown>;
  const codes = ACTION_IDS.map((action) => saved[action]);
  const isUsable =
    new Set(codes).size === codes.length &&
    codes.every((code) => typeof code === "string" && !refuseKey(code));
  return isUsable
    ? (Object.fromEntries(
        ACTION_IDS.map((action, i) => [action, codes[i]])
      ) as KeyBindings)
    : DEFAULT_BINDINGS;
}

const KEY_LABELS: Readonly<Record<string, string>> = {
  Mouse0: "Left click",
  Mouse1: "Middle click",
  Mouse2: "Right click",
  ShiftLeft: "Shift",
  CapsLock: "Caps",
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
};

export function keyLabel(code: string): string {
  return (
    KEY_LABELS[code] ??
    code
      .replace(/^(Key|Digit)/, "")
      .replace(/^Numpad/, "Num ")
      // Mouse buttons are counted from 1 everywhere but in the browser.
      .replace(/^Mouse(\d)$/, (_, button) => `Mouse ${Number(button) + 1}`)
  );
}
