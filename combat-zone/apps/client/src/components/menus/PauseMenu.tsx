import { PracticeChoice } from "./PracticeChoice";
import { SettingsPanel, type SettingsProps } from "./SettingsPanel";

export interface PauseMenuProps extends SettingsProps {
  readonly isMatchLive: boolean;
  readonly onResume: () => void;
  readonly onLeave: () => void;
}

export function PauseMenu({
  settings,
  onChange,
  isMatchLive,
  onResume,
  onLeave,
}: PauseMenuProps) {
  return (
    <div className="menu-overlay">
      <div className="menu-card">
        <h2>{isMatchLive ? "The match is still running" : "Practice range"}</h2>
        <button type="button" className="menu-primary" onClick={onResume}>
          {isMatchLive ? "Back to the fight" : "Start shooting"}
        </button>
        {!isMatchLive && (
          <PracticeChoice settings={settings} onChange={onChange} />
        )}
        <SettingsPanel settings={settings} onChange={onChange} />
        <nav className="menu-list" aria-label="Pause menu">
          <button type="button" data-back onClick={onLeave}>
            {isMatchLive ? "Leave match" : "Back to menu"}
          </button>
        </nav>
      </div>
    </div>
  );
}
