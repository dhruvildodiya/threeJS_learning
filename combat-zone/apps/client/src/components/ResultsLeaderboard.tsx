import type { ResultsLeaderboardRow } from "../players/matchResultsUtils";

export interface ResultsLeaderboardProps {
  readonly rows: readonly ResultsLeaderboardRow[];
}

export function ResultsLeaderboard({ rows }: ResultsLeaderboardProps) {
  const winnerCount = rows.reduce(
    (count, row) => count + (row.isWinner ? 1 : 0),
    0
  );

  return (
    <div className="results-leaderboard-wrap">
      <table className="results-leaderboard" aria-label="Final Match Leaderboard">
        <thead>
          <tr>
            <th className="results-col-rank">Rank</th>
            <th className="results-col-player">Player</th>
            <th className="num">Kills</th>
            <th className="num">Deaths</th>
            <th className="num">Score</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={5} className="results-leaderboard-empty">
                No final player statistics available
              </td>
            </tr>
          ) : (
            rows.map((row) => {
              const rowClasses = ["results-row"];
              if (row.isWinner) {
                rowClasses.push("results-row-winner");
              } else if (row.isFirstPlace) {
                rowClasses.push("results-row-first");
              }
              if (row.isLocal) {
                rowClasses.push("results-row-local");
              }

              return (
                <tr key={row.sessionId} className={rowClasses.join(" ")}>
                  <td className="results-col-rank">
                    <span
                      className={
                        row.isWinner || row.isFirstPlace
                          ? "results-rank-badge results-rank-first"
                          : "results-rank-badge"
                      }
                    >
                      #{row.rank}
                    </span>
                  </td>
                  <td className="results-player-cell">
                    <span className="results-player-name">
                      {row.displayName}
                    </span>
                    {row.isWinner && (
                      <span className="results-winner-badge">
                        {winnerCount > 1 ? "TIED" : "WIN"}
                      </span>
                    )}
                    {row.isLocal && (
                      <span className="scoreboard-you-badge">YOU</span>
                    )}
                  </td>
                  <td className="num">{row.kills}</td>
                  <td className="num">{row.deaths}</td>
                  <td className="num results-score-cell">{row.score}</td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
