import * as THREE from 'three';
import { ARENA_CONFIG } from '../data/arena';
import { COMBAT_CONSTANTS } from '../data/combatConstants';
import {
  ComboHitData,
  DUELIST_PROFILES,
  DuelistId,
  DuelistProfile,
  DuelistRole,
  FifthFormSkillData,
  NoblePhantasmSpec,
  NpStatus,
  SkillSpec,
  TsubameKazeSkillData,
} from '../data/duelistProfiles';
import { PostureSystem } from './PostureSystem';
import { DuelistRig, DuelistVisualState } from './DuelistRig';
import { NetDuelistState } from '../net/protocol';

export type DuelistCombatMode = 'solo' | 'pvp';

export type DuelistActionEvent =
  | { type: 'dash_start'; role: DuelistRole; position: THREE.Vector3; direction: THREE.Vector3; color: number }
  | { type: 'parry_start'; role: DuelistRole; position: THREE.Vector3; facingAngle: number }
  | { type: 'parry_success'; role: DuelistRole; position: THREE.Vector3; color: number; pushback: number }
  | { type: 'parry_whiff'; role: DuelistRole; position: THREE.Vector3; brokePosture: boolean }
  | { type: 'parry_recoil'; role: DuelistRole; position: THREE.Vector3; brokePosture: boolean }
  | { type: 'stagger_break'; role: DuelistRole; position: THREE.Vector3 }
  | { type: 'stagger_recover'; role: DuelistRole; position: THREE.Vector3 }
  | { type: 'iframe_dodge'; role: DuelistRole; position: THREE.Vector3 }
  | { type: 'posture_insufficient'; role: DuelistRole; actionName: string; required: number }
  | {
      type: 'attack_windup';
      role: DuelistRole;
      position: THREE.Vector3;
      facingAngle: number;
      hit: ComboHitData;
      comboIndex: number;
      durationSec: number;
    }
  | {
      type: 'attack_execute';
      role: DuelistRole;
      position: THREE.Vector3;
      facingAngle: number;
      hit: ComboHitData;
      comboIndex: number;
      damage: number;
      postureDamage: number;
      fifthFormActive: boolean;
    }
  | {
      type: 'skill_windup';
      role: DuelistRole;
      position: THREE.Vector3;
      facingAngle: number;
      skill: SkillSpec;
      durationSec: number;
    }
  | {
      type: 'skill_fifth_form_execute';
      role: DuelistRole;
      position: THREE.Vector3;
      facingAngle: number;
      skill: FifthFormSkillData;
      damage: number;
      postureDamage: number;
    }
  | {
      type: 'skill_tsubame_wave';
      role: DuelistRole;
      position: THREE.Vector3;
      facingAngle: number;
      skill: TsubameKazeSkillData;
      waveIndex: number;
      damage: number;
      postureDamage: number;
    }
  | {
      type: 'np_ready';
      role: DuelistRole;
      reason: 'charge' | 'low_hp';
      np: NoblePhantasmSpec;
    }
  | {
      type: 'np_activate';
      role: DuelistRole;
      position: THREE.Vector3;
      facingAngle: number;
      np: NoblePhantasmSpec;
      windupSec: number;
    }
  | {
      type: 'np_execute';
      role: DuelistRole;
      position: THREE.Vector3;
      facingAngle: number;
      np: NoblePhantasmSpec;
      damageMultiplier: number;
    }
  | {
      type: 'np_unavailable';
      role: DuelistRole;
      status: NpStatus;
      charge: number;
    }
  | {
      type: 'hit_taken';
      role: DuelistRole;
      position: THREE.Vector3;
      damage: number;
      postureDamage: number;
      unblockable: boolean;
      parryBroken: boolean;
      brokePosture: boolean;
      defeated: boolean;
    }
  | { type: 'defeated'; role: DuelistRole; position: THREE.Vector3 };

export interface DuelistInputFrame {
  moveWorldDir: THREE.Vector3;
  aimWorldPoint: THREE.Vector3;
  hasAimPoint: boolean;
  attackPressed: boolean;
  skillPressed: boolean;
  npPressed: boolean;
  dashPressed: boolean;
  parryPressed: boolean;
}

export interface IncomingStrikePayload {
  damage: number;
  postureDamage: number;
  knockback: number;
  unblockable: boolean;
  guaranteedStagger?: boolean;
  sourcePos: THREE.Vector3;
  isProjectile: boolean;
}

export interface StrikeResolution {
  outcome: 'parried' | 'dodged' | 'hit' | 'ignored';
  parryPushback: number;
  parryBroken: boolean;
  brokePosture: boolean;
  defeated: boolean;
}

export interface DuelistSnapshot {
  role: DuelistRole;
  profile: DuelistProfile;
  state: DuelistVisualState;
  hp: number;
  maxHp: number;
  posture: number;
  maxPosture: number;
  isRegeneratingPosture: boolean;
  isStaggered: boolean;
  staggerRemaining: number;
  isInvulnerable: boolean;
  isDefeated: boolean;
  dashCooldownRemaining: number;
  dashCooldownTotal: number;
  skillCooldownRemaining: number;
  skillCooldownTotal: number;
  fifthFormRemaining: number;
  fifthFormTotal: number;
  comboIndex: number;
  parryWindowRemaining: number;
  counterWindowRemaining: number;
  npCharge: number;
  npMax: number;
  npStatus: NpStatus;
  npUnlockedByLowHp: boolean;
}

/**
 * Symmetric 1v1 Duelist Controller shared identically by Player & AI / Online PvP (Musashi & Kojirou).
 * Implements HP, Posture, 3-hit Combo, Signature Skill, Noble Phantasm (1x/battle), Dash i-frames, and Parry.
 */
export class DuelistController {
  public readonly root = new THREE.Group();
  public readonly posture = new PostureSystem();
  public readonly position = new THREE.Vector3();
  public readonly velocity = new THREE.Vector3();
  public readonly role: DuelistRole;

  private profile: DuelistProfile;
  private rig: DuelistRig;
  private readonly scene: THREE.Scene;
  private readonly onEvent?: (evt: DuelistActionEvent) => void;
  private combatMode: DuelistCombatMode = 'solo';
  private teamRingColor: number | null = null;

  private state: DuelistVisualState = 'IDLE';
  private facingAngle = Math.PI;

  public maxHp: number = COMBAT_CONSTANTS.duelist.playerBaseHp;
  public hp: number = COMBAT_CONSTANTS.duelist.playerBaseHp;
  public damageMultiplier: number = COMBAT_CONSTANTS.duelist.playerDamageMultiplier;
  public windupScale = 1.0;

  // Network interpolation targets (used in Guest remote rendering mode)
  private readonly netTargetPos = new THREE.Vector3();
  private netTargetFacing = Math.PI;
  private netHasTarget = false;
  private netMoveSpeedRatio = 0;

  // Dash timers
  private dashTimer = 0;
  private dashIframeTimer = 0;
  private dashCooldown = 0;
  private readonly dashDir = new THREE.Vector3(0, 0, -1);

  // Parry timers
  private parryActiveTimer = 0;
  private parryRecoveryTimer = 0;
  private parrySuccessTimer = 0;
  private parryRecoilTimer = 0;
  private counterWindowTimer = 0;

  // Basic 3-hit combo state
  private comboIndex = 0;
  private comboResetTimer = 0;
  private queuedComboAttack = false;
  private phaseTimer = 0;
  private phaseDuration = 0.01;
  private currentAttackLungeSpeed = 0;
  private currentAttackToken = 0;

  // Signature Skill state
  private skillCooldown = 0;
  private fifthFormRemaining = 0;
  private readonly skillMoveDir = new THREE.Vector3(0, 0, -1);
  private skillStrikeFired = false;
  private skillWavesFired = 0;
  private skillWaveTimer = 0;

  // Noble Phantasm state (1x per battle, CHARGING -> READY -> CASTING -> SEALED)
  private npCharge = 0;
  private npStatus: NpStatus = 'CHARGING';
  private npUnlockedByLowHp = false;
  private readonly npCastOrigin = new THREE.Vector3();
  private npCastFacing = 0;

  // Hit feedback & knockback
  private hitFlashTimer = 0;
  private insufficientFeedbackCooldown = 0;
  private readonly knockbackVelocity = new THREE.Vector3();

  private readonly tmpDir = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    initialDuelist: DuelistId,
    role: DuelistRole,
    spawnPos: THREE.Vector3,
    initialFacing: number,
    onEvent?: (evt: DuelistActionEvent) => void
  ) {
    this.scene = scene;
    this.role = role;
    this.onEvent = onEvent;
    this.profile = DUELIST_PROFILES[initialDuelist];

    this.applyCombatStats('solo');
    this.hp = this.maxHp;

    this.position.copy(spawnPos);
    this.netTargetPos.copy(spawnPos);
    this.facingAngle = initialFacing;
    this.netTargetFacing = initialFacing;

    this.root.name = role === 'player' ? 'PlayerDuelist' : 'AiDuelist';
    this.root.position.copy(this.position);
    this.root.rotation.y = this.facingAngle;

    this.rig = new DuelistRig(this.profile, this.role, this.scene);
    this.root.add(this.rig.root);
    this.scene.add(this.root);
  }

  public setTeamRing(color: number | null): void {
    this.teamRingColor = color;
    this.rig.setTeamRing(color);
  }

  private applyCombatStats(mode: DuelistCombatMode): void {
    this.combatMode = mode;
    if (mode === 'pvp') {
      this.maxHp = COMBAT_CONSTANTS.pvp.hpByDuelist[this.profile.id];
      this.damageMultiplier = COMBAT_CONSTANTS.pvp.damageMultiplierByDuelist[this.profile.id];
      this.windupScale = COMBAT_CONSTANTS.pvp.windupScale;
    } else {
      this.maxHp =
        this.role === 'player'
          ? COMBAT_CONSTANTS.duelist.playerBaseHp
          : COMBAT_CONSTANTS.duelist.aiBaseHp;
      this.damageMultiplier =
        this.role === 'player'
          ? COMBAT_CONSTANTS.duelist.playerDamageMultiplier
          : COMBAT_CONSTANTS.duelist.aiDamageMultiplier;
      this.windupScale = this.role === 'player' ? 1.0 : COMBAT_CONSTANTS.ai.windupTelegraphScale;
    }
  }

  public get duelistId(): DuelistId {
    return this.profile.id;
  }

  public get duelistProfile(): DuelistProfile {
    return this.profile;
  }

  public get currentState(): DuelistVisualState {
    return this.state;
  }

  public get currentFacingAngle(): number {
    return this.facingAngle;
  }

  public get isInvulnerable(): boolean {
    return this.dashIframeTimer > 0;
  }

  public get isDefeated(): boolean {
    return this.state === 'DEFEATED' || this.hp <= 0;
  }

  public get isNeutral(): boolean {
    return this.state === 'IDLE' || this.state === 'MOVE';
  }

  public get isAttackingOrCasting(): boolean {
    return (
      this.state === 'ATTACK_WINDUP' ||
      this.state === 'ATTACK_ACTIVE' ||
      this.state === 'ATTACK_RECOVERY' ||
      this.state === 'SKILL_WINDUP' ||
      this.state === 'SKILL_ACTIVE' ||
      this.state === 'SKILL_RECOVERY' ||
      this.state === 'NP_WINDUP' ||
      this.state === 'NP_ACTIVE' ||
      this.state === 'NP_RECOVERY'
    );
  }

  public get isCastingNp(): boolean {
    return this.state === 'NP_WINDUP' || this.state === 'NP_ACTIVE';
  }

  public get canCastNp(): boolean {
    return this.npStatus === 'READY' && !this.posture.isStaggered && !this.isDefeated;
  }

  public get currentNpStatus(): NpStatus {
    return this.npStatus;
  }

  public get currentNpCharge(): number {
    return this.npCharge;
  }

  public get isNpUnlockedByLowHp(): boolean {
    return this.npUnlockedByLowHp;
  }

  public get attackToken(): number {
    return this.currentAttackToken;
  }

  public get currentComboStep(): number {
    return this.comboIndex;
  }

  public get currentWindupRemaining(): number {
    if (this.state === 'ATTACK_WINDUP' || this.state === 'SKILL_WINDUP' || this.state === 'NP_WINDUP') {
      return this.phaseTimer;
    }
    return 0;
  }

  public get activeComboHitData(): ComboHitData | null {
    if (
      this.state === 'ATTACK_WINDUP' ||
      this.state === 'ATTACK_ACTIVE' ||
      this.state === 'ATTACK_RECOVERY'
    ) {
      return this.profile.combo[this.comboIndex];
    }
    return null;
  }

  public get skillReady(): boolean {
    return this.skillCooldown <= 0 && this.posture.canAfford(this.profile.skill.postureCost);
  }

  public get dashReady(): boolean {
    return this.dashCooldown <= 0 && this.posture.canAfford(COMBAT_CONSTANTS.dash.postureCost);
  }

  public get isFifthFormActive(): boolean {
    return this.fifthFormRemaining > 0 && this.profile.skill.kind === 'fifth_form';
  }

  /**
   * Adds Noble Phantasm gauge charge while in CHARGING status (GDD 4.1.D).
   */
  public addNpCharge(amount: number): boolean {
    if (amount <= 0 || this.isDefeated || this.npStatus !== 'CHARGING') return false;
    this.npCharge = Math.min(COMBAT_CONSTANTS.np.maxCharge, this.npCharge + amount);
    if (this.npCharge >= COMBAT_CONSTANTS.np.maxCharge) {
      this.npStatus = 'READY';
      this.emit({
        type: 'np_ready',
        role: this.role,
        reason: 'charge',
        np: this.profile.noblePhantasm,
      });
      return true;
    }
    return false;
  }

  /**
   * Guaranteed climax unlock for AI at <= 15% HP if NP hasn't filled yet (GDD 4.1.D).
   */
  public triggerLowHpNpUnlock(): boolean {
    if (this.isDefeated || this.npStatus !== 'CHARGING') return false;
    this.npCharge = COMBAT_CONSTANTS.np.maxCharge;
    this.npStatus = 'READY';
    this.npUnlockedByLowHp = true;
    this.emit({
      type: 'np_ready',
      role: this.role,
      reason: 'low_hp',
      np: this.profile.noblePhantasm,
    });
    return true;
  }

  public resetForDuel(
    duelistId: DuelistId,
    spawnPos: THREE.Vector3,
    facingAngle: number,
    mode: DuelistCombatMode = 'solo'
  ): void {
    if (this.profile.id !== duelistId) {
      this.root.remove(this.rig.root);
      this.rig.dispose();
      this.profile = DUELIST_PROFILES[duelistId];
      this.rig = new DuelistRig(this.profile, this.role, this.scene);
      this.rig.setTeamRing(this.teamRingColor);
      this.root.add(this.rig.root);
    } else {
      this.rig.resetAnimationState();
      this.rig.setTeamRing(this.teamRingColor);
    }

    this.applyCombatStats(mode);

    this.hp = this.maxHp;
    this.posture.reset();
    this.position.copy(spawnPos);
    this.position.y = 0;
    this.netTargetPos.copy(this.position);
    this.velocity.set(0, 0, 0);
    this.knockbackVelocity.set(0, 0, 0);
    this.facingAngle = facingAngle;
    this.netTargetFacing = facingAngle;
    this.netHasTarget = false;
    this.netMoveSpeedRatio = 0;
    this.root.position.copy(this.position);
    this.root.rotation.y = this.facingAngle;

    this.state = 'IDLE';
    this.dashTimer = 0;
    this.dashIframeTimer = 0;
    this.dashCooldown = 0;
    this.parryActiveTimer = 0;
    this.parryRecoveryTimer = 0;
    this.parrySuccessTimer = 0;
    this.parryRecoilTimer = 0;
    this.counterWindowTimer = 0;
    this.comboIndex = 0;
    this.comboResetTimer = 0;
    this.queuedComboAttack = false;
    this.phaseTimer = 0;
    this.phaseDuration = 0.01;
    this.skillCooldown = 0;
    this.fifthFormRemaining = 0;
    this.skillStrikeFired = false;
    this.skillWavesFired = 0;
    this.skillWaveTimer = 0;
    this.npCharge = 0;
    this.npStatus = 'CHARGING';
    this.npUnlockedByLowHp = false;
    this.npCastOrigin.copy(spawnPos);
    this.npCastFacing = facingAngle;
    this.hitFlashTimer = 0;
    this.insufficientFeedbackCooldown = 0;
  }

  /**
   * Soft position offset helper (used by CombatManager for body separation & parry pushback).
   */
  public applyDisplacement(dx: number, dz: number): void {
    this.position.x += dx;
    this.position.z += dz;
    this.clampToArena();
  }

  /**
   * Resolves an incoming melee, projectile, or Noble Phantasm strike against this duelist.
   */
  public receiveStrike(payload: IncomingStrikePayload): StrikeResolution {
    if (this.isDefeated) {
      return {
        outcome: 'ignored',
        parryPushback: 0,
        parryBroken: false,
        brokePosture: false,
        defeated: false,
      };
    }

    // 1. Dash i-frames evade normal & unblockable Noble Phantasm attacks cleanly
    if (this.dashIframeTimer > 0) {
      this.emit({ type: 'iframe_dodge', role: this.role, position: this.position.clone() });
      return {
        outcome: 'dodged',
        parryPushback: 0,
        parryBroken: false,
        brokePosture: false,
        defeated: false,
      };
    }

    // 2. Active Parry window (0.24s) nullifies 100% damage on blockable attacks & grants +25 posture
    const attemptedParry = this.state === 'PARRY_ACTIVE';
    if (attemptedParry && !payload.unblockable) {
      this.posture.gain(COMBAT_CONSTANTS.parry.successPostureGain);
      this.parryActiveTimer = 0;
      this.parryRecoveryTimer = 0;
      this.parrySuccessTimer = COMBAT_CONSTANTS.parry.successPoseDurationSec;
      this.counterWindowTimer = COMBAT_CONSTANTS.parry.successCounterWindowSec;
      this.state = 'PARRY_SUCCESS';
      this.phaseDuration = this.parrySuccessTimer;
      this.phaseTimer = this.parrySuccessTimer;

      // Snap facing toward attacker on parry clash
      this.rotateToward(payload.sourcePos, 1, true);

      this.emit({
        type: 'parry_success',
        role: this.role,
        position: this.position.clone(),
        color: this.profile.colors.parryFlash,
        pushback: this.profile.parryPushback,
      });

      return {
        outcome: 'parried',
        parryPushback: this.profile.parryPushback,
        parryBroken: false,
        brokePosture: false,
        defeated: false,
      };
    }

    const parryBroken = attemptedParry && payload.unblockable;

    // 3. Take HP damage + Posture pressure
    this.hp = Math.max(0, this.hp - payload.damage);
    this.hitFlashTimer = COMBAT_CONSTANTS.duelist.hitFlashDurationSec;

    // Super-armor poise during active Noble Phantasm cast so once-per-battle ultimates aren't trivially flinched
    const hasNpPoise = this.isCastingNp && !payload.guaranteedStagger;

    // Knockback impulse away from source
    if (!hasNpPoise) {
      this.tmpDir.subVectors(this.position, payload.sourcePos);
      this.tmpDir.y = 0;
      if (this.tmpDir.lengthSq() > 0.0001) {
        this.tmpDir.normalize();
        this.knockbackVelocity.copy(this.tmpDir).multiplyScalar(payload.knockback * 5.2);
      }
    }

    let brokePosture = false;
    if (this.hp > 0 && !hasNpPoise) {
      if (payload.guaranteedStagger) {
        if (!this.posture.isStaggered) {
          this.posture.triggerStagger();
          this.enterStagger();
          brokePosture = true;
        } else {
          // Refresh full 1.5s stun duration on multi-hit NP follow-up slashes without spamming burst VFX
          this.posture.staggerRemaining = COMBAT_CONSTANTS.posture.staggerDurationSec;
        }
      } else if (!this.posture.isStaggered) {
        const postureRes = this.posture.spend(payload.postureDamage, true);
        brokePosture = postureRes.broke;
        if (brokePosture) {
          this.enterStagger();
        }
      }
    }

    const defeated = this.hp <= 0;
    if (defeated) {
      this.enterDefeated();
    }

    this.emit({
      type: 'hit_taken',
      role: this.role,
      position: this.position.clone(),
      damage: payload.damage,
      postureDamage: payload.postureDamage,
      unblockable: payload.unblockable,
      parryBroken,
      brokePosture,
      defeated,
    });

    return {
      outcome: 'hit',
      parryPushback: 0,
      parryBroken,
      brokePosture,
      defeated,
    };
  }

  /**
   * Called on the ATTACKER when the defender successfully parries their strike.
   * Drains -22 posture (can trigger 1.5s Stagger), cancels attack, and applies recoil/pushback.
   */
  public onAttackParried(
    defenderPos: THREE.Vector3,
    pushback: number,
    isProjectile: boolean
  ): { brokePosture: boolean } {
    if (this.isDefeated) return { brokePosture: false };

    const res = this.posture.spend(COMBAT_CONSTANTS.parry.successAttackerPostureDrain, true);

    // Pushback away from defender (stronger when Kojirou parries with Monohoshizao!)
    if (!isProjectile && pushback > 0) {
      this.tmpDir.subVectors(this.position, defenderPos);
      this.tmpDir.y = 0;
      if (this.tmpDir.lengthSq() > 0.0001) {
        this.tmpDir.normalize();
        this.knockbackVelocity.copy(this.tmpDir).multiplyScalar(pushback * 6.2);
      }
    }

    if (res.broke) {
      this.enterStagger();
    } else if (!isProjectile) {
      // Interrupt melee swing and leave attacker recoiled for defender's counter window
      this.queuedComboAttack = false;
      this.comboIndex = 0;
      this.comboResetTimer = 0;
      this.state = 'PARRY_RECOIL';
      this.parryRecoilTimer = COMBAT_CONSTANTS.parry.attackerRecoilDurationSec;
      this.phaseDuration = this.parryRecoilTimer;
      this.phaseTimer = this.parryRecoilTimer;
      this.velocity.set(0, 0, 0);
    }

    this.emit({
      type: 'parry_recoil',
      role: this.role,
      position: this.position.clone(),
      brokePosture: res.broke,
    });

    return { brokePosture: res.broke };
  }

  /**
   * Advances only idle breathing/stance animations for Title and Character Select backgrounds.
   */
  public updateIdleShowcase(dt: number): void {
    if (dt <= 0) return;
    this.updateRigPose(dt, 0);
  }

  public update(dt: number, input: DuelistInputFrame, allowActions = true): void {
    if (dt <= 0) return;

    // Tick cooldowns & timers
    if (this.dashCooldown > 0) this.dashCooldown = Math.max(0, this.dashCooldown - dt);
    if (this.dashIframeTimer > 0) this.dashIframeTimer = Math.max(0, this.dashIframeTimer - dt);
    if (this.skillCooldown > 0) this.skillCooldown = Math.max(0, this.skillCooldown - dt);
    if (this.fifthFormRemaining > 0) this.fifthFormRemaining = Math.max(0, this.fifthFormRemaining - dt);
    if (this.counterWindowTimer > 0) this.counterWindowTimer = Math.max(0, this.counterWindowTimer - dt);
    if (this.hitFlashTimer > 0) this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
    if (this.insufficientFeedbackCooldown > 0) {
      this.insufficientFeedbackCooldown = Math.max(0, this.insufficientFeedbackCooldown - dt);
    }
    if (this.comboResetTimer > 0) {
      this.comboResetTimer = Math.max(0, this.comboResetTimer - dt);
      if (this.comboResetTimer <= 0 && !this.isInBasicAttackState()) {
        this.comboIndex = 0;
      }
    }

    // Integrate damped knockback smoothly
    if (this.knockbackVelocity.lengthSq() > 0.002) {
      this.position.addScaledVector(this.knockbackVelocity, dt);
      this.clampToArena();
      const damp = Math.exp(-11.5 * dt);
      this.knockbackVelocity.multiplyScalar(damp);
    } else {
      this.knockbackVelocity.set(0, 0, 0);
    }

    // Defeated state: hold defeat pose cleanly
    if (this.state === 'DEFEATED') {
      this.velocity.set(0, 0, 0);
      this.updateRigPose(dt, 0);
      return;
    }

    // Tick posture regen / stagger recovery
    const postureTick = this.posture.update(dt);
    if (postureTick.justRecoveredFromStagger) {
      this.state = 'IDLE';
      this.emit({ type: 'stagger_recover', role: this.role, position: this.position.clone() });
    }

    if (this.posture.isStaggered) {
      this.state = 'STAGGERED';
      this.velocity.set(0, 0, 0);
      this.updateRigPose(dt, 0);
      return;
    }

    // If match ended (e.g. winner celebrating), freeze offensive inputs but keep idle animation
    const effInput: DuelistInputFrame = allowActions
      ? input
      : {
          moveWorldDir: this.tmpDir.set(0, 0, 0),
          aimWorldPoint: input.aimWorldPoint,
          hasAimPoint: false,
          attackPressed: false,
          skillPressed: false,
          npPressed: false,
          dashPressed: false,
          parryPressed: false,
        };

    // --- ACTIVE LOCKED STATES ---
    if (this.state === 'NP_WINDUP') {
      this.phaseTimer -= dt;
      this.velocity.set(0, 0, 0);
      // Keep facing locked during windup so ground telegraphs stay 100% honest and dodgeable
      this.facingAngle = this.npCastFacing;
      this.root.rotation.y = this.facingAngle;
      if (this.phaseTimer <= 0) {
        this.enterNpActive();
      }
      this.updateRigPose(dt, 0);
      return;
    }

    if (this.state === 'NP_ACTIVE') {
      this.phaseTimer -= dt;
      this.velocity.set(0, 0, 0);
      this.facingAngle = this.npCastFacing;
      this.root.rotation.y = this.facingAngle;
      if (this.phaseTimer <= 0) {
        const np = this.profile.noblePhantasm;
        const recovery =
          this.combatMode === 'pvp'
            ? COMBAT_CONSTANTS.pvp.npRecoverySec
            : this.role === 'player'
              ? np.playerRecoverySec
              : np.aiRecoverySec;
        this.npStatus = 'SEALED';
        this.state = 'NP_RECOVERY';
        this.phaseDuration = recovery;
        this.phaseTimer = recovery;
      }
      this.updateRigPose(dt, 0);
      return;
    }

    if (this.state === 'NP_RECOVERY') {
      this.phaseTimer -= dt;
      const elapsed = this.phaseDuration - Math.max(0, this.phaseTimer);
      this.velocity.set(0, 0, 0);

      // Both players in PvP (and human player in Solo) can dodge/parry late in recovery if needed
      if ((this.combatMode === 'pvp' || this.role === 'player') && elapsed >= 0.24) {
        if (effInput.parryPressed && this.tryStartParry(effInput)) {
          this.updateRigPose(dt, 0);
          return;
        }
        if (effInput.dashPressed && this.tryStartDash(effInput)) {
          this.updateRigPose(dt, 1);
          return;
        }
      }

      if (this.phaseTimer <= 0) {
        this.state = 'IDLE';
      }
      this.updateRigPose(dt, 0);
      return;
    }

    if (this.state === 'DASH') {
      this.dashTimer -= dt;
      this.velocity.copy(this.dashDir).multiplyScalar(COMBAT_CONSTANTS.dash.speed);
      this.integratePosition(dt);
      if (this.dashTimer <= 0) {
        this.state = 'IDLE';
      }
      this.updateRigPose(dt, 1);
      return;
    }

    if (this.state === 'PARRY_ACTIVE') {
      this.parryActiveTimer -= dt;
      this.phaseTimer = Math.max(0, this.parryActiveTimer);
      this.velocity.set(0, 0, 0);
      if (this.parryActiveTimer <= 0) {
        // Parry whiffed! Spend -30 posture and enter 0.28s exposed recovery (or 1.5s stagger if posture hits 0)
        const res = this.posture.spend(COMBAT_CONSTANTS.parry.whiffPostureCost, true);
        this.emit({
          type: 'parry_whiff',
          role: this.role,
          position: this.position.clone(),
          brokePosture: res.broke,
        });
        if (res.broke) {
          this.enterStagger();
        } else {
          this.state = 'PARRY_RECOVERY';
          this.parryRecoveryTimer = COMBAT_CONSTANTS.parry.recoveryDurationSec;
          this.phaseDuration = this.parryRecoveryTimer;
          this.phaseTimer = this.parryRecoveryTimer;
        }
      }
      this.updateRigPose(dt, 0);
      return;
    }

    if (this.state === 'PARRY_RECOVERY') {
      this.parryRecoveryTimer -= dt;
      this.phaseTimer = Math.max(0, this.parryRecoveryTimer);
      this.velocity.set(0, 0, 0);
      if (this.parryRecoveryTimer <= 0) {
        this.state = 'IDLE';
      }
      this.updateRigPose(dt, 0);
      return;
    }

    if (this.state === 'PARRY_RECOIL') {
      this.parryRecoilTimer -= dt;
      this.phaseTimer = Math.max(0, this.parryRecoilTimer);
      this.velocity.set(0, 0, 0);
      if (this.parryRecoilTimer <= 0) {
        this.state = 'IDLE';
      }
      this.updateRigPose(dt, 0);
      return;
    }

    if (this.state === 'ATTACK_WINDUP') {
      this.phaseTimer -= dt;
      const hit = this.profile.combo[this.comboIndex];
      const progress = 1 - Math.max(0, this.phaseTimer) / Math.max(0.01, this.phaseDuration);

      // Gentle aim tracking only during first 35% of windup so telegraphs stay honest
      if (progress < 0.35 && effInput.hasAimPoint) {
        this.rotateToward(effInput.aimWorldPoint, dt * 0.65, false);
      }

      if (effInput.attackPressed && this.comboIndex < 2) {
        this.queuedComboAttack = true;
      }

      // Forward step momentum during second half of windup
      if (progress > 0.45 && this.currentAttackLungeSpeed > 0) {
        this.velocity
          .set(Math.sin(this.facingAngle), 0, Math.cos(this.facingAngle))
          .multiplyScalar(this.currentAttackLungeSpeed * 0.7);
        this.integratePosition(dt);
      } else {
        this.velocity.set(0, 0, 0);
      }

      if (this.phaseTimer <= 0) {
        this.enterAttackActive(hit);
      }
      this.updateRigPose(dt, 0);
      return;
    }

    if (this.state === 'ATTACK_ACTIVE') {
      this.phaseTimer -= dt;
      const hit = this.profile.combo[this.comboIndex];

      if (effInput.attackPressed && this.comboIndex < 2) {
        this.queuedComboAttack = true;
      }

      // Finish forward lunge smoothly during active swing
      if (this.currentAttackLungeSpeed > 0) {
        this.velocity
          .set(Math.sin(this.facingAngle), 0, Math.cos(this.facingAngle))
          .multiplyScalar(this.currentAttackLungeSpeed * 0.55);
        this.integratePosition(dt);
      }

      if (this.phaseTimer <= 0) {
        this.state = 'ATTACK_RECOVERY';
        this.phaseDuration = hit.recoverySec;
        this.phaseTimer = hit.recoverySec;
        this.velocity.set(0, 0, 0);
      }
      this.updateRigPose(dt, 0);
      return;
    }

    if (this.state === 'ATTACK_RECOVERY') {
      this.phaseTimer -= dt;
      const hit = this.profile.combo[this.comboIndex];
      const elapsedInRecovery = this.phaseDuration - Math.max(0, this.phaseTimer);

      if (effInput.attackPressed && this.comboIndex < 2) {
        this.queuedComboAttack = true;
      }

      // Responsive cancel windows after brief follow-through (0.06s)
      if (elapsedInRecovery >= 0.06) {
        if (effInput.npPressed && this.tryStartNp(effInput)) {
          this.updateRigPose(dt, 0);
          return;
        }
        if (effInput.parryPressed && this.tryStartParry(effInput)) {
          this.updateRigPose(dt, 0);
          return;
        }
        if (effInput.dashPressed && this.tryStartDash(effInput)) {
          this.updateRigPose(dt, 1);
          return;
        }
        if (effInput.skillPressed && this.tryStartSkill(effInput)) {
          this.updateRigPose(dt, 0);
          return;
        }
        if (this.queuedComboAttack && this.comboIndex < 2 && elapsedInRecovery >= hit.recoverySec * 0.42) {
          this.queuedComboAttack = false;
          if (this.tryStartBasicAttack(effInput, this.comboIndex + 1)) {
            this.updateRigPose(dt, 0);
            return;
          }
        }
      }

      if (this.phaseTimer <= 0) {
        if (this.comboIndex < 2 && hit.comboWindowSec > 0) {
          this.comboResetTimer = hit.comboWindowSec;
          this.comboIndex += 1;
        } else {
          this.comboIndex = 0;
          this.comboResetTimer = 0;
        }
        this.queuedComboAttack = false;
        this.state = 'IDLE';
      }

      this.updateRigPose(dt, 0);
      return;
    }

    if (this.state === 'SKILL_WINDUP') {
      this.phaseTimer -= dt;
      this.velocity.set(0, 0, 0);
      if (this.phaseTimer <= 0) {
        this.enterSkillActive();
      }
      this.updateRigPose(dt, 0);
      return;
    }

    if (this.state === 'SKILL_ACTIVE') {
      this.updateSkillActive(dt, effInput);
      this.updateRigPose(dt, 0.8);
      return;
    }

    if (this.state === 'SKILL_RECOVERY') {
      this.phaseTimer -= dt;
      const elapsed = this.phaseDuration - Math.max(0, this.phaseTimer);
      this.velocity.set(0, 0, 0);

      if (elapsed >= 0.08) {
        if (effInput.npPressed && this.tryStartNp(effInput)) {
          this.updateRigPose(dt, 0);
          return;
        }
        if (effInput.parryPressed && this.tryStartParry(effInput)) {
          this.updateRigPose(dt, 0);
          return;
        }
        if (effInput.dashPressed && this.tryStartDash(effInput)) {
          this.updateRigPose(dt, 1);
          return;
        }
        if (effInput.attackPressed && this.tryStartBasicAttack(effInput, 0)) {
          this.updateRigPose(dt, 0);
          return;
        }
      }

      if (this.phaseTimer <= 0) {
        this.state = 'IDLE';
      }
      this.updateRigPose(dt, 0);
      return;
    }

    if (this.state === 'PARRY_SUCCESS') {
      this.parrySuccessTimer -= dt;
      this.phaseTimer = Math.max(0, this.parrySuccessTimer);
      // Immediate consecutive parry, NP unleash, or counter-attack cancels out of Parry Success!
      if (effInput.npPressed && this.tryStartNp(effInput)) {
        this.updateRigPose(dt, 0);
        return;
      }
      if (effInput.parryPressed && this.tryStartParry(effInput)) {
        this.updateRigPose(dt, 0);
        return;
      }
      if (effInput.skillPressed && this.tryStartSkill(effInput)) {
        this.updateRigPose(dt, 0);
        return;
      }
      if (effInput.attackPressed && this.tryStartBasicAttack(effInput, 0)) {
        this.updateRigPose(dt, 0);
        return;
      }
      if (effInput.dashPressed && this.tryStartDash(effInput)) {
        this.updateRigPose(dt, 1);
        return;
      }
      if (this.parrySuccessTimer <= 0) {
        this.state = 'IDLE';
      }
    }

    // --- NEUTRAL ACTION TRANSITIONS ---
    if (effInput.npPressed && this.tryStartNp(effInput)) {
      this.updateRigPose(dt, 0);
      return;
    }

    if (effInput.parryPressed && this.tryStartParry(effInput)) {
      this.updateRigPose(dt, 0);
      return;
    }

    if (effInput.dashPressed && this.tryStartDash(effInput)) {
      this.updateRigPose(dt, 1);
      return;
    }

    if (effInput.skillPressed && this.tryStartSkill(effInput)) {
      this.updateRigPose(dt, 0);
      return;
    }

    if (effInput.attackPressed) {
      const nextStep = this.comboResetTimer > 0 ? this.comboIndex : 0;
      if (this.tryStartBasicAttack(effInput, nextStep)) {
        this.updateRigPose(dt, 0);
        return;
      }
    }

    // Free 8-directional movement with directional footwork pacing:
    // Forward = standard speed (1.0x), Sideways/Strafe = moderate (0.76x), Backward = slower (0.58x)
    const moveLen = effInput.moveWorldDir.length();
    let moveSpeedRatio = 0;
    if (moveLen > 0.01) {
      this.velocity.copy(effInput.moveWorldDir).normalize();
      const fwdX = Math.sin(this.facingAngle);
      const fwdZ = Math.cos(this.facingAngle);
      const forwardDot = THREE.MathUtils.clamp(
        this.velocity.x * fwdX + this.velocity.z * fwdZ,
        -1,
        1
      );
      const mv = COMBAT_CONSTANTS.movement;
      const dirSpeedMul =
        forwardDot >= 0
          ? THREE.MathUtils.lerp(mv.strafeSpeedMultiplier, mv.forwardSpeedMultiplier, forwardDot)
          : THREE.MathUtils.lerp(mv.strafeSpeedMultiplier, mv.backwardSpeedMultiplier, -forwardDot);

      this.velocity.multiplyScalar(this.profile.moveSpeed * dirSpeedMul);
      this.integratePosition(dt);
      moveSpeedRatio = Math.min(1, moveLen) * dirSpeedMul;
      if (this.state !== 'PARRY_SUCCESS') {
        this.state = 'MOVE';
      }
    } else {
      this.velocity.set(0, 0, 0);
      if (this.state !== 'PARRY_SUCCESS') {
        this.state = 'IDLE';
      }
    }

    // Smooth character rotation toward aim target
    if (effInput.hasAimPoint) {
      this.rotateToward(effInput.aimWorldPoint, dt, false);
    }

    this.updateRigPose(dt, moveSpeedRatio);
  }

  public getSnapshot(): DuelistSnapshot {
    return {
      role: this.role,
      profile: this.profile,
      state: this.state,
      hp: this.hp,
      maxHp: this.maxHp,
      posture: this.posture.current,
      maxPosture: this.posture.max,
      isRegeneratingPosture: this.posture.isRegenerating,
      isStaggered: this.posture.isStaggered,
      staggerRemaining: this.posture.staggerRemaining,
      isInvulnerable: this.isInvulnerable,
      isDefeated: this.isDefeated,
      dashCooldownRemaining: this.dashCooldown,
      dashCooldownTotal: COMBAT_CONSTANTS.dash.cooldownSec,
      skillCooldownRemaining: this.skillCooldown,
      skillCooldownTotal: this.profile.skill.cooldownSec,
      fifthFormRemaining: this.fifthFormRemaining,
      fifthFormTotal:
        this.profile.skill.kind === 'fifth_form' ? this.profile.skill.buffDurationSec : 0,
      comboIndex: this.comboIndex,
      parryWindowRemaining: this.parryActiveTimer,
      counterWindowRemaining: this.counterWindowTimer,
      npCharge: this.npCharge,
      npMax: COMBAT_CONSTANTS.np.maxCharge,
      npStatus: this.npStatus,
      npUnlockedByLowHp: this.npUnlockedByLowHp,
    };
  }

  public exportNetState(): NetDuelistState {
    return {
      duelistId: this.profile.id,
      x: Math.round(this.position.x * 1000) / 1000,
      z: Math.round(this.position.z * 1000) / 1000,
      vx: Math.round(this.velocity.x * 100) / 100,
      vz: Math.round(this.velocity.z * 100) / 100,
      facing: Math.round(this.facingAngle * 1000) / 1000,
      state: this.state,
      hp: Math.round(this.hp * 10) / 10,
      maxHp: this.maxHp,
      posture: Math.round(this.posture.current * 10) / 10,
      maxPosture: this.posture.max,
      isRegen: this.posture.isRegenerating,
      isStaggered: this.posture.isStaggered,
      staggerRem: Math.round(this.posture.staggerRemaining * 100) / 100,
      isInvuln: this.isInvulnerable,
      isDefeated: this.isDefeated,
      dashCd: Math.round(this.dashCooldown * 100) / 100,
      skillCd: Math.round(this.skillCooldown * 100) / 100,
      fifthFormRem: Math.round(this.fifthFormRemaining * 100) / 100,
      comboIndex: this.comboIndex,
      parryRem: Math.round(this.parryActiveTimer * 100) / 100,
      counterRem: Math.round(this.counterWindowTimer * 100) / 100,
      npCharge: Math.round(this.npCharge * 10) / 10,
      npStatus: this.npStatus,
      npLowHp: this.npUnlockedByLowHp,
      phaseTimer: Math.round(this.phaseTimer * 1000) / 1000,
      phaseDuration: Math.round(this.phaseDuration * 1000) / 1000,
      attackToken: this.currentAttackToken,
      hitFlash: Math.round(this.hitFlashTimer * 100) / 100,
    };
  }

  public applyNetState(net: NetDuelistState, snap = false): void {
    if (this.profile.id !== net.duelistId) {
      this.resetForDuel(net.duelistId, new THREE.Vector3(net.x, 0, net.z), net.facing, 'pvp');
    }

    this.netTargetPos.set(net.x, 0, net.z);
    this.netTargetFacing = net.facing;
    this.velocity.set(net.vx, 0, net.vz);

    const distSq = this.position.distanceToSquared(this.netTargetPos);
    if (snap || !this.netHasTarget || distSq > 4.5 * 4.5) {
      this.position.copy(this.netTargetPos);
      this.facingAngle = this.netTargetFacing;
      this.root.position.copy(this.position);
      this.root.rotation.y = this.facingAngle;
    }
    this.netHasTarget = true;

    this.state = net.state;
    this.hp = net.hp;
    this.maxHp = net.maxHp;
    this.posture.current = net.posture;
    this.posture.isStaggered = net.isStaggered;
    this.posture.staggerRemaining = net.staggerRem;
    this.posture.regenDelayRemaining = net.isRegen ? 0 : 0.5;
    this.dashIframeTimer = net.isInvuln ? 0.1 : 0;
    this.dashCooldown = net.dashCd;
    this.skillCooldown = net.skillCd;
    this.fifthFormRemaining = net.fifthFormRem;
    this.comboIndex = Math.max(0, Math.min(2, net.comboIndex));
    this.parryActiveTimer = net.parryRem;
    this.counterWindowTimer = net.counterRem;
    this.npCharge = net.npCharge;
    this.npStatus = net.npStatus;
    this.npUnlockedByLowHp = net.npLowHp;
    this.phaseTimer = net.phaseTimer;
    this.phaseDuration = Math.max(0.01, net.phaseDuration);
    this.currentAttackToken = net.attackToken;
    this.hitFlashTimer = net.hitFlash;

    const speed = Math.hypot(net.vx, net.vz);
    this.netMoveSpeedRatio =
      net.state === 'DASH' ? 1 : Math.min(1, speed / Math.max(0.1, this.profile.moveSpeed));
  }

  public updateRemoteVisual(dt: number): void {
    if (dt <= 0) return;

    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
    }
    if (this.phaseTimer > 0) {
      this.phaseTimer = Math.max(0, this.phaseTimer - dt);
    }

    if (this.netHasTarget) {
      const posAlpha = 1 - Math.exp(-24 * dt);
      this.position.lerp(this.netTargetPos, posAlpha);
      this.position.y = 0;

      let delta = this.netTargetFacing - this.facingAngle;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      const rotAlpha = 1 - Math.exp(-24 * dt);
      this.facingAngle += delta * rotAlpha;

      this.root.position.copy(this.position);
      this.root.rotation.y = this.facingAngle;
    }

    this.updateRigPose(dt, this.netMoveSpeedRatio);
  }

  private tryStartBasicAttack(input: DuelistInputFrame, stepIndex: number): boolean {
    const idx = Math.max(0, Math.min(2, stepIndex));
    const hit = this.profile.combo[idx];

    if (!this.posture.canAfford(hit.postureCost)) {
      this.notifyPostureInsufficient(hit.name, hit.postureCost);
      return false;
    }

    const spend = this.posture.spend(hit.postureCost, false);
    if (!spend.spent) return false;

    if (input.hasAimPoint) {
      this.rotateToward(input.aimWorldPoint, 1, true);
    }

    this.comboIndex = idx;
    this.comboResetTimer = 0;
    this.queuedComboAttack = false;
    this.currentAttackToken++;

    const windup = hit.windupSec * this.windupScale;
    this.state = 'ATTACK_WINDUP';
    this.phaseDuration = windup;
    this.phaseTimer = windup;

    const lungeWindow = Math.max(0.08, windup * 0.55 + hit.activeSec);
    this.currentAttackLungeSpeed = hit.lungeDistance / lungeWindow;
    this.velocity.set(0, 0, 0);

    this.emit({
      type: 'attack_windup',
      role: this.role,
      position: this.position.clone(),
      facingAngle: this.facingAngle,
      hit,
      comboIndex: idx,
      durationSec: windup,
    });

    return true;
  }

  private enterAttackActive(hit: ComboHitData): void {
    this.state = 'ATTACK_ACTIVE';
    this.phaseDuration = hit.activeSec;
    this.phaseTimer = hit.activeSec;

    this.emit({
      type: 'attack_execute',
      role: this.role,
      position: this.position.clone(),
      facingAngle: this.facingAngle,
      hit,
      comboIndex: this.comboIndex,
      damage: hit.damage * this.damageMultiplier,
      postureDamage: hit.postureDamage,
      fifthFormActive: this.isFifthFormActive,
    });
  }

  private tryStartSkill(input: DuelistInputFrame): boolean {
    const skill = this.profile.skill;
    if (this.skillCooldown > 0) return false;

    if (!this.posture.canAfford(skill.postureCost)) {
      this.notifyPostureInsufficient(skill.name, skill.postureCost);
      return false;
    }

    const spend = this.posture.spend(skill.postureCost, false);
    if (!spend.spent) return false;

    if (input.hasAimPoint) {
      this.rotateToward(input.aimWorldPoint, 1, true);
    }

    this.skillCooldown = skill.cooldownSec;
    this.comboIndex = 0;
    this.comboResetTimer = 0;
    this.queuedComboAttack = false;
    this.currentAttackToken++;
    this.skillStrikeFired = false;
    this.skillWavesFired = 0;
    this.skillWaveTimer = 0;

    if (skill.kind === 'fifth_form') {
      this.skillMoveDir.set(Math.sin(this.facingAngle), 0, Math.cos(this.facingAngle));
    } else {
      // Kojirou Tsubame Kaze: glide along WASD direction, or retreat backward if stationary
      if (input.moveWorldDir.lengthSq() > 0.01) {
        this.skillMoveDir.copy(input.moveWorldDir).normalize();
      } else {
        this.skillMoveDir.set(-Math.sin(this.facingAngle), 0, -Math.cos(this.facingAngle));
      }
    }

    const windup = skill.windupSec * this.windupScale;
    this.state = 'SKILL_WINDUP';
    this.phaseDuration = windup;
    this.phaseTimer = windup;
    this.velocity.set(0, 0, 0);

    this.emit({
      type: 'skill_windup',
      role: this.role,
      position: this.position.clone(),
      facingAngle: this.facingAngle,
      skill,
      durationSec: windup,
    });

    return true;
  }

  private enterSkillActive(): void {
    const skill = this.profile.skill;
    this.state = 'SKILL_ACTIVE';

    if (skill.kind === 'fifth_form') {
      this.fifthFormRemaining = skill.buffDurationSec;
      this.phaseDuration = skill.lungeDurationSec;
      this.phaseTimer = skill.lungeDurationSec;
      this.skillStrikeFired = false;
    } else {
      this.phaseDuration = Math.max(skill.glideDurationSec, skill.waveIntervalSec * skill.waveCount);
      this.phaseTimer = this.phaseDuration;
      this.skillWavesFired = 0;
      this.skillWaveTimer = 0.02;
    }
  }

  private updateSkillActive(dt: number, input: DuelistInputFrame): void {
    const skill = this.profile.skill;
    this.phaseTimer -= dt;

    if (skill.kind === 'fifth_form') {
      const speed = skill.lungeDistance / Math.max(0.05, skill.lungeDurationSec);
      this.velocity.copy(this.skillMoveDir).multiplyScalar(speed);
      this.integratePosition(dt);

      const elapsed = this.phaseDuration - Math.max(0, this.phaseTimer);
      if (!this.skillStrikeFired && elapsed >= this.phaseDuration * 0.55) {
        this.skillStrikeFired = true;
        this.emit({
          type: 'skill_fifth_form_execute',
          role: this.role,
          position: this.position.clone(),
          facingAngle: this.facingAngle,
          skill,
          damage: skill.damage * this.damageMultiplier,
          postureDamage: skill.postureDamage,
        });
      }

      if (this.phaseTimer <= 0) {
        this.state = 'SKILL_RECOVERY';
        this.phaseDuration = skill.recoverySec;
        this.phaseTimer = skill.recoverySec;
        this.velocity.set(0, 0, 0);
      }
      return;
    }

    // Kojirou: Tsubame Kaze (gliding step + 2 rapid crescent wind slashes toward aim)
    const elapsed = this.phaseDuration - Math.max(0, this.phaseTimer);
    if (elapsed <= skill.glideDurationSec) {
      const glideSpeed = skill.glideDistance / Math.max(0.05, skill.glideDurationSec);
      this.velocity.copy(this.skillMoveDir).multiplyScalar(glideSpeed);
      this.integratePosition(dt);
    } else {
      this.velocity.set(0, 0, 0);
    }

    if (input.hasAimPoint) {
      this.rotateToward(input.aimWorldPoint, dt, false);
    }

    this.skillWaveTimer -= dt;
    if (this.skillWavesFired < skill.waveCount && this.skillWaveTimer <= 0) {
      const waveIndex = this.skillWavesFired;
      this.skillWavesFired++;
      this.skillWaveTimer = skill.waveIntervalSec;

      if (input.hasAimPoint) {
        this.rotateToward(input.aimWorldPoint, 1, true);
      }

      this.emit({
        type: 'skill_tsubame_wave',
        role: this.role,
        position: this.position.clone(),
        facingAngle: this.facingAngle,
        skill,
        waveIndex,
        damage: skill.waveDamage * this.damageMultiplier,
        postureDamage: skill.wavePostureDamage,
      });
    }

    if (this.phaseTimer <= 0) {
      this.state = 'SKILL_RECOVERY';
      this.phaseDuration = skill.recoverySec;
      this.phaseTimer = skill.recoverySec;
      this.velocity.set(0, 0, 0);
    }
  }

  private tryStartDash(input: DuelistInputFrame): boolean {
    if (this.dashCooldown > 0) return false;
    if (!this.posture.canAfford(COMBAT_CONSTANTS.dash.postureCost)) {
      this.notifyPostureInsufficient('Esquiva', COMBAT_CONSTANTS.dash.postureCost);
      return false;
    }

    const spend = this.posture.spend(COMBAT_CONSTANTS.dash.postureCost, false);
    if (!spend.spent) return false;

    if (input.moveWorldDir.lengthSq() > 0.01) {
      this.dashDir.copy(input.moveWorldDir).normalize();
    } else if (input.hasAimPoint) {
      this.dashDir.subVectors(input.aimWorldPoint, this.position);
      this.dashDir.y = 0;
      if (this.dashDir.lengthSq() > 0.001) {
        this.dashDir.normalize();
      } else {
        this.dashDir.set(Math.sin(this.facingAngle), 0, Math.cos(this.facingAngle));
      }
    } else {
      this.dashDir.set(Math.sin(this.facingAngle), 0, Math.cos(this.facingAngle));
    }

    this.facingAngle = Math.atan2(this.dashDir.x, this.dashDir.z);
    this.root.rotation.y = this.facingAngle;

    this.queuedComboAttack = false;
    this.state = 'DASH';
    this.dashTimer = COMBAT_CONSTANTS.dash.durationSec;
    this.dashIframeTimer = COMBAT_CONSTANTS.dash.iframeDurationSec;
    this.dashCooldown = COMBAT_CONSTANTS.dash.cooldownSec;
    this.phaseDuration = this.dashTimer;
    this.phaseTimer = this.dashTimer;

    this.emit({
      type: 'dash_start',
      role: this.role,
      position: this.position.clone(),
      direction: this.dashDir.clone(),
      color: this.profile.colors.dashTrail,
    });
    return true;
  }

  private tryStartParry(input: DuelistInputFrame): boolean {
    if (input.hasAimPoint) {
      this.rotateToward(input.aimWorldPoint, 1, true);
    }
    this.queuedComboAttack = false;
    this.state = 'PARRY_ACTIVE';
    this.parryActiveTimer = COMBAT_CONSTANTS.parry.activeDurationSec;
    this.parryRecoveryTimer = 0;
    this.phaseDuration = this.parryActiveTimer;
    this.phaseTimer = this.parryActiveTimer;
    this.velocity.set(0, 0, 0);

    this.emit({
      type: 'parry_start',
      role: this.role,
      position: this.position.clone(),
      facingAngle: this.facingAngle,
    });
    return true;
  }

  private tryStartNp(input: DuelistInputFrame): boolean {
    if (this.npStatus !== 'READY') {
      this.notifyNpUnavailable();
      return false;
    }

    if (input.hasAimPoint) {
      this.rotateToward(input.aimWorldPoint, 1, true);
    }

    const np = this.profile.noblePhantasm;
    const windupSec =
      this.combatMode === 'pvp'
        ? COMBAT_CONSTANTS.pvp.npWindupSec
        : this.role === 'player'
          ? np.playerWindupSec
          : np.aiWindupSec;

    // One-time use per battle: immediately consume & lock gauge (CASTING -> SEALED)
    this.npStatus = 'CASTING';
    this.npCharge = 0;
    this.npCastOrigin.copy(this.position);
    this.npCastFacing = this.facingAngle;

    this.queuedComboAttack = false;
    this.comboIndex = 0;
    this.comboResetTimer = 0;
    this.parryActiveTimer = 0;
    this.parryRecoveryTimer = 0;
    this.parrySuccessTimer = 0;
    this.currentAttackToken++;

    this.state = 'NP_WINDUP';
    this.phaseDuration = windupSec;
    this.phaseTimer = windupSec;
    this.velocity.set(0, 0, 0);

    this.emit({
      type: 'np_activate',
      role: this.role,
      position: this.npCastOrigin.clone(),
      facingAngle: this.npCastFacing,
      np,
      windupSec,
    });
    return true;
  }

  private enterNpActive(): void {
    const np = this.profile.noblePhantasm;
    this.state = 'NP_ACTIVE';
    this.phaseDuration = np.activeDurationSec;
    this.phaseTimer = np.activeDurationSec;
    this.velocity.set(0, 0, 0);

    this.emit({
      type: 'np_execute',
      role: this.role,
      position: this.npCastOrigin.clone(),
      facingAngle: this.npCastFacing,
      np,
      damageMultiplier: this.damageMultiplier,
    });
  }

  private enterStagger(): void {
    if (this.npStatus === 'CASTING') {
      this.npStatus = 'SEALED';
    }
    this.state = 'STAGGERED';
    this.parryActiveTimer = 0;
    this.parryRecoveryTimer = 0;
    this.parryRecoilTimer = 0;
    this.dashTimer = 0;
    this.dashIframeTimer = 0;
    this.queuedComboAttack = false;
    this.comboIndex = 0;
    this.comboResetTimer = 0;
    this.velocity.set(0, 0, 0);
    this.emit({ type: 'stagger_break', role: this.role, position: this.position.clone() });
  }

  private enterDefeated(): void {
    if (this.npStatus === 'CASTING') {
      this.npStatus = 'SEALED';
    }
    this.state = 'DEFEATED';
    this.parryActiveTimer = 0;
    this.parryRecoveryTimer = 0;
    this.parryRecoilTimer = 0;
    this.dashTimer = 0;
    this.dashIframeTimer = 0;
    this.fifthFormRemaining = 0;
    this.queuedComboAttack = false;
    this.velocity.set(0, 0, 0);
    this.emit({ type: 'defeated', role: this.role, position: this.position.clone() });
  }

  private isInBasicAttackState(): boolean {
    return (
      this.state === 'ATTACK_WINDUP' ||
      this.state === 'ATTACK_ACTIVE' ||
      this.state === 'ATTACK_RECOVERY'
    );
  }

  private notifyPostureInsufficient(actionName: string, required: number): void {
    if (this.insufficientFeedbackCooldown > 0) return;
    this.insufficientFeedbackCooldown = 0.55;
    this.emit({
      type: 'posture_insufficient',
      role: this.role,
      actionName,
      required,
    });
  }

  private notifyNpUnavailable(): void {
    if (this.insufficientFeedbackCooldown > 0) return;
    this.insufficientFeedbackCooldown = 0.65;
    this.emit({
      type: 'np_unavailable',
      role: this.role,
      status: this.npStatus,
      charge: this.npCharge,
    });
  }

  private updateRigPose(dt: number, moveSpeedRatio: number): void {
    const hit = this.profile.combo[this.comboIndex];
    const phaseProgress =
      this.phaseDuration > 0 ? 1 - Math.max(0, this.phaseTimer) / this.phaseDuration : 0;

    // Project velocity onto character's local basis (+Z forward, +X left) for directional Run/RunBack/Strafe
    let localMoveX = 0;
    let localMoveZ = 0;
    const speed = Math.hypot(this.velocity.x, this.velocity.z);
    if (speed > 0.05) {
      const invSpeed = 1 / speed;
      const vx = this.velocity.x * invSpeed;
      const vz = this.velocity.z * invSpeed;
      const fwdX = Math.sin(this.facingAngle);
      const fwdZ = Math.cos(this.facingAngle);
      // Local +X (character's left when facing +Z in right-handed Y-up) = (cos(a), 0, -sin(a))
      const leftX = Math.cos(this.facingAngle);
      const leftZ = -Math.sin(this.facingAngle);
      localMoveZ = vx * fwdX + vz * fwdZ;
      localMoveX = vx * leftX + vz * leftZ;
    }

    this.rig.updatePose(dt, {
      state: this.state,
      moveSpeedRatio,
      isInvulnerable: this.isInvulnerable,
      attackIndex: this.comboIndex,
      swingDir: hit.swingDir,
      activeHand: hit.hand,
      phaseProgress,
      fifthFormActive: this.isFifthFormActive,
      npReady: this.npStatus === 'READY',
      hitFlashActive: this.hitFlashTimer > 0,
      localMoveX,
      localMoveZ,
      phaseDuration: this.phaseDuration,
      attackToken: this.currentAttackToken,
    });
  }

  private integratePosition(dt: number): void {
    this.position.addScaledVector(this.velocity, dt);
    this.clampToArena();
  }

  private clampToArena(): void {
    this.position.y = 0;
    const maxRadius = ARENA_CONFIG.radius - COMBAT_CONSTANTS.duelist.collisionRadius;
    const distSq = this.position.x * this.position.x + this.position.z * this.position.z;
    if (distSq > maxRadius * maxRadius) {
      const dist = Math.sqrt(distSq);
      this.position.x = (this.position.x / dist) * maxRadius;
      this.position.z = (this.position.z / dist) * maxRadius;
    }
    this.root.position.copy(this.position);
  }

  private rotateToward(worldPoint: THREE.Vector3, dt: number, instant: boolean): void {
    this.tmpDir.subVectors(worldPoint, this.position);
    this.tmpDir.y = 0;
    if (this.tmpDir.lengthSq() < 0.0025) return;

    const targetAngle = Math.atan2(this.tmpDir.x, this.tmpDir.z);
    if (instant) {
      this.facingAngle = targetAngle;
    } else {
      let delta = targetAngle - this.facingAngle;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      const step = 1 - Math.exp(-COMBAT_CONSTANTS.duelist.turnSpeedRadPerSec * dt);
      this.facingAngle += delta * step;
    }
    this.root.rotation.y = this.facingAngle;
  }

  private emit(evt: DuelistActionEvent): void {
    if (this.onEvent) this.onEvent(evt);
  }
}
