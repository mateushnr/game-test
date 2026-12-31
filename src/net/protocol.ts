import { DuelistId, DuelistRole, HitboxSpec, NpStatus } from '../data/duelistTypes';
import { DuelistVisualState } from '../entities/DuelistRig';
import { DuelOutcome, DuelStats } from '../entities/CombatManager';
import { SlashVfxTheme } from '../vfx/SwordSlashVfx';

export type RoomSeat = 'p1' | 'p2';
export type RoomPhase = 'WAITING' | 'SELECT' | 'DUEL' | 'RESULT';
export type RematchVote = 'same' | 'select' | null;

export interface PublicRoomSummary {
  id: string;
  name: string;
  hostName: string;
  guestName: string | null;
  playerCount: 1 | 2;
  phase: RoomPhase;
  createdAt: number;
}

export interface RoomSeatState {
  id: string;
  name: string;
  duelistId: DuelistId;
  ready: boolean;
  rematchVote: RematchVote;
}

export interface RoomStatePayload {
  id: string;
  name: string;
  phase: RoomPhase;
  matchId: number;
  p1: RoomSeatState | null;
  p2: RoomSeatState | null;
}

export interface DuelStartPayload {
  roomId: string;
  matchId: number;
  p1Name: string;
  p2Name: string;
  p1Duelist: DuelistId;
  p2Duelist: DuelistId;
}

export interface NetP2InputPacket {
  type: 'p2_input';
  seq: number;
  mx: number;
  mz: number;
  ax: number;
  az: number;
  hasAim: boolean;
  atk: boolean;
  skl: boolean;
  np: boolean;
  dsh: boolean;
  pry: boolean;
}

export interface NetDuelistState {
  duelistId: DuelistId;
  x: number;
  z: number;
  vx: number;
  vz: number;
  facing: number;
  state: DuelistVisualState;
  hp: number;
  maxHp: number;
  posture: number;
  maxPosture: number;
  isRegen: boolean;
  isStaggered: boolean;
  staggerRem: number;
  isInvuln: boolean;
  isDefeated: boolean;
  dashCd: number;
  skillCd: number;
  fifthFormRem: number;
  comboIndex: number;
  parryRem: number;
  counterRem: number;
  npCharge: number;
  npStatus: NpStatus;
  npLowHp: boolean;
  phaseTimer: number;
  phaseDuration: number;
  attackToken: number;
  hitFlash: number;
}

export interface NetProjectileState {
  id: number;
  attackerRole: DuelistRole;
  x: number;
  z: number;
  facing: number;
  width: number;
  slashColor: number;
  slashCoreColor: number;
}

export interface NetStatePacket {
  type: 'net_state';
  seq: number;
  p1: NetDuelistState;
  p2: NetDuelistState;
  projectiles: NetProjectileState[];
  npCutInFreezeRem: number;
  outcome: DuelOutcome;
  stats: DuelStats;
}

export type NetCombatEvent =
  | { kind: 'dash_start'; role: DuelistRole; x: number; z: number; dx: number; dz: number; color: number }
  | { kind: 'attack_windup'; role: DuelistRole; duelistId: DuelistId; isFinisher: boolean }
  | {
      kind: 'slash';
      originX: number;
      originZ: number;
      facing: number;
      hitbox: HitboxSpec;
      swingDir: -1 | 0 | 1;
      color: number;
      coreColor: number;
      theme: SlashVfxTheme;
      isEcho: boolean;
      isFinisher: boolean;
      height?: number;
    }
  | { kind: 'skill_windup'; duelistId: DuelistId }
  | { kind: 'fifth_form_activate'; x: number; z: number }
  | { kind: 'tsubame_wave_sfx'; waveIndex: number; x: number; z: number }
  | { kind: 'np_ready'; role: DuelistRole; x: number; z: number; color: number; lowHp: boolean }
  | {
      kind: 'np_activate';
      role: DuelistRole;
      duelistId: DuelistId;
      x: number;
      z: number;
      facing: number;
      windupSec: number;
    }
  | { kind: 'np_kurikara_wave'; x: number; z: number; facing: number; waveIdx: number; isFinal: boolean }
  | { kind: 'np_tsubame_cut'; x: number; z: number; angle: number; cutIdx: number }
  | { kind: 'parry_start'; role: DuelistRole }
  | { kind: 'parry_success'; role: DuelistRole; duelistId: DuelistId; x: number; z: number; color: number }
  | { kind: 'parry_whiff'; x: number; z: number }
  | { kind: 'stagger_break'; role: DuelistRole; x: number; z: number }
  | { kind: 'stagger_recover'; x: number; z: number }
  | { kind: 'iframe_dodge'; x: number; z: number }
  | { kind: 'hit_impact'; x: number; z: number; color: number; heavy: boolean; isNp: boolean; hitstopSec: number }
  | { kind: 'posture_insufficient'; role: DuelistRole; actionName: string; required: number }
  | { kind: 'np_unavailable'; role: DuelistRole }
  | { kind: 'cancel_telegraphs'; role: DuelistRole }
  | { kind: 'defeated'; role: DuelistRole; x: number; z: number };

export interface NetEventsPacket {
  type: 'net_events';
  events: NetCombatEvent[];
}

export interface DuelOverPacket {
  type: 'duel_over';
  matchId: number;
  winnerSeat: RoomSeat;
  stats: DuelStats;
}
