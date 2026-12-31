import { useState } from "react";
import {
  CROSSHAIR_COLORS,
  CROSSHAIR_SHAPES,
  SETTING_RANGES,
  type CrosshairSettings,
  type GameSettings,
} from "../../settings";
import { useIsTouch } from "../../touch";
import { TOUCH_LAYOUT_RANGES, type TouchLayout } from "../../touchLayout";
import { Crosshair } from "../hud/Crosshair";
import { Choice } from "./Choice";
import { toggleFullscreen, useIsFullscreen } from "./fullscreen";
import { GyroTab } from "./GyroTab";
import { KeySettings } from "./KeySettings";
import { Slider } from "./Slider";
import { TouchLayoutEditor } from "./TouchLayoutEditor";

export interface SettingsProps {
  readonly settings: GameSettings;
  readonly onChange: (settings: GameSettings) => void;
}

const TABS = {
  game: "Game",
  crosshair: "Crosshair",
  keys: "Keys",
  buttons: "Buttons",
  gyro: "Gyro",
} as const;
type Tab = keyof typeof TABS;
const PC_TABS: readonly Tab[] = ["game", "crosshair", "keys"];
const TOUCH_TABS: readonly Tab[] = ["game", "crosshair", "buttons", "gyro"];

const DRAG_LABELS = {
  fire: "Drag on Fire",
  aim: "Drag on Scope",
} as const;

const SHAPE_LABELS: Readonly<Record<CrosshairSettings["shape"], string>> = {
  cross: "Cross",
  gap: "No dot",
  dot: "Dot",
};

export function SettingsPanel({ settings, onChange }: SettingsProps) {
  const [tab, setTab] = useState<Tab>("game");
  const isTouch = useIsTouch();
  const change = (changes: Partial<GameSettings>) =>
    onChange({ ...settings, ...changes });

  return (
    <div className="settings">
      <div className="settings-tabs" role="group" aria-label="Settings pages">
        {(isTouch ? TOUCH_TABS : PC_TABS).map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
          >
            {TABS[id]}
          </button>
        ))}
      </div>
      {tab === "game" && <GameTab settings={settings} change={change} />}
      {tab === "crosshair" && (
        <CrosshairTab
          look={settings.crosshair}
          change={(crosshair) =>
            change({ crosshair: { ...settings.crosshair, ...crosshair } })
          }
        />
      )}
      {tab === "keys" && (
        <KeySettings
          bindings={settings.bindings}
          onChange={(bindings) => change({ bindings })}
        />
      )}
      {tab === "buttons" && (
        <ButtonsTab
          layout={settings.touchLayout}
          hasMap={settings.miniMap}
          onChange={(touchLayout) => change({ touchLayout })}
        />
      )}
      {tab === "gyro" && (
        <GyroTab
          gyro={settings.gyro}
          onChange={(gyro) => change({ gyro: { ...settings.gyro, ...gyro } })}
        />
      )}
    </div>
  );
}

function GameTab({
  settings,
  change,
}: {
  readonly settings: GameSettings;
  readonly change: (changes: Partial<GameSettings>) => void;
}) {
  const isFullscreen = useIsFullscreen();
  const isTouch = useIsTouch();
  return (
    <>
      <Slider
        label={isTouch ? "Look sensitivity" : "Mouse sensitivity"}
        range={SETTING_RANGES.sensitivity}
        value={settings.sensitivity}
        shown={(settings.sensitivity * 1000).toFixed(1)}
        onChange={(sensitivity) => change({ sensitivity })}
      />
      <Slider
        label="When aiming"
        range={SETTING_RANGES.aimSensitivity}
        value={settings.aimSensitivity}
        shown={`${Math.round(settings.aimSensitivity * 100)}%`}
        onChange={(aimSensitivity) => change({ aimSensitivity })}
      />
      {/* Phones have this next to their other button settings. */}
      {!isTouch && (
        <Choice label="Scope">
          {[false, true].map((tapToAim) => (
            <button
              key={String(tapToAim)}
              type="button"
              className="secondary"
              aria-pressed={settings.tapToAim === tapToAim}
              onClick={() => change({ tapToAim })}
            >
              {tapToAim ? "Tap" : "Hold"}
            </button>
          ))}
        </Choice>
      )}
      <Slider
        label="Field of view"
        range={SETTING_RANGES.fieldOfView}
        value={settings.fieldOfView}
        shown={`${settings.fieldOfView}°`}
        onChange={(fieldOfView) => change({ fieldOfView })}
      />
      <Slider
        label="Volume"
        range={SETTING_RANGES.volume}
        value={settings.volume}
        shown={`${Math.round(settings.volume * 100)}%`}
        onChange={(volume) => change({ volume })}
      />
      <Choice label="Graphics">
        {(["low", "high"] as const).map((quality) => (
          <button
            key={quality}
            type="button"
            className="secondary"
            aria-pressed={settings.graphics === quality}
            onClick={() => change({ graphics: quality })}
          >
            {quality === "low" ? "Low" : "High"}
          </button>
        ))}
      </Choice>
      <Choice label="Mini-map">
        {[false, true].map((miniMap) => (
          <button
            key={String(miniMap)}
            type="button"
            className="secondary"
            aria-pressed={settings.miniMap === miniMap}
            onClick={() => change({ miniMap })}
          >
            {miniMap ? "On" : "Off"}
          </button>
        ))}
      </Choice>
      {document.fullscreenEnabled && (
        <Choice label="Fullscreen">
          {[false, true].map((isOn) => (
            <button
              key={String(isOn)}
              type="button"
              className="secondary"
              aria-pressed={isFullscreen === isOn}
              onClick={() => isFullscreen !== isOn && toggleFullscreen()}
            >
              {isOn ? "On" : "Off"}
            </button>
          ))}
        </Choice>
      )}
    </>
  );
}

function ButtonsTab({
  layout,
  hasMap,
  onChange,
}: {
  readonly layout: TouchLayout;
  readonly hasMap: boolean;
  readonly onChange: (layout: TouchLayout) => void;
}) {
  const [isEditing, setIsEditing] = useState(false);
  return (
    <>
      <button
        type="button"
        className="secondary"
        onClick={() => setIsEditing(true)}
      >
        Move, resize and fade controls
      </button>
      <Choice label="Scope button">
        {[false, true].map((holdToAim) => (
          <button
            key={String(holdToAim)}
            type="button"
            className="secondary"
            aria-pressed={layout.holdToAim === holdToAim}
            onClick={() => onChange({ ...layout, holdToAim })}
          >
            {holdToAim ? "Hold" : "Tap"}
          </button>
        ))}
      </Choice>
      <Choice label="Left fire button">
        {[false, true].map((hasLeftFire) => (
          <button
            key={String(hasLeftFire)}
            type="button"
            className="secondary"
            aria-pressed={layout.hasLeftFire === hasLeftFire}
            onClick={() => onChange({ ...layout, hasLeftFire })}
          >
            {hasLeftFire ? "On" : "Off"}
          </button>
        ))}
      </Choice>
      <p className="menu-hint">
        A second fire button lets one thumb shoot while the other aims.
      </p>
      {(["fire", "aim"] as const).map((id) => (
        <Slider
          key={id}
          label={DRAG_LABELS[id]}
          range={TOUCH_LAYOUT_RANGES.dragSpeed}
          value={layout.dragSpeeds[id]}
          shown={
            layout.dragSpeeds[id] === 0
              ? "Off"
              : `${Math.round(layout.dragSpeeds[id] * 100)}%`
          }
          onChange={(speed) =>
            onChange({
              ...layout,
              dragSpeeds: { ...layout.dragSpeeds, [id]: speed },
            })
          }
        />
      ))}
      <p className="menu-hint">
        How fast your aim moves when you drag on these buttons. All the way left
        switches it off.
      </p>
      {isEditing && (
        <TouchLayoutEditor
          layout={layout}
          hasMap={hasMap}
          onChange={onChange}
          onDone={() => setIsEditing(false)}
        />
      )}
    </>
  );
}

function CrosshairTab({
  look,
  change,
}: {
  readonly look: CrosshairSettings;
  readonly change: (changes: Partial<CrosshairSettings>) => void;
}) {
  return (
    <>
      {/* On the arena's darkest, warmest and palest surfaces. */}
      <div className="crosshair-preview">
        <div>
          <Crosshair look={look} />
        </div>
        <div>
          <Crosshair look={look} />
        </div>
        <div>
          <Crosshair look={look} />
        </div>
      </div>
      <Choice label="Shape">
        {CROSSHAIR_SHAPES.map((shape) => (
          <button
            key={shape}
            type="button"
            className="secondary"
            aria-pressed={look.shape === shape}
            onClick={() => change({ shape })}
          >
            {SHAPE_LABELS[shape]}
          </button>
        ))}
      </Choice>
      <Choice label="Color">
        {(
          Object.keys(CROSSHAIR_COLORS) as (keyof typeof CROSSHAIR_COLORS)[]
        ).map((color) => (
          <button
            key={color}
            type="button"
            className="swatch"
            aria-label={color}
            aria-pressed={look.color === color}
            style={{ background: CROSSHAIR_COLORS[color] }}
            onClick={() => change({ color })}
          />
        ))}
      </Choice>
      <Slider
        label="Size"
        range={SETTING_RANGES.crosshairSize}
        value={look.size}
        shown={String(look.size)}
        onChange={(size) => change({ size })}
      />
      <p className="menu-hint">
        The lines open up when your shots get less accurate.
      </p>
    </>
  );
}
