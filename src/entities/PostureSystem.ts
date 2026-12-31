import { COMBAT_CONSTANTS } from '../data/combatConstants';

export interface PostureSpendResult {
  spent: boolean;
  broke: boolean;
}

export interface PostureTickResult {
  justRecoveredFromStagger: boolean;
}

/**
 * Symmetric Posture Bar state machine (GDD Section 4.1.A):
 * - Range: 0 -> 100
 * - Passive regen: +16/s after 1.2s without spending/draining posture
 * - Break at 0: Stagger (stun) for 1.5s, then recovers to 60% posture
 */
export class PostureSystem {
  public readonly max: number;
  public current: number;
  public regenDelayRemaining = 0;
  public isStaggered = false;
  public staggerRemaining = 0;

  constructor(max = COMBAT_CONSTANTS.posture.max) {
    this.max = max;
    this.current = max;
  }

  public get ratio(): number {
    return this.current / this.max;
  }

  public get isRegenerating(): boolean {
    return !this.isStaggered && this.regenDelayRemaining <= 0 && this.current < this.max;
  }

  public canAfford(amount: number): boolean {
    return !this.isStaggered && this.current >= amount;
  }

  /**
   * Spends or drains posture.
   * When allowBreak is true (e.g. Parry whiff -30 or incoming enemy posture drain),
   * reaching 0 triggers the 1.5s Stagger stun.
   */
  public spend(amount: number, allowBreak = true): PostureSpendResult {
    if (this.isStaggered) {
      return { spent: false, broke: false };
    }
    if (!allowBreak && this.current < amount) {
      return { spent: false, broke: false };
    }

    this.current = Math.max(0, this.current - amount);
    this.regenDelayRemaining = COMBAT_CONSTANTS.posture.regenDelaySec;

    if (this.current <= 0 && allowBreak) {
      this.triggerStagger();
      return { spent: true, broke: true };
    }

    return { spent: true, broke: false };
  }

  public gain(amount: number): void {
    if (this.isStaggered) return;
    this.current = Math.min(this.max, this.current + amount);
  }

  public triggerStagger(): void {
    this.current = 0;
    this.isStaggered = true;
    this.staggerRemaining = COMBAT_CONSTANTS.posture.staggerDurationSec;
    this.regenDelayRemaining = 0;
  }

  public reset(): void {
    this.current = this.max;
    this.regenDelayRemaining = 0;
    this.isStaggered = false;
    this.staggerRemaining = 0;
  }

  public update(dt: number): PostureTickResult {
    if (this.isStaggered) {
      this.staggerRemaining = Math.max(0, this.staggerRemaining - dt);
      if (this.staggerRemaining <= 0) {
        this.isStaggered = false;
        this.current = this.max * COMBAT_CONSTANTS.posture.postureAfterStaggerRatio;
        this.regenDelayRemaining = COMBAT_CONSTANTS.posture.regenDelaySec * 0.5;
        return { justRecoveredFromStagger: true };
      }
      return { justRecoveredFromStagger: false };
    }

    if (this.regenDelayRemaining > 0) {
      this.regenDelayRemaining = Math.max(0, this.regenDelayRemaining - dt);
    } else if (this.current < this.max) {
      this.current = Math.min(this.max, this.current + COMBAT_CONSTANTS.posture.regenPerSec * dt);
    }

    return { justRecoveredFromStagger: false };
  }
}
