export interface StandingsRow {
  readonly sessionId: string;
  readonly rank: number;
  readonly displayName: string;
  readonly kills: number;
  readonly deaths: number;
  readonly isLocal: boolean;
}

export interface StandingsTableProps {
  readonly rows: readonly StandingsRow[];
}

/** Shared by the scoreboard during a match and the results after it. */
export function StandingsTable({ rows }: StandingsTableProps) {
  return (
    <table className="standings">
      <thead>
        <tr>
          <th className="standings-rank">
            <span className="visually-hidden">Rank</span>
          </th>
          <th>Player</th>
          <th className="num">Kills</th>
          <th className="num">Deaths</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr
            key={row.sessionId}
            className={row.isLocal ? "standings-you" : undefined}
          >
            <td className="standings-rank">{row.rank}</td>
            <td>
              {row.displayName}
              {row.isLocal && " (you)"}
            </td>
            <td className="num">
              <strong>{row.kills}</strong>
            </td>
            <td className="num">{row.deaths}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
