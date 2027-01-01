import { ARENAS, type ArenaId } from "@combat-zone/game-config";
import {
  areTeammates,
  countTeam,
  GAME_MODES,
  type GameMode,
  type RoomSummary,
  type Team,
} from "@combat-zone/shared";
import { useEffect, useRef, useState, type RefObject } from "react";
import type { EngineApi } from "../ArenaViewport";
import { describeGoal, lineUp, MODE_NAMES } from "../../players/teams";
import { ArenaChoice } from "./ArenaChoice";
import { Choice } from "./Choice";
import { inviteLinkFor } from "./inviteLink";
import { StagePlates } from "./StagePlates";

export interface LobbyProps {
  readonly room: RoomSummary;
  readonly engineApiRef: RefObject<EngineApi | null>;
  readonly onReady: (isReady: boolean) => void;
  readonly onModeChange: (mode: GameMode) => void;
  readonly onArenaChange: (arena: ArenaId) => void;
  readonly onTeamChange: (team: Team) => void;
  readonly onWarmUp: () => void;
  readonly onLeave: () => void;
}

/** What everyone is waiting for, in one line. */
export function describeWait(room: RoomSummary): string {
  const missing = room.minPlayers - room.playerCount;
  if (missing > 0) {
    return missing === 1
      ? "Waiting for one more player"
      : `Waiting for ${missing} more players`;
  }
  const away = room.players.find((player) => !player.isConnected);
  if (away) {
    return `Waiting for ${away.name} to reconnect`;
  }
  if (room.mode === "teams") {
    const [one, two] = ([1, 2] as const).map((team) =>
      countTeam(room.players, team)
    );
    if (one !== two) {
      return `Uneven teams: ${Math.max(one, two)} v ${Math.min(one, two)}`;
    }
  }
  const readyCount = room.players.filter((player) => player.isReady).length;
  return `${readyCount} of ${room.playerCount} ready`;
}

export function Lobby({
  room,
  engineApiRef,
  onReady,
  onModeChange,
  onArenaChange,
  onTeamChange,
  onWarmUp,
  onLeave,
}: LobbyProps) {
  const isReady = room.localPlayer?.isReady ?? false;
  const isHost = room.isPrivate && room.hostId === room.localPlayer?.sessionId;
  const team = room.localPlayer?.team ?? 0;
  return (
    <div className="menu-overlay">
      <StagePlates
        engineApiRef={engineApiRef}
        plates={lineUp(room).map((player) => ({
          key: player.sessionId,
          side:
            room.mode !== "teams"
              ? undefined
              : areTeammates(player, room.localPlayer)
                ? "Your team"
                : "Opponents",
          name:
            player.sessionId === room.localPlayer?.sessionId
              ? `${player.name} (you)`
              : player.name,
          note: !player.isConnected
            ? "Reconnecting"
            : player.isReady
              ? "Ready"
              : "Not ready",
          isReady: player.isReady && player.isConnected,
        }))}
      />
      <div className="menu-card">
        <h2>{describeWait(room)}</h2>
        <InviteLink code={room.roomId} />
        {isHost && (
          <div className="settings lobby-mode">
            <Choice label="Mode">
              {GAME_MODES.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className="secondary"
                  aria-pressed={room.mode === mode}
                  onClick={() => onModeChange(mode)}
                >
                  {MODE_NAMES[mode]}
                </button>
              ))}
            </Choice>
            <ArenaChoice arena={room.arena} onChange={onArenaChange} />
          </div>
        )}
        <button
          type="button"
          className="menu-primary"
          onClick={() => {
            if (!isReady) {
              onReady(true);
            }
            onWarmUp();
          }}
        >
          {isReady ? "Back to warm-up" : "Ready up"}
        </button>
        <p className="menu-hint">
          {isHost || !room.arena
            ? ""
            : `${MODE_NAMES[room.mode]} on ${ARENAS[room.arena].name}. `}
          {describeGoal(room.mode)}. Warm up in the arena until everyone is
          ready.
        </p>
        <nav className="menu-list" aria-label="Lobby">
          {room.mode === "teams" && (
            <button
              type="button"
              onClick={() => onTeamChange(team === 1 ? 2 : 1)}
            >
              Switch team
            </button>
          )}
          {isReady && (
            <button type="button" data-back onClick={() => onReady(false)}>
              Not ready yet
            </button>
          )}
          <button type="button" data-back onClick={onLeave}>
            Leave room
          </button>
        </nav>
      </div>
    </div>
  );
}

function InviteLink({ code }: { readonly code: string }) {
  const [isCopied, setIsCopied] = useState(false);
  const linkRef = useRef<HTMLInputElement | null>(null);
  const link = inviteLinkFor(code);

  useEffect(() => {
    if (!isCopied) {
      return;
    }
    const timer = window.setTimeout(() => setIsCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [isCopied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setIsCopied(true);
    } catch {
      // No clipboard access (plain http): leave the link selected to copy.
      linkRef.current?.focus();
      linkRef.current?.select();
    }
  };

  return (
    <div className="invite">
      <div className="menu-row">
        <input ref={linkRef} aria-label="Invite link" readOnly value={link} />
        <button type="button" className="secondary" onClick={() => void copy()}>
          {isCopied ? "Copied" : "Copy invite"}
        </button>
      </div>
      <p className="menu-hint">
        Or tell them the code: <strong>{code}</strong>
      </p>
    </div>
  );
}
