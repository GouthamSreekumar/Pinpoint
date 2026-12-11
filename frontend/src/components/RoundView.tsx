import { useEffect, useMemo, useState } from 'react';
import { Award, Check, Clock } from 'lucide-react';
import { LatLng, PlayerInfo, RoundState } from '../types';
import { formatTimeRemaining } from '../utils/helpers';
import { GuessMap } from './GuessMap';
import { PanoramaViewer } from './PanoramaViewer';

interface RoundViewProps {
  roundState: RoundState;
  players: PlayerInfo[];
  currentNickname: string;
  hasGuessed: boolean;
  onSubmitGuess: (lat: number, lng: number) => void;
}

function toEpochMs(ts: number): number {
  return ts > 0 && ts < 1e12 ? ts * 1000 : ts;
}

function getClockOffsetMs(serverTime: number | null | undefined): number {
  if (typeof serverTime === 'number' && Number.isFinite(serverTime) && serverTime > 0) {
    return toEpochMs(serverTime) - Date.now();
  }
  return 0;
}

function calcSecondsLeft(
  deadline: number | null | undefined,
  clockOffsetMs: number
): number | null {
  if (typeof deadline !== 'number' || !Number.isFinite(deadline) || deadline <= 0) {
    return null;
  }
  const remainingMs = toEpochMs(deadline) - (Date.now() + clockOffsetMs);
  return Math.max(0, Math.ceil(remainingMs / 1000));
}

export function RoundView({
  roundState,
  players,
  currentNickname,
  hasGuessed,
  onSubmitGuess,
}: RoundViewProps) {
  const [selectedGuess, setSelectedGuess] = useState<LatLng | null>(null);
  const clockOffsetMs = useMemo(
    () => getClockOffsetMs(roundState.server_time),
    [roundState.round, roundState.deadline, roundState.server_time]
  );
  const [secondsLeft, setSecondsLeft] = useState<number | null>(() =>
    calcSecondsLeft(roundState.deadline, clockOffsetMs)
  );

  // Reset local pin whenever a new round starts
  useEffect(() => {
    setSelectedGuess(null);
  }, [roundState.round, roundState.image_id]);

  // Synchronize countdown against server deadline every 250ms; hide when no timer
  useEffect(() => {
    if (roundState.deadline === null || roundState.deadline === undefined) {
      setSecondsLeft(null);
      return;
    }

    const updateRemaining = () => {
      setSecondsLeft(calcSecondsLeft(roundState.deadline, clockOffsetMs));
    };

    updateRemaining();
    const interval = window.setInterval(updateRemaining, 250);
    return () => window.clearInterval(interval);
  }, [roundState.deadline, clockOffsetMs]);

  const guessedSet = useMemo(
    () => new Set(roundState.guessed_players.map((n) => n.toLowerCase())),
    [roundState.guessed_players]
  );

  const selfScore = useMemo(() => {
    const self = players.find(
      (p) => p.name.toLowerCase() === currentNickname.trim().toLowerCase()
    );
    return self?.score ?? 0;
  }, [players, currentNickname]);

  const handleLockInGuess = () => {
    if (!selectedGuess || hasGuessed) return;
    onSubmitGuess(selectedGuess.lat, selectedGuess.lng);
  };

  const isUrgent = secondsLeft !== null && secondsLeft <= 15;
  const roundKey = `${roundState.round}-${roundState.image_id}`;

  return (
    <div className="round-shell">
      <PanoramaViewer
        imageId={roundState.image_id}
        allowMoving={roundState.allow_moving}
      />

      <header className="round-hud">
        <div className="hud-left">
          <div className="hud-pill hud-round">
            Round <strong>{roundState.round}</strong> / {roundState.total_rounds}
          </div>
          <div className="hud-pill hud-score">
            <Award size={14} />
            <strong>{selfScore.toLocaleString()}</strong> pts
          </div>
        </div>

        {secondsLeft !== null && (
          <div className={`hud-timer ${isUrgent ? 'timer-urgent' : ''}`}>
            <Clock size={16} />
            <span>{formatTimeRemaining(secondsLeft)}</span>
          </div>
        )}

        <div className="hud-players">
          {players.map((p) => {
            const guessed = guessedSet.has(p.name.toLowerCase());
            return (
              <div
                key={p.name}
                className={`hud-player-chip ${guessed ? 'guessed' : ''} ${
                  p.connected ? '' : 'offline'
                }`}
                title={
                  guessed
                    ? `${p.name} guessed`
                    : p.connected
                      ? `${p.name} is thinking`
                      : `${p.name} disconnected`
                }
              >
                <span
                  className="player-dot"
                  style={{ backgroundColor: p.color }}
                />
                <span className="hud-player-name">{p.name}</span>
                {guessed && <Check size={13} className="guessed-check" />}
              </div>
            );
          })}
        </div>
      </header>

      <GuessMap
        roundKey={roundKey}
        selectedGuess={selectedGuess}
        hasGuessed={hasGuessed}
        onSelectGuess={setSelectedGuess}
        onSubmitGuess={handleLockInGuess}
      />
    </div>
  );
}
