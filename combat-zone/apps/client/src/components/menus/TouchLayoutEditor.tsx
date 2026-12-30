import { useLayoutEffect, useRef, useState } from "react";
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

/** The big parts, which could hide the panel or be hidden by it. */
const BIG_PARTS = ["map", "guns"] as const;
const PANEL_SPOTS = ["top", "low", "middle"] as const;
/** From the edge of the screen, in pixels. */
const PANEL_MARGIN = 11;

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
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [panelSpot, setPanelSpot] =
    useState<(typeof PANEL_SPOTS)[number]>("top");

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
    const size = button.getBoundingClientRect();
    const share = (value: number, own: number, length: number) => {
      const half = own / 2 / length;
      return Math.max(half, Math.min(1 - half, value / length));
    };
    preview(
      withPlace(id, {
        x: share(centerX - area.left, size.width, area.width),
        y: share(centerY - area.top, size.height, area.height),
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
      places: DEFAULT_TOUCH_LAYOUT.places,
      opacities: DEFAULT_TOUCH_LAYOUT.opacities,
    });
    setBeforeReset(previous);
  };

  // The panel makes way for the big parts: it goes where it covers them least.
  useLayoutEffect(() => {
    const area = screenRef.current?.getBoundingClientRect();
    const panel = panelRef.current?.getBoundingClientRect();
    if (!area || !panel) {
      return;
    }
    const tops = {
      top: PANEL_MARGIN,
      low: area.height - panel.height - PANEL_MARGIN,
      middle: (area.height - panel.height) / 2,
    };
    const covered = (spot: (typeof PANEL_SPOTS)[number]) => {
      const top = area.top + tops[spot];
      let sum = 0;
      for (const id of BIG_PARTS) {
        const part = screenRef.current
          ?.querySelector(`.touch-${id}`)
          ?.getBoundingClientRect();
        if (part) {
          const wide =
            Math.min(panel.right, part.right) - Math.max(panel.left, part.left);
          const high =
            Math.min(top + panel.height, part.bottom) - Math.max(top, part.top);
          sum += Math.max(0, wide) * Math.max(0, high);
        }
      }
      return sum;
    };
    setPanelSpot(
      PANEL_SPOTS.reduce((best, spot) =>
        covered(spot) < covered(best) ? spot : best
      )
    );
  }, [draft, hasMap]);

  // Outside the menu, which hides while the buttons are being placed.
  const host = document.querySelector(".app-shell") ?? document.body;
  return createPortal(
    <div
      ref={screenRef}
      className="layout-editor"
      role="dialog"
      aria-label="Button layout"
    >
      <div className="touch-stick">
        <div />
      </div>

      <div ref={panelRef} className={`layout-panel layout-panel-${panelSpot}`}>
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
          value={draft.opacities[selected] ?? 1}
          shown={`${Math.round((draft.opacities[selected] ?? 1) * 100)}%`}
          onChange={(opacity) =>
            apply({
              ...latest.current,
              opacities: { ...latest.current.opacities, [selected]: opacity },
            })
          }
        />
        <p>Drag anything to move it. Tap it to resize or fade it.</p>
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
  if (id === "map" || id === "guns") {
    const look = id === "map" ? "mini-map" : "hud-box";
    return (
      <div
        className={`${look} touch-${id} layout-part ${className}`}
        style={placeStyle(id, layout)}
        {...drag}
      >
        {id === "map" ? "Map" : TOUCH_PARTS.guns}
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
