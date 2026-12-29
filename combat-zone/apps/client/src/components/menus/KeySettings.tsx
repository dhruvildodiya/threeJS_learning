import { useEffect, useRef, useState } from "react";
import {
  ACTION_IDS,
  ACTIONS,
  codeOf,
  DEFAULT_BINDINGS,
  keyLabel,
  rebind,
  refuseKey,
  type Action,
  type KeyBindings,
} from "../../player/keyBindings";

const HINT = "Click a key to change it. The wheel switches weapons.";

export interface KeySettingsProps {
  readonly bindings: KeyBindings;
  readonly onChange: (bindings: KeyBindings) => void;
}

function stop(event: Event): void {
  event.preventDefault();
  event.stopImmediatePropagation();
}

/** Keeps the release of a captured key or button from clicking something. */
function swallowRelease(): void {
  const types = ["keyup", "mouseup", "click", "auxclick", "contextmenu"];
  const swallow = (event: Event) => {
    stop(event);
    if (event.type === "keyup" || event.type === "mouseup") {
      // The click follows its mouseup before any timer runs.
      window.setTimeout(() => {
        for (const type of types) {
          window.removeEventListener(type, swallow, true);
        }
      });
    }
  };
  for (const type of types) {
    window.addEventListener(type, swallow, true);
  }
}

export function KeySettings({ bindings, onChange }: KeySettingsProps) {
  const [listeningFor, setListeningFor] = useState<Action | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const latestRef = useRef({ bindings, onChange });
  useEffect(() => {
    latestRef.current = { bindings, onChange };
  });

  useEffect(() => {
    if (!listeningFor) {
      return;
    }
    const capture = (event: KeyboardEvent | MouseEvent) => {
      stop(event);
      if ("repeat" in event && event.repeat) {
        return;
      }
      swallowRelease();
      const code = codeOf(event);
      if (code === "Escape") {
        setListeningFor(null);
        setMessage(null);
        return;
      }
      const refusal = refuseKey(code);
      if (refusal) {
        setMessage(refusal);
        return;
      }
      const latest = latestRef.current;
      const result = rebind(latest.bindings, listeningFor, code);
      latest.onChange(result.bindings);
      setListeningFor(null);
      setMessage(
        result.swappedWith &&
          `${keyLabel(code)} was in use, so ${ACTIONS[result.swappedWith].label} is now on ${keyLabel(result.bindings[result.swappedWith])}.`
      );
    };
    window.addEventListener("keydown", capture, true);
    window.addEventListener("mousedown", capture, true);
    return () => {
      window.removeEventListener("keydown", capture, true);
      window.removeEventListener("mousedown", capture, true);
    };
  }, [listeningFor]);

  return (
    <>
      <ul className="key-list">
        {ACTION_IDS.map((action) => (
          <li key={action}>
            <span>{ACTIONS[action].label}</span>
            <button
              type="button"
              className="secondary"
              aria-pressed={listeningFor === action}
              aria-label={`${ACTIONS[action].label}: ${keyLabel(bindings[action])}`}
              onClick={() => {
                setListeningFor(action);
                setMessage(null);
              }}
            >
              {listeningFor === action ? "Press..." : keyLabel(bindings[action])}
            </button>
          </li>
        ))}
      </ul>
      <p className="menu-hint" role="status">
        {message ??
          (listeningFor
            ? `Press a key or mouse button for ${ACTIONS[listeningFor].label}. Esc cancels.`
            : HINT)}
      </p>
      <button
        type="button"
        className="menu-link"
        onClick={() => {
          onChange(DEFAULT_BINDINGS);
          setMessage("All keys are back to the defaults.");
        }}
      >
        Reset keys
      </button>
    </>
  );
}
