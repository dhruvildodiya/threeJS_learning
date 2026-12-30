import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  DEFAULT_TOUCH_LAYOUT,
  TOUCH_LAYOUT_RANGES,
  TOUCH_PARTS,
  type TouchLayout,
  type TouchPartId,
  type TouchPlace,
} from "../../touchLayout";
import { placeStyle } from "../hud/placeStyle";
import { TouchButton } from "../hud/TouchButton";
import { useDrag } from "../hud/useDrag";
import { Slider } from "./Slider";

export interface TouchLayoutEditorProps {
  readonly layout: TouchLayout;
  /** Whether the map is on; there is nothing to place otherwise. */
  readonly hasMap: boolean;
  readonly onChange: (layout: TouchLayout) => void;
  readonly onDone: () => void;
}

/** The real buttons and map on the real screen, to drag wherever the thumbs are. */
export function TouchLayoutEditor({
  layout,
  hasMap,
  onChange,
  onDone,
}: TouchLayoutEditorProps) {
  const [draft, setDraft] = useState(layout);
  const latest = useRef(layout);
  const [selected, setSelected] = useState<TouchPartId>("fire");
  const [beforeReset, setBeforeReset] = useState<TouchLayout | null>(null);
  const screenRef = useRef<HTMLDivElement | null>(null);

  const preview = (next: TouchLayout) => {
    latest.current = next;
    setDraft(next);
    setBeforeReset(null);
  };
  const apply = (next: TouchLayout) => {
    preview(next);
    onChange(next);
  };
  const withPlace = (id: TouchPartId, place: TouchPlace) => ({
    ...latest.current,
    places: { ...latest.current.places, [id]: place },
  });

  /** Where the button is now, also when it was never moved. */
  const placeOf = (id: TouchPartId): TouchPlace => {
    const saved = latest.current.places[id];
    const area = screenRef.current?.getBoundingClientRect();
    const button = screenRef.current
      ?.querySelector(`.touch-${id}`)
      ?.getBoundingClientRect();
    if (saved || !area || !button) {
      return saved ?? { x: 0.5, y: 0.5, scale: 1 };
    }
    return {
      x: (button.left + button.width / 2 - area.left) / area.width,
      y: (button.top + button.height / 2 - area.top) / area.height,
      scale: 1,
    };
  };

  const move = (id: TouchPartId, centerX: number, centerY: number) => {
    const area = screenRef.current?.getBoundingClientRect();
    const button = screenRef.current?.querySelector<HTMLElement>(`.touch-${id}`);
    if (!area || !button) {
      return;
    }
    const share = (value: number, length: number) => {
      const half = button.offsetWidth / 2 / length;
      return Math.max(half, Math.min(1 - half, value / length));
    };
    preview(
      withPlace(id, {
        x: share(centerX - area.left, area.width),
        y: share(centerY - area.top, area.height),
        scale: placeOf(id).scale,
      })
    );
  };

  const reset = () => {
    if (beforeReset) {
      apply(beforeReset);
      return;
    }
    const previous = latest.current;
    apply({
      ...previous,
      opacity: DEFAULT_TOUCH_LAYOUT.opacity,
      places: DEFAULT_TOUCH_LAYOUT.places,
    });
    setBeforeReset(previous);
  };

  // The map is big enough to cover "Done", so the panel makes way for it.
  const map = hasMap ? draft.places.map : undefined;
  const isPanelLow =
    map !== undefined && map.y < 0.5 && map.x > 0.15 && map.x < 0.85;

  // Outside the menu, which hides while the buttons are being placed.
  const host = document.querySelector(".app-shell") ?? document.body;
  return createPortal(
    <div
      ref={screenRef}
      className="layout-editor"
      role="dialog"
      aria-label="Button layout"
    >
      <div className="layout-hud">Health and weapons</div>
      <div className="touch-stick">
        <div />
      </div>

      <div className={isPanelLow ? "layout-panel layout-panel-low" : "layout-panel"}>
        <div className="layout-panel-head">
          <strong>{TOUCH_PARTS[selected]}</strong>
          <button type="button" className="secondary" onClick={reset}>
            {beforeReset ? "Undo reset" : "Reset all"}
          </button>
          <button type="button" onClick={onDone}>
            Done
          </button>
        </div>
        <Slider
          label="Size"
          range={TOUCH_LAYOUT_RANGES.scale}
          value={draft.places[selected]?.scale ?? 1}
          shown={`${Math.round((draft.places[selected]?.scale ?? 1) * 100)}%`}
          onChange={(scale) =>
            apply(withPlace(selected, { ...placeOf(selected), scale }))
          }
        />
        <Slider
          label="Visibility"
          range={TOUCH_LAYOUT_RANGES.opacity}
          value={draft.opacity}
          shown={`${Math.round(draft.opacity * 100)}%`}
          onChange={(opacity) => apply({ ...latest.current, opacity })}
        />
        <p>Drag anything to move it. Tap it to change its size.</p>
      </div>

      {(Object.keys(TOUCH_PARTS) as TouchPartId[])
        .filter(
          (id) =>
            (id !== "fire-left" || draft.hasLeftFire) && (id !== "map" || hasMap)
        )
        .map((id) => (
          <EditablePart
            key={id}
            id={id}
            layout={draft}
            isSelected={selected === id}
            onSelect={() => setSelected(id)}
            onMove={(x, y) => move(id, x, y)}
            onDrop={() => onChange(latest.current)}
          />
        ))}

      <div className="rotate-hint">
        <strong>Turn your phone sideways</strong>
        Buttons are placed the way you hold it in a match.
        <button type="button" className="secondary" onClick={onDone}>
          Back
        </button>
      </div>
    </div>,
    host
  );
}

function EditablePart({
  id,
  layout,
  isSelected,
  onSelect,
  onMove,
  onDrop,
}: {
  readonly id: TouchPartId;
  readonly layout: TouchLayout;
  readonly isSelected: boolean;
  readonly onSelect: () => void;
  readonly onMove: (centerX: number, centerY: number) => void;
  readonly onDrop: () => void;
}) {
  /** From the finger to the centre, so the button does not jump to it. */
  const grip = useRef({ x: 0, y: 0 });
  const hasMoved = useRef(false);
  const drag = useDrag({
    onStart: (x, y, zone) => {
      const box = zone.getBoundingClientRect();
      grip.current = {
        x: box.left + box.width / 2 - x,
        y: box.top + box.height / 2 - y,
      };
      hasMoved.current = false;
      onSelect();
    },
    onMove: (x, y, dx, dy) => {
      if (dx !== 0 || dy !== 0) {
        hasMoved.current = true;
        onMove(x + grip.current.x, y + grip.current.y);
      }
    },
    onEnd: () => {
      if (hasMoved.current) {
        onDrop();
      }
    },
  });
  const className = isSelected ? "touch-selected" : "";
  if (id === "map") {
    return (
      <div
        className={`mini-map touch-map layout-map ${className}`}
        style={placeStyle(id, layout)}
        {...drag}
      >
        Map
      </div>
    );
  }
  return (
    <TouchButton
      id={id}
      layout={layout}
      className={className}
      {...drag}
    />
  );
}
