export type DuelistId = 'musashi' | 'kojirou';
export type DuelistRole = 'player' | 'ai';

export interface ArcHitboxSpec {
  shape: 'arc';
  /** Maximum reach from duelist center in meters */
  range: number;
  /** Total angular width of the slash cone in degrees */
  angleDeg: number;
  /** Optional forward offset along facing direction */
  forwardOffset?: number;
}

export interface RectHitboxSpec {
  shape: 'rect';
  /** Forward length of the linear hitbox in meters */
  range: number;
  /** Full lateral width in meters */
  width: number;
  /** Optional forward offset along facing direction */
  forwardOffset?: number;
}

export type HitboxSpec = ArcHitboxSpec | RectHitboxSpec;

export interface ComboHitData {
  id: string;
  name: string;
  postureCost: number;
  damage: number;
  postureDamage: number;
  windupSec: number;
  activeSec: number;
  recoverySec: number;
  /** Extra window after recovery begins where next combo step remains chained (0 on finisher) */
  comboWindowSec: number;
  /** Forward step during startup/swing in meters */
  lungeDistance: number;
  hitstopSec: number;
  knockback: number;
  hitbox: HitboxSpec;
  hand: 'right' | 'left' | 'both';
  /** 1 = right-to-left swing, -1 = left-to-right/upward swing, 0 = dual-X or thrust */
  swingDir: -1 | 0 | 1;
  slashColor: number;
  slashCoreColor: number;
}

export interface FifthFormSkillData {
  kind: 'fifth_form';
  name: string;
  shortName: string;
  postureCost: number;
  cooldownSec: number;
  windupSec: number;
  lungeDistance: number;
  lungeDurationSec: number;
  recoverySec: number;
  damage: number;
  postureDamage: number;
  hitstopSec: number;
  knockback: number;
  hitbox: HitboxSpec;
  buffDurationSec: number;
  echoDelaySec: number;
  echoDamageRatio: number;
  echoPostureDamageRatio: number;
  slashColor: number;
  slashCoreColor: number;
}

export interface TsubameKazeSkillData {
  kind: 'tsubame_kaze';
  name: string;
  shortName: string;
  postureCost: number;
  cooldownSec: number;
  windupSec: number;
  glideDistance: number;
  glideDurationSec: number;
  recoverySec: number;
  waveCount: number;
  waveIntervalSec: number;
  waveRange: number;
  waveSpeed: number;
  waveWidth: number;
  waveDamage: number;
  wavePostureDamage: number;
  hitstopSec: number;
  knockback: number;
  slashColor: number;
  slashCoreColor: number;
}

export type SkillSpec = FifthFormSkillData | TsubameKazeSkillData;

export type NpStatus = 'CHARGING' | 'READY' | 'CASTING' | 'SEALED';

export interface KurikaraNpData {
  kind: 'kurikara_tensho';
  name: string;
  shortName: string;
  subtitle: string;
  cutInImage: string;
  cutInTheme: 'crimson' | 'violet';
  playerWindupSec: number;
  aiWindupSec: number;
  activeDurationSec: number;
  playerRecoverySec: number;
  aiRecoverySec: number;
  /** Colossal corridor dimensions: 10m x 4.5m per GDD 4.2 */
  laneRange: number;
  laneWidth: number;
  forwardOffset: number;
  slashCount: number;
  slashIntervalSec: number;
  damagePerSlash: number;
  hitstopSec: number;
  knockback: number;
  primaryColor: number;
  secondaryColor: number;
  coreColor: number;
}

export interface TsubameGaeshiNpData {
  kind: 'tsubame_gaeshi';
  name: string;
  shortName: string;
  subtitle: string;
  cutInImage: string;
  cutInTheme: 'crimson' | 'violet';
  playerWindupSec: number;
  aiWindupSec: number;
  activeDurationSec: number;
  playerRecoverySec: number;
  aiRecoverySec: number;
  /** Total forward cage reach (~7.5m) & center overlap point */
  cageReach: number;
  convergenceDistance: number;
  laneLength: number;
  laneWidth: number;
  /** 3 simultaneous dimensional cut angles (deg) relative to facing */
  laneAnglesDeg: readonly [number, number, number];
  /** Tiny micro-stagger between the 3 cuts (0.025s) so 3x hit pops feel simultaneous & dodgeable */
  cutMicroIntervalSec: number;
  damagePerCut: number;
  hitstopSec: number;
  knockback: number;
  petalFreezeDurationSec: number;
  primaryColor: number;
  secondaryColor: number;
  coreColor: number;
}

export type NoblePhantasmSpec = KurikaraNpData | TsubameGaeshiNpData;

export interface DuelistAiHints {
  /** Preferred combat spacing band (meters) */
  preferredMinRange: number;
  preferredMaxRange: number;
  /** Distance within which AI commits to basic combo strikes */
  attackEngageRange: number;
  /** Effective min/max range for triggering standard Skill */
  skillMinRange: number;
  skillMaxRange: number;
  /** Effective min/max range for unleashing Noble Phantasm */
  npMinRange: number;
  npMaxRange: number;
  /** Base cadence pause between offensive decisions (seconds) */
  decisionCadenceMinSec: number;
  decisionCadenceMaxSec: number;
}

export interface DuelistProfile {
  id: DuelistId;
  displayName: string;
  subtitle: string;
  moveSpeed: number;
  /** Physical height in meters per Section 5 contract (Musashi ~1.72m, Kojirou ~1.95m) */
  height: number;
  parryName: string;
  /** Knockback applied to melee attacker when this duelist successfully parries */
  parryPushback: number;
  colors: {
    primary: number;
    secondary: number;
    accent: number;
    hair: number;
    skin: number;
    parryFlash: number;
    dashTrail: number;
    telegraph: number;
  };
  comboName: string;
  combo: [ComboHitData, ComboHitData, ComboHitData];
  skill: SkillSpec;
  noblePhantasm: NoblePhantasmSpec;
  aiHints: DuelistAiHints;
}
