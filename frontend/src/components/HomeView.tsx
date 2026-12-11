import { FormEvent, useState } from 'react';
import { Compass, Globe2, Plus, ArrowRight, User, Users } from 'lucide-react';

interface HomeViewProps {
  initialRoomCode?: string;
  initialNickname?: string;
  initialError?: string | null;
  onEnterRoom: (
    roomCode: string,
    nickname: string,
    options?: { solo?: boolean }
  ) => void;
}

export function HomeView({
  initialRoomCode = '',
  initialNickname = '',
  initialError = null,
  onEnterRoom,
}: HomeViewProps) {
  const [nickname, setNickname] = useState(initialNickname);
  const [joinCode, setJoinCode] = useState(initialRoomCode);
  const [creating, setCreating] = useState(false);
  const [startingSolo, setStartingSolo] = useState(false);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(initialError);

  const validateNick = (fallback?: string): string | null => {
    const trimmed = nickname.trim() || fallback || '';
    if (!trimmed) {
      setError('Enter a nickname first.');
      return null;
    }
    if (trimmed.length > 24) {
      setError('Nickname must be 24 characters or fewer.');
      return null;
    }
    return trimmed;
  };

  const handleCreateRoom = async () => {
    const cleanNick = validateNick();
    if (!cleanNick) return;

    setError(null);
    setCreating(true);
    try {
      const res = await fetch('/api/rooms', { method: 'POST' });
      if (!res.ok) {
        throw new Error('Could not create a room.');
      }
      const data = (await res.json()) as { room_code: string };
      onEnterRoom(data.room_code, cleanNick);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create room.');
    } finally {
      setCreating(false);
    }
  };

  const handlePlaySolo = async () => {
    const cleanNick = validateNick('Explorer');
    if (!cleanNick) return;

    setError(null);
    setStartingSolo(true);
    try {
      const res = await fetch('/api/rooms', { method: 'POST' });
      if (!res.ok) {
        throw new Error('Could not start solo game.');
      }
      const data = (await res.json()) as { room_code: string };
      onEnterRoom(data.room_code, cleanNick, { solo: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start solo game.');
    } finally {
      setStartingSolo(false);
    }
  };

  const handleJoinRoom = async (e: FormEvent) => {
    e.preventDefault();
    const cleanNick = validateNick();
    if (!cleanNick) return;

    const cleanCode = joinCode.trim().toUpperCase();
    if (cleanCode.length < 4) {
      setError('Enter the 6-character room code.');
      return;
    }

    setError(null);
    setJoining(true);
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(cleanCode)}`);
      if (res.status === 404) {
        setError(`Room "${cleanCode}" was not found.`);
        return;
      }
      if (!res.ok) {
        throw new Error('Could not check room.');
      }
      onEnterRoom(cleanCode, cleanNick);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to join room.');
    } finally {
      setJoining(false);
    }
  };

  const isDirectJoinMode = Boolean(initialRoomCode);

  const isBusy = creating || joining || startingSolo;

  return (
    <div className="home-shell">
      <div className="home-backdrop" aria-hidden="true" />
      <main className="home-card">
        <div className="brand-header">
          <div className="brand-badge">
            <Globe2 size={28} />
          </div>
          <div>
            <h1>Friends GeoGuess</h1>
            <p className="brand-subtitle">
              Free live multiplayer &amp; solo street-view exploration
            </p>
          </div>
        </div>

        {error && (
          <div className="alert-error" role="alert">
            {error}
          </div>
        )}

        <div className="field-group">
          <label htmlFor="nickname-input">Your Nickname</label>
          <input
            id="nickname-input"
            type="text"
            maxLength={24}
            placeholder="e.g. ExplorerSam"
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            autoFocus
          />
        </div>

        {!isDirectJoinMode && (
          <>
            <div className="home-actions-grid">
              <button
                type="button"
                className="btn btn-primary btn-lg btn-full"
                onClick={handleCreateRoom}
                disabled={isBusy}
              >
                <Plus size={18} />
                {creating ? 'Creating room...' : 'Create New Room'}
              </button>

              <button
                type="button"
                className="btn btn-secondary btn-lg btn-full"
                onClick={handlePlaySolo}
                disabled={isBusy}
              >
                <User size={18} />
                {startingSolo ? 'Starting solo...' : 'Play Solo'}
              </button>
            </div>

            <div className="divider">
              <span>or join an existing room</span>
            </div>
          </>
        )}

        <form onSubmit={handleJoinRoom} className="join-form">
          <div className="field-group">
            <label htmlFor="room-code-input">Room Code</label>
            <div className="join-row">
              <input
                id="room-code-input"
                type="text"
                maxLength={8}
                placeholder="ABC123"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                className="code-input"
              />
              <button
                type="submit"
                className={`btn ${isDirectJoinMode ? 'btn-primary' : 'btn-secondary'}`}
                disabled={isBusy}
              >
                {joining ? 'Joining...' : 'Join'}
                <ArrowRight size={17} />
              </button>
            </div>
          </div>
        </form>

        {isDirectJoinMode && (
          <button
            type="button"
            className="btn btn-ghost btn-full"
            onClick={handleCreateRoom}
            disabled={isBusy}
          >
            Or create a brand new room instead
          </button>
        )}

        <footer className="home-features">
          <span>
            <Compass size={15} /> Real Mapillary Street View
          </span>
          <span>
            <Users size={15} /> Live Room Sync
          </span>
        </footer>
      </main>
    </div>
  );
}
