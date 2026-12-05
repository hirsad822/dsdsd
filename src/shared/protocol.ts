export type PlayerSlot = 1 | 2;

export type AnimState = 'idle' | 'run' | 'jump' | 'fall' | 'dangle';

export interface PlayerNetState {
  slot: PlayerSlot;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  grounded: boolean;
  anim: AnimState;
  seq: number;
  sentAt: number;
}

export interface RoomPlayerInfo {
  slot: PlayerSlot;
  name: string;
  ready: boolean;
  connected: boolean;
}

export interface RoomSnapshot {
  code: string;
  status: 'lobby' | 'playing' | 'won';
  checkpointsEnabled: boolean;
  currentCheckpointIndex: number;
  matchStartTime: number;
  serverNow: number;
  finishTimeMs: number | null;
  players: RoomPlayerInfo[];
}

export type ClientMessage =
  | { type: 'ping'; clientTime: number }
  | { type: 'create_room'; playerName: string }
  | { type: 'join_room'; code: string; playerName: string }
  | { type: 'leave_room' }
  | { type: 'set_ready'; ready: boolean }
  | { type: 'update_settings'; checkpointsEnabled: boolean }
  | { type: 'start_game' }
  | { type: 'restart_game' }
  | { type: 'player_state'; state: PlayerNetState }
  | { type: 'checkpoint_touch'; index: number }
  | { type: 'request_respawn' }
  | { type: 'pull_partner'; dx: number; dy: number; dz: number }
  | { type: 'summit_touch'; onSummit: boolean }
  | { type: 'ping_beacon'; x: number; y: number; z: number };

export type ServerMessage =
  | { type: 'pong'; clientTime: number; serverNow: number }
  | { type: 'error'; message: string; code?: string }
  | { type: 'room_joined'; slot: PlayerSlot; room: RoomSnapshot }
  | { type: 'room_updated'; room: RoomSnapshot }
  | { type: 'game_started'; room: RoomSnapshot }
  | { type: 'partner_state'; state: PlayerNetState }
  | { type: 'checkpoint_unlocked'; index: number; bySlot: PlayerSlot }
  | { type: 'respawn_all'; checkpointIndex: number; matchReset?: boolean }
  | { type: 'partner_pull'; dx: number; dy: number; dz: number }
  | { type: 'summit_status'; p1OnSummit: boolean; p2OnSummit: boolean }
  | { type: 'match_won'; finishTimeMs: number }
  | { type: 'partner_ping'; x: number; y: number; z: number };

export const GAME_CONSTANTS = {
  CHAIN_MAX_LENGTH: 6.8,
  CHAIN_SOFT_ZONE: 5.2,
  PLAYER_RADIUS: 0.42,
  PLAYER_HEIGHT: 1.75,
  GRAVITY: -26.0,
  MOVE_SPEED: 7.4,
  SPRINT_SPEED: 10.2,
  JUMP_VELOCITY: 11.4,
  COYOTE_TIME: 0.13,
  JUMP_BUFFER_TIME: 0.14,
  MAX_AIR_CONTROL: 0.68,
  SUMMIT_ALTITUDE: 355,
} as const;

export interface BiomeDefinition {
  id: string;
  minY: number;
  maxY: number;
  nameFa: string;
  nameEn: string;
  accentHex: string;
  skyHex: string;
  fogHex: string;
}

export const BIOMES: BiomeDefinition[] = [
  {
    id: 'harbor',
    minY: -20,
    maxY: 56,
    nameFa: 'اسکله آفتابی',
    nameEn: 'Sunlit Timber Harbor',
    accentHex: '#f59e0b',
    skyHex: '#8ecae6',
    fogHex: '#a9d6e5',
  },
  {
    id: 'foundry',
    minY: 56,
    maxY: 118,
    nameFa: 'کارگاه فولادی',
    nameEn: 'Iron Foundry & Cranes',
    accentHex: '#fb7185',
    skyHex: '#7aa6c2',
    fogHex: '#93b7cc',
  },
  {
    id: 'gardens',
    minY: 118,
    maxY: 180,
    nameFa: 'باغ‌های معلق',
    nameEn: 'Hanging Sky Gardens',
    accentHex: '#34d399',
    skyHex: '#68b0ab',
    fogHex: '#8ec5bf',
  },
  {
    id: 'metro',
    minY: 180,
    maxY: 242,
    nameFa: 'متروی نئونی',
    nameEn: 'Neon Sky-Metro',
    accentHex: '#22d3ee',
    skyHex: '#253359',
    fogHex: '#334473',
  },
  {
    id: 'volcano',
    minY: 242,
    maxY: 304,
    nameFa: 'برج آتشفشانی',
    nameEn: 'Obsidian Lava Spire',
    accentHex: '#f97316',
    skyHex: '#3c1e2a',
    fogHex: '#4f2735',
  },
  {
    id: 'citadel',
    minY: 304,
    maxY: 420,
    nameFa: 'قلعه ابرها و قله',
    nameEn: 'Celestial Cloud Citadel',
    accentHex: '#fde047',
    skyHex: '#1d2d50',
    fogHex: '#2b4170',
  },
];
