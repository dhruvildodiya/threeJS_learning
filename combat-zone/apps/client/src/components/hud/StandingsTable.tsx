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
  /** In a team match, instead of one list for everyone. */
  readonly teams?: readonly {
    readonly title: string;
    readonly score: number;
    readonly members: readonly StandingsRow[];
  }[];
}

/** Shared by the scoreboard during a match and the results after it. */
export function StandingsTable({ rows, teams }: StandingsTableProps) {
  const row = (entry: StandingsRow, rank: number) => (
    <tr
      key={entry.sessionId}
      className={entry.isLocal ? "standings-you" : undefined}
    >
      <td className="standings-rank">{rank}</td>
      <td>
        {entry.displayName}
        {entry.isLocal && " (you)"}
      </td>
      <td className="num">
        <strong>{entry.kills}</strong>
      </td>
      <td className="num">{entry.deaths}</td>
    </tr>
  );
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
      {teams ? (
        teams.map(({ title, score, members }) => (
          <tbody key={title}>
            <tr className="standings-team">
              <th colSpan={2} scope="rowgroup">
                {title}
              </th>
              <td className="num">
                <strong>{score}</strong>
              </td>
              <td />
            </tr>
            {members.map((entry, index) => row(entry, index + 1))}
          </tbody>
        ))
      ) : (
        <tbody>{rows.map((entry) => row(entry, entry.rank))}</tbody>
      )}
    </table>
  );
}
