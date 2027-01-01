import { ARENAS, ARENA_IDS, type ArenaId } from "@combat-zone/game-config";
import { Choice } from "./Choice";

export function ArenaChoice({
  arena,
  onChange,
}: {
  readonly arena: ArenaId | null;
  readonly onChange: (arena: ArenaId) => void;
}) {
  return (
    <Choice label="Map">
      {ARENA_IDS.map((id) => (
        <button
          key={id}
          type="button"
          className="secondary"
          aria-pressed={arena === id}
          onClick={() => onChange(id)}
        >
          {ARENAS[id].name}
        </button>
      ))}
    </Choice>
  );
}
