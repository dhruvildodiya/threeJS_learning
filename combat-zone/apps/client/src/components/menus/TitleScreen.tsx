import {
  CHARACTER_COUNT,
  PLAYER_NAME_MAX_LENGTH,
  type GameMode,
} from "@combat-zone/shared";
import { GAME_CONFIG } from "@combat-zone/game-config";
import { useEffect, useState } from "react";
import { PracticeChoice } from "./PracticeChoice";
import { SettingsPanel, type SettingsProps } from "./SettingsPanel";

type Page = "home" | "friends" | "practice" | "settings";

export interface TitleScreenProps extends SettingsProps {
  readonly isConnecting: boolean;
  readonly error: string | null;
  /** Room code from an invite link the player opened. */
  readonly invitedTo: string | null;
  readonly onQuickPlay: (mode: GameMode) => void;
  readonly onCreateRoom: () => void;
  readonly onJoinRoom: (code: string) => void;
  readonly onPractice: () => void;
}

export function TitleScreen({
  settings,
  onChange,
  isConnecting,
  error,
  invitedTo,
  onQuickPlay,
  onCreateRoom,
  onJoinRoom,
  onPractice,
}: TitleScreenProps) {
  const [page, setPage] = useState<Page>("home");
  const [code, setCode] = useState("");

  useEffect(() => {
    if (page === "home") {
      return;
    }
    const goBack = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPage("home");
      }
    };
    window.addEventListener("keydown", goBack);
    return () => window.removeEventListener("keydown", goBack);
  }, [page]);

  const stepCharacter = (step: number) =>
    onChange({
      ...settings,
      characterId:
        (settings.characterId + step + CHARACTER_COUNT) % CHARACTER_COUNT,
    });

  const back = (
    <button
      type="button"
      className="menu-link"
      data-back
      onClick={() => setPage("home")}
    >
      Back
    </button>
  );

  return (
    <div className="menu-overlay">
      <div className="menu-card">
        {page === "home" && (
          <>
            <h1 className="menu-title">
              Combat <em>Zone</em>
            </h1>
            <p className="menu-tagline">
              Up to {GAME_CONFIG.maxPlayersPerRoom} players. First to{" "}
              {GAME_CONFIG.matchScoreLimit} kills.
            </p>
            {invitedTo ? (
              <button
                type="button"
                className="menu-primary"
                disabled={isConnecting}
                onClick={() => onJoinRoom(invitedTo)}
              >
                {isConnecting ? "Joining..." : "Join your friend"}
              </button>
            ) : (
              <button
                type="button"
                className="menu-primary"
                disabled={isConnecting}
                onClick={() => onQuickPlay("ffa")}
              >
                {isConnecting ? "Finding a match..." : "Play"}
              </button>
            )}
            <nav className="menu-list" aria-label="Main menu">
              {invitedTo && (
                <button
                  type="button"
                  disabled={isConnecting}
                  onClick={() => onQuickPlay("ffa")}
                >
                  Quick match instead
                </button>
              )}
              {!invitedTo && (
                <button
                  type="button"
                  disabled={isConnecting}
                  onClick={() => onQuickPlay("teams")}
                >
                  Play 2v2 teams
                </button>
              )}
              <button type="button" onClick={() => setPage("friends")}>
                Play with friends
              </button>
              <button type="button" onClick={() => setPage("practice")}>
                Practice range
              </button>
              <button type="button" onClick={() => setPage("settings")}>
                Settings
              </button>
            </nav>
          </>
        )}

        {page === "friends" && (
          <>
            <h2>Play with friends</h2>
            <button
              type="button"
              className="menu-primary"
              disabled={isConnecting}
              onClick={onCreateRoom}
            >
              {isConnecting ? "Connecting..." : "Create a room"}
            </button>
            <p className="menu-hint">
              You get a link to send. Only people you invite can join.
            </p>
            <form
              className="menu-row"
              onSubmit={(e) => {
                e.preventDefault();
                onJoinRoom(code);
              }}
            >
              <input
                type="text"
                aria-label="Room code or invite link"
                value={code}
                placeholder="Room code or link"
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => setCode(e.target.value)}
              />
              <button
                type="submit"
                className="secondary"
                disabled={isConnecting || !code.trim()}
              >
                Join
              </button>
            </form>
            {back}
          </>
        )}

        {page === "practice" && (
          <>
            <h2>Practice range</h2>
            <PracticeChoice settings={settings} onChange={onChange} />
            <button type="button" className="menu-primary" onClick={onPractice}>
              Start shooting
            </button>
            {back}
          </>
        )}

        {page === "settings" && (
          <>
            <h2>Settings</h2>
            <SettingsPanel settings={settings} onChange={onChange} />
            {back}
          </>
        )}

        {error && page !== "settings" && (
          <p className="menu-error" role="alert">
            {error}
          </p>
        )}
      </div>

      <div className="character-picker">
        <button
          type="button"
          aria-label="Previous character"
          onClick={() => stepCharacter(-1)}
        >
          ‹
        </button>
        <input
          type="text"
          aria-label="Your name"
          value={settings.name}
          maxLength={PLAYER_NAME_MAX_LENGTH}
          placeholder="Enter your name"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => onChange({ ...settings, name: e.target.value })}
        />
        <button
          type="button"
          aria-label="Next character"
          onClick={() => stepCharacter(1)}
        >
          ›
        </button>
      </div>
    </div>
  );
}
