import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2, WifiOff, X } from 'lucide-react';
import { GameOverView } from './components/GameOverView';
import { HomeView } from './components/HomeView';
import { LobbyView } from './components/LobbyView';
import { RoundResultsView } from './components/RoundResultsView';
import { RoundView } from './components/RoundView';
import { useRoomSocket } from './hooks/useRoomSocket';
import { getSavedRoomNickname, saveRoomNickname } from './utils/helpers';

function parseRoomFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/room\/([A-Za-z0-9_-]+)\/?$/i);
  return match ? match[1].toUpperCase() : null;
}

export function App() {
  const [routeRoomCode, setRouteRoomCode] = useState<string | null>(() =>
    parseRoomFromPath(window.location.pathname)
  );
  const [activeNickname, setActiveNickname] = useState<string | null>(() => {
    const code = parseRoomFromPath(window.location.pathname);
    if (!code) return null;
    const saved = getSavedRoomNickname(code);
    return saved || null;
  });

  const [configLoaded, setConfigLoaded] = useState<boolean>(false);
  const [configError, setConfigError] = useState<string | null>(null);
  const [homeError, setHomeError] = useState<string | null>(null);
  const [pendingSoloStart, setPendingSoloStart] = useState<boolean>(false);
  const soloTriggeredRef = useRef<boolean>(false);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/config')
      .then(async (res) => {
        if (!res.ok) throw new Error('Failed to load server configuration.');
        return (await res.json()) as { configured: boolean };
      })
      .then((data) => {
        if (cancelled) return;
        if (!data.configured) {
          setConfigError('Mapillary token is not configured on the server.');
        }
        setConfigLoaded(true);
      })
      .catch((err) => {
        if (cancelled) return;
        setConfigError(
          err instanceof Error ? err.message : 'Unable to reach backend server.'
        );
        setConfigLoaded(true);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const code = parseRoomFromPath(window.location.pathname);
      setRouteRoomCode(code);
      setActiveNickname(code ? getSavedRoomNickname(code) || null : null);
      setHomeError(null);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigateHome = useCallback((errorMsg: string | null = null) => {
    window.history.pushState({}, '', `/${window.location.search}`);
    soloTriggeredRef.current = false;
    setPendingSoloStart(false);
    setRouteRoomCode(null);
    setActiveNickname(null);
    setHomeError(errorMsg);
  }, []);

  const handleEnterRoom = useCallback(
    (roomCode: string, nickname: string, options?: { solo?: boolean }) => {
      const cleanCode = roomCode.trim().toUpperCase();
      const cleanNick = nickname.trim();
      saveRoomNickname(cleanNick, cleanCode);
      setHomeError(null);
      soloTriggeredRef.current = false;
      setPendingSoloStart(Boolean(options?.solo));
      setRouteRoomCode(cleanCode);
      setActiveNickname(cleanNick);
      const targetPath = `/room/${cleanCode}`;
      if (window.location.pathname !== targetPath) {
        window.history.pushState({}, '', `${targetPath}${window.location.search}`);
      }
    },
    []
  );

  const socket = useRoomSocket(routeRoomCode, activeNickname);

  // Auto-start game immediately when launching from "Play Solo"
  useEffect(() => {
    if (!pendingSoloStart) return;
    if (socket.toastError || socket.fatalError) {
      soloTriggeredRef.current = false;
      setPendingSoloStart(false);
      return;
    }
    if (
      !soloTriggeredRef.current &&
      socket.connectionStatus === 'connected' &&
      socket.phase === 'lobby' &&
      socket.isHost
    ) {
      soloTriggeredRef.current = true;
      socket.startGame();
    } else if (socket.phase === 'round') {
      soloTriggeredRef.current = false;
      setPendingSoloStart(false);
    }
  }, [
    pendingSoloStart,
    socket.connectionStatus,
    socket.phase,
    socket.isHost,
    socket.toastError,
    socket.fatalError,
    socket.startGame,
  ]);

  if (!configLoaded) {
    return (
      <div className="fullscreen-center">
        <Loader2 size={32} className="spin" />
        <p>Connecting...</p>
      </div>
    );
  }

  if (configError) {
    return (
      <div className="fullscreen-center">
        <div className="error-card">
          <AlertCircle size={28} />
          <h2>Configuration Error</h2>
          <p>{configError}</p>
        </div>
      </div>
    );
  }

  // Show Home / Join form if not inside a room or missing nickname for this room
  if (!routeRoomCode || !activeNickname) {
    return (
      <HomeView
        initialRoomCode={routeRoomCode ?? ''}
        initialNickname={getSavedRoomNickname()}
        initialError={homeError}
        onEnterRoom={handleEnterRoom}
      />
    );
  }

  // If server rejected the room or nickname permanently, let user fix it on Home/Join form
  if (socket.connectionStatus === 'error' && socket.fatalError) {
    return (
      <HomeView
        initialRoomCode={routeRoomCode}
        initialNickname={activeNickname}
        initialError={socket.fatalError}
        onEnterRoom={handleEnterRoom}
      />
    );
  }

  // Initial WebSocket handshake
  if (socket.connectionStatus === 'connecting' || socket.connectionStatus === 'idle') {
    return (
      <div className="fullscreen-center">
        <Loader2 size={32} className="spin" />
        <p>Connecting to room {routeRoomCode}...</p>
      </div>
    );
  }

  return (
    <div className="app-root">
      {socket.connectionStatus === 'reconnecting' && (
        <div className="reconnect-banner" role="status">
          <WifiOff size={15} />
          <span>Connection lost — reconnecting...</span>
        </div>
      )}

      {socket.toastError && (
        <div className="toast-error" role="alert">
          <AlertCircle size={16} />
          <span>{socket.toastError}</span>
          <button
            type="button"
            className="toast-close"
            onClick={socket.dismissToastError}
            aria-label="Dismiss error"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {pendingSoloStart && (socket.phase === 'lobby' || socket.phase === 'fetching') && (
        <div className="fullscreen-center">
          <Loader2 size={32} className="spin" />
          <p>Finding locations...</p>
        </div>
      )}

      {!pendingSoloStart &&
        (socket.phase === 'lobby' || socket.phase === 'fetching') && (
          <LobbyView
            roomCode={routeRoomCode}
            phase={socket.phase}
            players={socket.players}
            settings={socket.settings}
            isHost={socket.isHost}
            currentNickname={activeNickname}
            onUpdateSettings={socket.updateSettings}
            onStartGame={socket.startGame}
            onLeaveRoom={() => navigateHome()}
          />
        )}

      {socket.phase === 'round' && socket.roundState && (
        <RoundView
          roundState={socket.roundState}
          players={socket.players}
          currentNickname={activeNickname}
          hasGuessed={socket.hasGuessed}
          onSubmitGuess={socket.submitGuess}
        />
      )}

      {socket.phase === 'round_results' && socket.roundEndState && (
        <RoundResultsView
          roundEnd={socket.roundEndState}
          isHost={socket.isHost}
          currentNickname={activeNickname}
          onNextRound={socket.nextRound}
        />
      )}

      {socket.phase === 'game_over' && (
        <GameOverView
          leaderboard={socket.leaderboard}
          totalRounds={socket.totalRounds}
          isHost={socket.isHost}
          currentNickname={activeNickname}
          onPlayAgain={socket.playAgain}
          onLeaveRoom={() => navigateHome()}
        />
      )}
    </div>
  );
}

export default App;
