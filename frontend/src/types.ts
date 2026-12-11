export type Phase = 'lobby' | 'fetching' | 'round' | 'round_results' | 'game_over';

export interface GameSettings {
  rounds: number;
  time_limit: number | null;
  allow_moving: boolean;
}

export interface PlayerInfo {
  name: string;
  score: number;
  connected: boolean;
  is_host: boolean;
  color: string;
}

export interface LatLng {
  lat: number;
  lng: number;
}

export interface RoundResultItem {
  name: string;
  color: string;
  guess: { lat: number; lng: number } | null;
  distance_km: number | null;
  points: number;
  total_score: number;
}

export interface LeaderboardItem {
  rank: number;
  name: string;
  color: string;
  total_score: number;
  connected: boolean;
  is_host: boolean;
}

export interface RoundState {
  round: number;
  total_rounds: number;
  image_id: string;
  deadline: number | null;
  server_time: number;
  allow_moving: boolean;
  guessed_players: string[];
}

export interface RoundEndState {
  round: number;
  total_rounds: number;
  is_last_round: boolean;
  answer: { lat: number; lng: number };
  results: RoundResultItem[];
}

export type ServerMessage =
  | {
      type: 'lobby_state';
      room_code: string;
      phase: 'lobby' | 'fetching';
      host: string | null;
      players: PlayerInfo[];
      settings: GameSettings;
    }
  | {
      type: 'game_started';
      total_rounds: number;
      settings: GameSettings;
      host: string | null;
      players: PlayerInfo[];
    }
  | {
      type: 'round_start';
      round: number;
      total_rounds: number;
      image_id: string;
      deadline: number | null;
      server_time: number;
      allow_moving: boolean;
      guessed_players: string[];
      host: string | null;
      players: PlayerInfo[];
    }
  | {
      type: 'player_guessed';
      name: string;
    }
  | {
      type: 'round_end';
      round: number;
      total_rounds: number;
      is_last_round: boolean;
      answer: { lat: number; lng: number };
      results: RoundResultItem[];
      host: string | null;
      players: PlayerInfo[];
    }
  | {
      type: 'game_over';
      total_rounds: number;
      leaderboard: LeaderboardItem[];
      host: string | null;
      players: PlayerInfo[];
    }
  | {
      type: 'players_update';
      host: string | null;
      players: PlayerInfo[];
    }
  | {
      type: 'error';
      message: string;
    };

export type ConnectionStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error';
