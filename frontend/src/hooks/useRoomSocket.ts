import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ConnectionStatus,
  GameSettings,
  LeaderboardItem,
  Phase,
  PlayerInfo,
  RoundEndState,
  RoundState,
  ServerMessage,
} from '../types';
import { getTabClientId } from '../utils/helpers';

export interface RoomSocketState {
  connectionStatus: ConnectionStatus;
  fatalError: string | null;
  toastError: string | null;
  phase: Phase;
  players: PlayerInfo[];
  hostName: string | null;
  settings: GameSettings;
  roundState: RoundState | null;
  roundEndState: RoundEndState | null;
  leaderboard: LeaderboardItem[];
  totalRounds: number;
  hasGuessed: boolean;
  isHost: boolean;
  updateSettings: (settings: Partial<GameSettings>) => void;
  startGame: () => void;
  submitGuess: (lat: number, lng: number) => void;
  nextRound: () => void;
  playAgain: () => void;
  dismissToastError: () => void;
}

const DEFAULT_SETTINGS: GameSettings = {
  rounds: 5,
  time_limit: 120,
  allow_moving: true,
};

export function useRoomSocket(
  roomCode: string | null,
  nickname: string | null
): RoomSocketState {
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('idle');
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [toastError, setToastError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>('lobby');
  const [players, setPlayers] = useState<PlayerInfo[]>([]);
  const [hostName, setHostName] = useState<string | null>(null);
  const [settings, setSettings] = useState<GameSettings>(DEFAULT_SETTINGS);
  const [roundState, setRoundState] = useState<RoundState | null>(null);
  const [roundEndState, setRoundEndState] = useState<RoundEndState | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardItem[]>([]);
  const [totalRounds, setTotalRounds] = useState<number>(5);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const attemptRef = useRef<number>(0);
  const lastErrorRef = useRef<string | null>(null);
  const shouldReconnectRef = useRef<boolean>(true);

  const normalizedNick = nickname ? nickname.trim().toLowerCase() : '';

  const sendJson = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  useEffect(() => {
    if (!roomCode || !nickname || !nickname.trim()) {
      setConnectionStatus('idle');
      return;
    }

    let disposed = false;
    shouldReconnectRef.current = true;
    attemptRef.current = 0;
    lastErrorRef.current = null;
    setFatalError(null);
    setToastError(null);

    const clientId = getTabClientId();

    const clearReconnectTimer = () => {
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
    };

    const connect = (isReconnect: boolean) => {
      if (disposed) return;
      clearReconnectTimer();
      setConnectionStatus(isReconnect ? 'reconnecting' : 'connecting');

      const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const params = new URLSearchParams({
        name: nickname.trim(),
        client_id: clientId,
      });
      const url = `${wsProtocol}//${window.location.host}/ws/${encodeURIComponent(
        roomCode.toUpperCase()
      )}?${params.toString()}`;

      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        attemptRef.current = 0;
        lastErrorRef.current = null;
        setFatalError(null);
        setConnectionStatus('connected');
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        let msg: ServerMessage;
        try {
          msg = JSON.parse(event.data) as ServerMessage;
        } catch {
          return;
        }

        switch (msg.type) {
          case 'lobby_state': {
            setPhase(msg.phase);
            setPlayers(msg.players);
            setHostName(msg.host);
            setSettings(msg.settings);
            setTotalRounds(msg.settings.rounds);
            setRoundState(null);
            setRoundEndState(null);
            setLeaderboard([]);
            break;
          }
          case 'game_started': {
            setTotalRounds(msg.total_rounds);
            setSettings(msg.settings);
            setPlayers(msg.players);
            setHostName(msg.host);
            break;
          }
          case 'round_start': {
            setPhase('round');
            setPlayers(msg.players);
            setHostName(msg.host);
            setTotalRounds(msg.total_rounds);
            setRoundEndState(null);
            setRoundState({
              round: msg.round,
              total_rounds: msg.total_rounds,
              image_id: msg.image_id,
              deadline: msg.deadline,
              server_time: msg.server_time,
              allow_moving: msg.allow_moving,
              guessed_players: msg.guessed_players,
            });
            break;
          }
          case 'player_guessed': {
            setRoundState((prev) => {
              if (!prev) return prev;
              const alreadyListed = prev.guessed_players.some(
                (n) => n.toLowerCase() === msg.name.toLowerCase()
              );
              if (alreadyListed) return prev;
              return {
                ...prev,
                guessed_players: [...prev.guessed_players, msg.name],
              };
            });
            break;
          }
          case 'round_end': {
            setPhase('round_results');
            setPlayers(msg.players);
            setHostName(msg.host);
            setTotalRounds(msg.total_rounds);
            setRoundEndState({
              round: msg.round,
              total_rounds: msg.total_rounds,
              is_last_round: msg.is_last_round,
              answer: msg.answer,
              results: msg.results,
            });
            break;
          }
          case 'game_over': {
            setPhase('game_over');
            setPlayers(msg.players);
            setHostName(msg.host);
            setTotalRounds(msg.total_rounds);
            setLeaderboard(msg.leaderboard);
            break;
          }
          case 'players_update': {
            setPlayers(msg.players);
            setHostName(msg.host);
            break;
          }
          case 'error': {
            lastErrorRef.current = msg.message;
            setToastError(msg.message);
            break;
          }
        }
      };

      ws.onclose = (event) => {
        if (disposed) return;
        wsRef.current = null;

        // 4000 = invalid/duplicate nickname, 4004 = room not found, 4001 = superseded by newer tab socket
        if (event.code === 4000 || event.code === 4004 || event.code === 4001) {
          shouldReconnectRef.current = false;
          setConnectionStatus('error');
          setFatalError(
            lastErrorRef.current ||
              (event.code === 4004
                ? 'Room not found.'
                : event.code === 4001
                  ? 'Session was replaced by a newer connection.'
                  : 'Unable to join room.')
          );
          return;
        }

        if (!shouldReconnectRef.current) return;

        const delayMs = Math.min(8000, 500 * Math.pow(2, attemptRef.current));
        attemptRef.current += 1;
        setConnectionStatus('reconnecting');
        reconnectTimerRef.current = window.setTimeout(() => {
          connect(true);
        }, delayMs);
      };

      ws.onerror = () => {
        // onclose will trigger reconnection with backoff
      };
    };

    connect(false);

    return () => {
      disposed = true;
      shouldReconnectRef.current = false;
      clearReconnectTimer();
      if (wsRef.current) {
        wsRef.current.close(1000, 'Leaving room');
        wsRef.current = null;
      }
    };
  }, [roomCode, nickname]);

  const updateSettings = useCallback(
    (partial: Partial<GameSettings>) => {
      sendJson({ type: 'update_settings', ...partial });
    },
    [sendJson]
  );

  const startGame = useCallback(() => {
    sendJson({ type: 'start_game' });
  }, [sendJson]);

  const submitGuess = useCallback(
    (lat: number, lng: number) => {
      sendJson({ type: 'guess', lat, lng });
    },
    [sendJson]
  );

  const nextRound = useCallback(() => {
    sendJson({ type: 'next_round' });
  }, [sendJson]);

  const playAgain = useCallback(() => {
    sendJson({ type: 'play_again' });
  }, [sendJson]);

  const dismissToastError = useCallback(() => {
    setToastError(null);
  }, []);

  const hasGuessed = Boolean(
    roundState &&
      normalizedNick &&
      roundState.guessed_players.some((n) => n.toLowerCase() === normalizedNick)
  );

  const isHost = Boolean(
    hostName && normalizedNick && hostName.toLowerCase() === normalizedNick
  );

  return {
    connectionStatus,
    fatalError,
    toastError,
    phase,
    players,
    hostName,
    settings,
    roundState,
    roundEndState,
    leaderboard,
    totalRounds,
    hasGuessed,
    isHost,
    updateSettings,
    startGame,
    submitGuess,
    nextRound,
    playAgain,
    dismissToastError,
  };
}
