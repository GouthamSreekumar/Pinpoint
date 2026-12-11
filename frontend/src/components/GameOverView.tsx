import { Crown, RotateCcw, Trophy } from 'lucide-react';
import { LeaderboardItem } from '../types';

interface GameOverViewProps {
  leaderboard: LeaderboardItem[];
  totalRounds: number;
  isHost: boolean;
  currentNickname: string;
  onPlayAgain: () => void;
  onLeaveRoom: () => void;
}

export function GameOverView({
  leaderboard,
  totalRounds,
  isHost,
  currentNickname,
  onPlayAgain,
  onLeaveRoom,
}: GameOverViewProps) {
  const winner = leaderboard[0];
  const maxPossible = totalRounds * 5000;

  return (
    <div className="gameover-shell">
      <main className="gameover-card">
        <div className="winner-banner">
          <div className="trophy-badge">
            <Trophy size={34} />
          </div>
          <span className="eyebrow">
            Game Complete · {totalRounds} {totalRounds === 1 ? 'Round' : 'Rounds'}
          </span>
          {winner ? (
            <>
              <h1>{winner.name} wins!</h1>
              <p className="winner-score">
                {winner.total_score.toLocaleString()} / {maxPossible.toLocaleString()} pts
              </p>
            </>
          ) : (
            <h1>Final Leaderboard</h1>
          )}
        </div>

        <ul className="leaderboard-list">
          {leaderboard.map((entry) => {
            const isSelf =
              entry.name.toLowerCase() === currentNickname.trim().toLowerCase();
            const isFirst = entry.rank === 1;
            return (
              <li
                key={entry.name}
                className={`leaderboard-row ${isFirst ? 'leaderboard-winner' : ''} ${
                  isSelf ? 'leaderboard-self' : ''
                }`}
              >
                <div className="lb-left">
                  <span className={`lb-rank rank-${entry.rank}`}>
                    {isFirst ? <Crown size={17} /> : `#${entry.rank}`}
                  </span>
                  <span
                    className="player-dot"
                    style={{ backgroundColor: entry.color }}
                  />
                  <span className="lb-name">{entry.name}</span>
                  {isSelf && <span className="badge badge-self">You</span>}
                </div>
                <div className="lb-score">
                  {entry.total_score.toLocaleString()} <span>pts</span>
                </div>
              </li>
            );
          })}
        </ul>

        <div className="gameover-actions">
          {isHost ? (
            <button
              type="button"
              className="btn btn-primary btn-lg btn-full"
              onClick={onPlayAgain}
            >
              <RotateCcw size={18} /> Play Again
            </button>
          ) : (
            <div className="waiting-banner">
              Waiting for host to start a rematch...
            </div>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-full"
            onClick={onLeaveRoom}
          >
            Back to Home
          </button>
        </div>
      </main>
    </div>
  );
}
