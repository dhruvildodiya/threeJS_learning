import { BOT_LEVELS, type BotLevel } from "../../practice/botSkill";
import { ArenaChoice } from "./ArenaChoice";
import { Choice } from "./Choice";
import type { SettingsProps } from "./SettingsPanel";

const LEVEL_NAMES: Readonly<Record<BotLevel, string>> = {
  easy: "Easy",
  normal: "Normal",
  hard: "Hard",
};

/** Where to practise and what to shoot at. */
export function PracticeChoice({ settings, onChange }: SettingsProps) {
  const { practice } = settings;
  const change = (next: Partial<typeof practice>) =>
    onChange({ ...settings, practice: { ...practice, ...next } });
  return (
    <div className="settings practice-choice">
      <ArenaChoice
        arena={practice.arena}
        onChange={(arena) => change({ arena })}
      />
      <Choice label="Shoot at">
        {[false, true].map((hasBots) => (
          <button
            key={String(hasBots)}
            type="button"
            className="secondary"
            aria-pressed={practice.hasBots === hasBots}
            onClick={() => change({ hasBots })}
          >
            {hasBots ? "Bots" : "Targets"}
          </button>
        ))}
      </Choice>
      {practice.hasBots && (
        <Choice label="Bot level">
          {BOT_LEVELS.map((level) => (
            <button
              key={level}
              type="button"
              className="secondary"
              aria-pressed={practice.level === level}
              onClick={() => change({ level })}
            >
              {LEVEL_NAMES[level]}
            </button>
          ))}
        </Choice>
      )}
      <p className="menu-hint">
        {practice.hasBots
          ? "Three bots move around and shoot back."
          : "Targets stand still and never shoot."}
      </p>
    </div>
  );
}
