import * as THREE from 'three';
import { COMBAT_CONSTANTS } from '../data/combatConstants';
import { DuelistController, DuelistInputFrame } from './DuelistController';
import { WindSlashProjectile } from './Hitbox';

type AiAttackOption = 'basic_1' | 'basic_2' | 'basic_3' | 'skill' | 'np';

/**
 * Reusable symmetric AI Duelist Controller for both Musashi and Kojirou (GDD Sections 4.1.C & 4.1.D).
 * Implements:
 * - Character-aware spacing & footwork via data-driven aiHints
 * - Random attack selection with anti-repetition (max 1 consecutive repeat = max 2 in a row)
 * - Strict real posture validation before any attack, combo step, skill, or dash
 * - Fair Parry (10s internal cooldown, neutral-only, posture >= 35, 18%/42% chance, fallible)
 * - Noble Phantasm pool integration (once 100% charged or <= 15% HP climax unlock)
 */
export class DuelistAI {
  private lastAttackOption: AiAttackOption | null = null;
  private consecutiveRepeatCount = 0;

  // Offensive planning
  private decisionCooldown = 0.7;
  private plannedComboHits = 0;
  private comboPlanActive = false;
  private strafeSign = 1;
  private strafeSwitchTimer = 1.4;
  private dashInternalCooldown = 3.5;
  private recoveringPosture = false;
  private recoverPostureTimer = 0;

  // Fair Parry & Unblockable NP evasion state (GDD 4.1.C)
  private parryInternalCooldown = 2.2;
  private lastObservedPlayerAttackToken = -1;
  private lastObservedPlayerNpToken = -1;
  private lastObservedProjectileId = -1;
  private pendingParryTimer = -1;
  private recentClosePlayerAttacks = 0;
  private recentAttackDecayTimer = 0;

  // Reusable scratch vectors
  private readonly moveDir = new THREE.Vector3();
  private readonly aimPoint = new THREE.Vector3();
  private readonly toTarget = new THREE.Vector3();
  private readonly tangent = new THREE.Vector3();
  private readonly toCenter = new THREE.Vector3();

  public reset(): void {
    this.lastAttackOption = null;
    this.consecutiveRepeatCount = 0;
    this.decisionCooldown = 0.75;
    this.plannedComboHits = 0;
    this.comboPlanActive = false;
    this.strafeSign = Math.random() > 0.5 ? 1 : -1;
    this.strafeSwitchTimer = 1.2 + Math.random() * 1.4;
    this.dashInternalCooldown = 3.0;
    this.recoveringPosture = false;
    this.recoverPostureTimer = 0;
    this.parryInternalCooldown = 2.2;
    this.lastObservedPlayerAttackToken = -1;
    this.lastObservedPlayerNpToken = -1;
    this.lastObservedProjectileId = -1;
    this.pendingParryTimer = -1;
    this.recentClosePlayerAttacks = 0;
    this.recentAttackDecayTimer = 0;
  }

  public computeInput(
    dt: number,
    self: DuelistController,
    target: DuelistController,
    activeProjectiles: readonly WindSlashProjectile[]
  ): DuelistInputFrame {
    this.moveDir.set(0, 0, 0);
    this.aimPoint.copy(target.position);

    const frame: DuelistInputFrame = {
      moveWorldDir: this.moveDir,
      aimWorldPoint: this.aimPoint,
      hasAimPoint: true,
      attackPressed: false,
      skillPressed: false,
      npPressed: false,
      dashPressed: false,
      parryPressed: false,
    };

    if (self.isDefeated || target.isDefeated) {
      return frame;
    }

    // Tick AI timers
    if (this.parryInternalCooldown > 0) {
      this.parryInternalCooldown = Math.max(0, this.parryInternalCooldown - dt);
    }
    if (this.decisionCooldown > 0) {
      this.decisionCooldown = Math.max(0, this.decisionCooldown - dt);
    }
    if (this.dashInternalCooldown > 0) {
      this.dashInternalCooldown = Math.max(0, this.dashInternalCooldown - dt);
    }
    if (this.recentAttackDecayTimer > 0) {
      this.recentAttackDecayTimer = Math.max(0, this.recentAttackDecayTimer - dt);
      if (this.recentAttackDecayTimer <= 0) {
        this.recentClosePlayerAttacks = 0;
      }
    }

    this.strafeSwitchTimer -= dt;
    if (this.strafeSwitchTimer <= 0) {
      this.strafeSign *= -1;
      this.strafeSwitchTimer = 1.1 + Math.random() * 1.6;
    }

    this.toTarget.subVectors(target.position, self.position);
    this.toTarget.y = 0;
    const dist = this.toTarget.length();
    if (dist > 0.001) {
      this.toTarget.divideScalar(dist);
    } else {
      this.toTarget.set(0, 0, 1);
    }
    this.tangent.set(-this.toTarget.z * this.strafeSign, 0, this.toTarget.x * this.strafeSign);

    const profile = self.duelistProfile;
    const hints = profile.aiHints;

    // 1. FAIR PARRY EVALUATION (only if in neutral state, posture >= 35, cooldown == 0)
    this.evaluateFairParryTrigger(self, target, dist, activeProjectiles);

    if (this.pendingParryTimer >= 0) {
      this.pendingParryTimer -= dt;
      if (this.pendingParryTimer <= 0) {
        this.pendingParryTimer = -1;
        // Double-check still neutral and posture >= 35 (never cancels attacks/recovery)
        if (self.isNeutral && self.posture.current >= COMBAT_CONSTANTS.ai.parryMinPosture) {
          this.parryInternalCooldown = COMBAT_CONSTANTS.ai.parryCooldownSec;
          this.comboPlanActive = false;
          frame.parryPressed = true;
          return frame;
        }
      }
    }

    // 2. CONTINUE ACTIVE MULTI-HIT COMBO PLAN (with real posture & range checks)
    if (this.comboPlanActive) {
      const state = self.currentState;
      if (state === 'ATTACK_ACTIVE' || state === 'ATTACK_RECOVERY') {
        const nextStep = self.currentComboStep + 1;
        if (nextStep < this.plannedComboHits && nextStep <= 2) {
          const nextHit = profile.combo[nextStep];
          const inNextRange = dist <= nextHit.hitbox.range + 0.95;
          if (inNextRange && self.posture.canAfford(nextHit.postureCost)) {
            frame.attackPressed = true;
          } else {
            this.comboPlanActive = false;
          }
        } else {
          this.comboPlanActive = false;
        }
      } else if (state !== 'ATTACK_WINDUP') {
        // Interrupted (parried, staggered, or finished)
        this.comboPlanActive = false;
      }
    }

    // If currently busy in attack/skill/dash/parry/stagger, just supply movement direction for Kojirou's glide
    if (!self.isNeutral && self.currentState !== 'PARRY_SUCCESS') {
      if (self.currentState === 'SKILL_WINDUP' && profile.skill.kind === 'tsubame_kaze') {
        this.computeKojirouSkillGlideDir(self, dist);
      }
      return frame;
    }

    // 3. IMMEDIATE COUNTER-ATTACK AFTER PARRY SUCCESS (if posture allows!)
    if (self.currentState === 'PARRY_SUCCESS') {
      const hit0 = profile.combo[0];
      if (dist <= hit0.hitbox.range + 0.9 && self.posture.canAfford(hit0.postureCost)) {
        frame.attackPressed = true;
        this.comboPlanActive = self.posture.canAfford(hit0.postureCost + profile.combo[1].postureCost);
        this.plannedComboHits = this.comboPlanActive ? 2 : 1;
        this.recordActionChoice(this.comboPlanActive ? 'basic_2' : 'basic_1');
        this.decisionCooldown = 0.65;
        return frame;
      }
    }

    // 3B. FAIR REACTION TO INCOMING UNBLOCKABLE PLAYER NP (never tries to parry; occasional side-dash)
    if (
      target.currentState === 'NP_WINDUP' &&
      target.attackToken !== this.lastObservedPlayerNpToken &&
      self.isNeutral
    ) {
      this.lastObservedPlayerNpToken = target.attackToken;
      this.pendingParryTimer = -1; // Never parry an unblockable NP!
      if (self.dashReady && self.posture.current >= 35 && Math.random() < 0.28) {
        this.moveDir.copy(this.tangent).addScaledVector(this.toTarget, -0.35).normalize();
        frame.dashPressed = true;
        this.dashInternalCooldown = 3.5;
        return frame;
      }
    }

    // 4. LOW POSTURE RECOVERY AWARENESS (Hysteresis: disengage < 36 until >= 62)
    // Skip passive posture retreat if AI just unlocked its <= 15% HP climax NP so it stays aggressive.
    const climaxNpReady = self.canCastNp && self.isNpUnlockedByLowHp;
    if (target.posture.isStaggered || climaxNpReady) {
      this.recoveringPosture = false;
      this.recoverPostureTimer = 0;
    } else if (!this.recoveringPosture && self.posture.current < 36) {
      this.recoveringPosture = true;
      this.recoverPostureTimer = 2.9;
    } else if (this.recoveringPosture) {
      this.recoverPostureTimer -= dt;
      if (self.posture.current >= 62 || this.recoverPostureTimer <= 0) {
        this.recoveringPosture = false;
        this.recoverPostureTimer = 0;
      }
    }

    if (this.recoveringPosture) {
      this.applyFootwork(self, dist, hints.preferredMaxRange + 1.5, hints.preferredMaxRange + 2.8);
      return frame;
    }

    // 5. PUNISH STAGGERED PLAYER!
    if (target.posture.isStaggered) {
      if (dist > hints.attackEngageRange - 0.35) {
        this.moveDir.copy(this.toTarget);
        // Musashi can gap-close with Quinta Forma if in skill range
        if (
          profile.skill.kind === 'fifth_form' &&
          self.skillReady &&
          dist >= hints.skillMinRange &&
          dist <= hints.skillMaxRange &&
          !this.isActionBlockedByAntiRepeat('skill')
        ) {
          this.triggerSkill(frame, self, dist);
          return frame;
        }
        return frame;
      }
      // Close enough to punish staggered player
      if (this.decisionCooldown <= 0.15) {
        const chosen = this.pickRandomAttack(self, dist, true);
        if (chosen) {
          this.executeChosenAttack(chosen, frame, self, dist);
          return frame;
        }
      }
    }

    // 6. NORMAL OFFENSIVE DECISION (Random with Anti-Repetition, Real Posture Check & NP Pool)
    if (this.pendingParryTimer < 0 && this.decisionCooldown <= 0) {
      const chosen = this.pickRandomAttack(self, dist, false);
      if (chosen) {
        this.executeChosenAttack(chosen, frame, self, dist);
        return frame;
      }
    }

    // 7. OCCASIONAL TACTICAL REPOSITION DASH (when cornered or closing large gap)
    if (
      this.pendingParryTimer < 0 &&
      this.dashInternalCooldown <= 0 &&
      self.dashReady &&
      self.posture.current >= 55 &&
      ((profile.id === 'musashi' && dist > 5.8 && Math.random() < 0.04) ||
        (profile.id === 'kojirou' && dist < 2.0 && Math.random() < 0.06))
    ) {
      if (profile.id === 'musashi') {
        this.moveDir.copy(this.toTarget).addScaledVector(this.tangent, 0.35).normalize();
      } else {
        this.moveDir.copy(this.toTarget).multiplyScalar(-1).addScaledVector(this.tangent, 0.45).normalize();
      }
      frame.dashPressed = true;
      this.dashInternalCooldown = 4.2 + Math.random() * 2.5;
      return frame;
    }

    // 8. CHARACTER-SPECIFIC FOOTWORK & SPACING
    this.applyFootwork(self, dist, hints.preferredMinRange, hints.preferredMaxRange);
    return frame;
  }

  private evaluateFairParryTrigger(
    self: DuelistController,
    target: DuelistController,
    dist: number,
    activeProjectiles: readonly WindSlashProjectile[]
  ): void {
    // Only evaluate blockable player windups (never tries to parry Unblockable Noble Phantasms)
    if (
      (target.currentState === 'ATTACK_WINDUP' || target.currentState === 'SKILL_WINDUP') &&
      target.attackToken !== this.lastObservedPlayerAttackToken &&
      self.isNeutral &&
      target.currentWindupRemaining >= 0.07
    ) {
      this.lastObservedPlayerAttackToken = target.attackToken;

      const hitData = target.activeComboHitData;
      const threatRange = hitData
        ? hitData.hitbox.range
        : target.duelistProfile.skill.kind === 'fifth_form'
          ? target.duelistProfile.skill.lungeDistance + target.duelistProfile.skill.hitbox.range * 0.7
          : target.duelistProfile.skill.waveRange;

      // Include +1.35m bait margin so player can feint slightly outside range and make AI whiff!
      const seemsThreatening = dist <= threatRange + 1.35;
      if (seemsThreatening) {
        this.recentClosePlayerAttacks++;
        this.recentAttackDecayTimer = 2.8;

        if (
          this.parryInternalCooldown <= 0 &&
          this.pendingParryTimer < 0 &&
          self.posture.current >= COMBAT_CONSTANTS.ai.parryMinPosture
        ) {
          const isPredictable =
            target.currentComboStep >= 1 || this.recentClosePlayerAttacks >= 2;
          const chance = isPredictable
            ? COMBAT_CONSTANTS.ai.parryChancePredictable
            : COMBAT_CONSTANTS.ai.parryChanceIsolated;

          if (Math.random() < chance) {
            // Human-like timing jitter -> fallible! Can whiff if player delays, dashes, or feints.
            const windupLeft = target.currentWindupRemaining;
            const jitter = (Math.random() - 0.45) * 0.14;
            this.pendingParryTimer = Math.max(0.02, windupLeft - 0.08 + jitter);
          }
        }
      }
    }

    // Also evaluate incoming player wind-slash projectiles (fair low chance, same 10s CD)
    if (
      this.parryInternalCooldown <= 0 &&
      this.pendingParryTimer < 0 &&
      self.isNeutral &&
      self.posture.current >= COMBAT_CONSTANTS.ai.parryMinPosture
    ) {
      for (const proj of activeProjectiles) {
        if (proj.attackerRole !== 'player' || proj.hasResolved) continue;
        if (proj.id === this.lastObservedProjectileId) continue;
        const projDist = proj.position.distanceTo(self.position);
        if (projDist <= 4.2 && projDist >= 1.1) {
          this.lastObservedProjectileId = proj.id;
          if (Math.random() < COMBAT_CONSTANTS.ai.parryChanceIsolated) {
            const eta = projDist / Math.max(1, proj.speed);
            const jitter = (Math.random() - 0.45) * 0.1;
            this.pendingParryTimer = Math.max(0.02, eta - 0.08 + jitter);
          }
          break;
        }
      }
    }
  }

  private pickRandomAttack(
    self: DuelistController,
    dist: number,
    isPunish: boolean
  ): AiAttackOption | null {
    const profile = self.duelistProfile;
    const hints = profile.aiHints;
    const [h1, h2, h3] = profile.combo;

    const candidates: Array<{ option: AiAttackOption; weight: number }> = [];

    const inBasicRange = dist <= hints.attackEngageRange;
    if (inBasicRange) {
      if (self.posture.canAfford(h1.postureCost)) {
        candidates.push({ option: 'basic_1', weight: isPunish ? 1 : 2.2 });
      }
      if (self.posture.canAfford(h1.postureCost + h2.postureCost)) {
        candidates.push({ option: 'basic_2', weight: isPunish ? 2.4 : 2.8 });
      }
      if (self.posture.canAfford(h1.postureCost + h2.postureCost + h3.postureCost)) {
        candidates.push({ option: 'basic_3', weight: isPunish ? 3.2 : 2.0 });
      }
    }

    const inSkillRange = dist >= hints.skillMinRange && dist <= hints.skillMaxRange;
    if (inSkillRange && self.skillReady) {
      // Slightly higher weight when off cooldown so AI showcases its signature Skill naturally
      candidates.push({ option: 'skill', weight: 3.4 });
    }

    // Noble Phantasm enters the random attack pool once 100% charged OR <= 15% HP climax unlock (GDD 4.1.D)
    const inNpRange = dist >= hints.npMinRange && dist <= hints.npMaxRange;
    if (self.canCastNp && inNpRange) {
      const npWeight = self.isNpUnlockedByLowHp ? 6.5 : 3.2;
      candidates.push({ option: 'np', weight: npWeight });
    }

    // Strict Anti-Repetition Filter (GDD 4.1.C: max 1 consecutive repeat = max 2 in a row)
    const filtered = candidates.filter((c) => !this.isActionBlockedByAntiRepeat(c.option));
    if (filtered.length === 0) return null;

    let totalWeight = 0;
    for (const c of filtered) totalWeight += c.weight;
    let roll = Math.random() * totalWeight;
    for (const c of filtered) {
      roll -= c.weight;
      if (roll <= 0) return c.option;
    }
    return filtered[filtered.length - 1].option;
  }

  private executeChosenAttack(
    option: AiAttackOption,
    frame: DuelistInputFrame,
    self: DuelistController,
    dist: number
  ): void {
    const hints = self.duelistProfile.aiHints;
    this.recordActionChoice(option);

    if (option === 'np') {
      frame.npPressed = true;
      this.comboPlanActive = false;
      this.decisionCooldown = hints.decisionCadenceMaxSec;
      return;
    }

    if (option === 'skill') {
      this.triggerSkill(frame, self, dist);
      return;
    }

    frame.attackPressed = true;
    this.plannedComboHits = option === 'basic_1' ? 1 : option === 'basic_2' ? 2 : 3;
    this.comboPlanActive = this.plannedComboHits > 1;
    this.decisionCooldown =
      hints.decisionCadenceMinSec +
      Math.random() * (hints.decisionCadenceMaxSec - hints.decisionCadenceMinSec);
  }

  private triggerSkill(
    frame: DuelistInputFrame,
    self: DuelistController,
    dist: number
  ): void {
    const profile = self.duelistProfile;
    const hints = profile.aiHints;
    if (profile.skill.kind === 'tsubame_kaze') {
      this.computeKojirouSkillGlideDir(self, dist);
    }
    frame.skillPressed = true;
    this.comboPlanActive = false;
    this.decisionCooldown = hints.decisionCadenceMaxSec * 0.9;
  }

  private computeKojirouSkillGlideDir(self: DuelistController, dist: number): void {
    // Kojirou glides backward if player is close, or gracefully sideways if already at mid-range
    if (dist < 3.5) {
      this.moveDir.copy(this.toTarget).multiplyScalar(-1).addScaledVector(this.tangent, 0.35);
    } else {
      this.moveDir.copy(this.tangent);
    }
    this.applyArenaCenterBias(self);
    if (this.moveDir.lengthSq() > 0.001) this.moveDir.normalize();
  }

  private applyFootwork(
    self: DuelistController,
    dist: number,
    minRange: number,
    maxRange: number
  ): void {
    if (dist > maxRange) {
      // Advance smoothly with subtle lateral weave
      this.moveDir.copy(this.toTarget).addScaledVector(this.tangent, 0.28);
    } else if (dist < minRange) {
      // Back out gently to preferred blade reach while circling
      this.moveDir.copy(this.toTarget).multiplyScalar(-0.78).addScaledVector(this.tangent, 0.62);
    } else {
      // Duelist circle-strafe in neutral spacing
      this.moveDir.copy(this.tangent).multiplyScalar(0.82);
    }

    this.applyArenaCenterBias(self);
    if (this.moveDir.lengthSq() > 0.001) {
      this.moveDir.normalize();
    }
  }

  private applyArenaCenterBias(self: DuelistController): void {
    // Avoid backing endlessly into the circular stone curb
    const distFromCenter = Math.hypot(self.position.x, self.position.z);
    if (distFromCenter > 8.6) {
      this.toCenter.set(-self.position.x, 0, -self.position.z).normalize();
      const push = Math.min(1, (distFromCenter - 8.6) / 2.8);
      this.moveDir.addScaledVector(this.toCenter, push * 1.15);
    }
  }

  private isActionBlockedByAntiRepeat(option: AiAttackOption): boolean {
    return (
      this.lastAttackOption === option &&
      this.consecutiveRepeatCount >= COMBAT_CONSTANTS.ai.maxConsecutiveRepeats
    );
  }

  private recordActionChoice(option: AiAttackOption): void {
    if (this.lastAttackOption === option) {
      this.consecutiveRepeatCount++;
    } else {
      this.lastAttackOption = option;
      this.consecutiveRepeatCount = 1;
    }
  }
}
