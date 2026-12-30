import { useEffect, useRef, useState } from "react";
import { gyroSensor, type GyroStatus } from "../../player/gyroSensor";
import {
  GYRO_MODES,
  SETTING_RANGES,
  type GyroSettings,
} from "../../settings";
import { Choice } from "./Choice";
import { Slider } from "./Slider";

const MODE_LABELS: Readonly<Record<GyroSettings["mode"], string>> = {
  off: "Off",
  scoped: "Scoped",
  always: "Always",
};

const PROBLEMS: Readonly<Record<Exclude<GyroStatus, "ready">, string>> = {
  blocked:
    "Motion access is blocked. Reopen this page and choose Allow, or allow it in the browser's site settings.",
  insecure: "Gyro aiming only works on a secure (https) address.",
  missing: "This phone or browser gives no gyroscope readings.",
};

export function GyroTab({
  gyro,
  onChange,
}: {
  readonly gyro: GyroSettings;
  readonly onChange: (changes: Partial<GyroSettings>) => void;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  // The phone's answer can come seconds later, after other changes.
  const latest = useRef({ gyro, onChange });
  useEffect(() => {
    latest.current = { gyro, onChange };
  });

  const choose = async (mode: GyroSettings["mode"]) => {
    setProblem(null);
    // Asking has to happen within the tap itself.
    const starting = mode === "off" ? null : gyroSensor.start();
    onChange({ mode });
    const status = await starting;
    if (status && status !== "ready" && latest.current.gyro.mode !== "off") {
      latest.current.onChange({ mode: "off" });
      setProblem(PROBLEMS[status]);
    }
  };

  return (
    <>
      <Choice label="Gyro aiming">
        {GYRO_MODES.map((mode) => (
          <button
            key={mode}
            type="button"
            className="secondary"
            aria-pressed={gyro.mode === mode}
            onClick={() => void choose(mode)}
          >
            {MODE_LABELS[mode]}
          </button>
        ))}
      </Choice>
      {problem ? (
        <p className="menu-error" role="alert">
          {problem}
        </p>
      ) : (
        <p className="menu-hint">
          Turn the phone to aim. Scoped uses it only while the scope is open.
        </p>
      )}
      <Slider
        label="Gyro sensitivity"
        range={SETTING_RANGES.gyroSensitivity}
        value={gyro.sensitivity}
        shown={gyro.sensitivity.toFixed(1)}
        onChange={(sensitivity) => onChange({ sensitivity })}
      />
      <Choice label="Up and down">
        {[false, true].map((isInverted) => (
          <button
            key={String(isInverted)}
            type="button"
            className="secondary"
            aria-pressed={gyro.isInverted === isInverted}
            onClick={() => onChange({ isInverted })}
          >
            {isInverted ? "Inverted" : "Normal"}
          </button>
        ))}
      </Choice>
    </>
  );
}
