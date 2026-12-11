import { useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  Crown,
  Footprints,
  Hash,
  Loader2,
  LogOut,
  Play,
  Users,
} from 'lucide-react';
import { GameSettings, Phase, PlayerInfo } from '../types';
import { copyToClipboard } from '../utils/helpers';

interface LobbyViewProps {
  roomCode: string;
  phase: Phase;
  players: PlayerInfo[];
  settings: GameSettings;
  isHost: boolean;
  currentNickname: string;
  onUpdateSettings: (partial: Partial<GameSettings>) => void;
  onStartGame: () => void;
  onLeaveRoom: () => void;
}

const ROUND_OPTIONS = [3, 5, 7, 10];
const TIME_OPTIONS: Array<{ label: string; value: number | null }> = [
  { label: '30s', value: 30 },
  { label: '60s', value: 60 },
  { label: '90s', value: 90 },
  { label: '120s', value: 120 },
  { label: '180s', value: 180 },
  { label: 'No timer', value: null },
];

export function LobbyView({
  roomCode,
  phase,
  players,
  settings,
  isHost,
  currentNickname,
  onUpdateSettings,
  onStartGame,
  onLeaveRoom,
}: LobbyViewProps) {
  const [copied, setCopied] = useState(false);

  const inviteUrl = `${window.location.origin}/room/${roomCode}`;
  const isFetching = phase === 'fetching';

  const handleCopyInvite = async () => {
    const ok = await copyToClipboard(inviteUrl);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="lobby-shell">
      <header className="lobby-topbar">
        <div className="lobby-brand">
          <span className="dot-live" />
          <span>Friends GeoGuess</span>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onLeaveRoom}>
          <LogOut size={15} />
          Leave
        </button>
      </header>

      <div className="lobby-grid">
        <section className="panel room-banner">
          <div className="room-code-block">
            <span className="eyebrow">Room Code</span>
            <div className="room-code-display">{roomCode}</div>
          </div>
          <div className="invite-actions">
            <div className="invite-url" title={inviteUrl}>
              {inviteUrl}
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleCopyInvite}
            >
              {copied ? <Check size={16} /> : <Copy size={16} />}
              {copied ? 'Copied!' : 'Copy Invite Link'}
            </button>
          </div>
        </section>

        <section className="panel players-panel">
          <div className="panel-heading">
            <Users size={18} />
            <h2>Players ({players.length})</h2>
          </div>
          <ul className="player-list">
            {players.map((player) => {
              const isSelf =
                player.name.toLowerCase() === currentNickname.trim().toLowerCase();
              return (
                <li
                  key={player.name}
                  className={`player-row ${player.connected ? '' : 'player-offline'}`}
                >
                  <div className="player-identity">
                    <span
                      className="player-dot"
                      style={{ backgroundColor: player.color }}
                    />
                    <span className="player-name">{player.name}</span>
                    {isSelf && <span className="badge badge-self">You</span>}
                    {player.is_host && (
                      <span className="badge badge-host">
                        <Crown size={12} /> Host
                      </span>
                    )}
                  </div>
                  <span
                    className={`status-pill ${
                      player.connected ? 'status-online' : 'status-away'
                    }`}
                  >
                    {player.connected ? 'Ready' : 'Reconnecting'}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="panel settings-panel">
          <div className="panel-heading">
            <Hash size={18} />
            <h2>Game Settings</h2>
            {!isHost && <span className="muted-note">Host controls settings</span>}
          </div>

          <div className="setting-block">
            <div className="setting-label">
              <span>Rounds</span>
              <strong>{settings.rounds} rounds</strong>
            </div>
            <div className="chip-row">
              {ROUND_OPTIONS.map((count) => (
                <button
                  key={count}
                  type="button"
                  disabled={!isHost || isFetching}
                  className={`chip ${settings.rounds === count ? 'chip-active' : ''}`}
                  onClick={() => onUpdateSettings({ rounds: count })}
                >
                  {count}
                </button>
              ))}
            </div>
          </div>

          <div className="setting-block">
            <div className="setting-label">
              <span>
                <Clock size={14} /> Time per round
              </span>
              <strong>
                {settings.time_limit ? `${settings.time_limit}s` : 'No timer'}
              </strong>
            </div>
            <div className="chip-row">
              {TIME_OPTIONS.map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  disabled={!isHost || isFetching}
                  className={`chip ${
                    settings.time_limit === opt.value ? 'chip-active' : ''
                  }`}
                  onClick={() => onUpdateSettings({ time_limit: opt.value })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="setting-block">
            <div className="setting-label">
              <span>
                <Footprints size={14} /> Movement
              </span>
              <strong>
                {settings.allow_moving ? 'Moving allowed' : 'No move (pan only)'}
              </strong>
            </div>
            <div className="chip-row">
              <button
                type="button"
                disabled={!isHost || isFetching}
                className={`chip ${settings.allow_moving ? 'chip-active' : ''}`}
                onClick={() => onUpdateSettings({ allow_moving: true })}
              >
                Moving allowed
              </button>
              <button
                type="button"
                disabled={!isHost || isFetching}
                className={`chip ${!settings.allow_moving ? 'chip-active' : ''}`}
                onClick={() => onUpdateSettings({ allow_moving: false })}
              >
                No move
              </button>
            </div>
          </div>

          <div className="lobby-footer">
            {isFetching ? (
              <div className="fetching-banner">
                <Loader2 size={18} className="spin" />
                <span>Finding locations...</span>
              </div>
            ) : isHost ? (
              <button
                type="button"
                className="btn btn-primary btn-lg btn-full"
                onClick={onStartGame}
                disabled={players.filter((p) => p.connected).length === 0}
              >
                <Play size={18} />
                Start Game
              </button>
            ) : (
              <div className="waiting-banner">
                Waiting for host to start the game...
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
