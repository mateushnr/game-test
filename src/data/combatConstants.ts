/**
 * Universal combat rules defined in GDD Section 4.1 (symmetric for Musashi & Kojirou).
 */
export const COMBAT_CONSTANTS = {
  posture: {
    max: 100,
    regenDelaySec: 1.2,
    regenPerSec: 16,
    staggerDurationSec: 1.5,
    postureAfterStaggerRatio: 0.6, // recovers to 60%
  },
  dash: {
    postureCost: 8,
    cooldownSec: 1.0,
    durationSec: 0.2,
    iframeDurationSec: 0.18,
    speed: 19.5, // ~3.9m dash burst
  },
  skill: {
    postureCost: 20,
    cooldownSec: 7.5,
  },
  parry: {
    activeDurationSec: 0.24,
    recoveryDurationSec: 0.28,
    successPoseDurationSec: 0.22,
    successPostureGain: 25,
    successAttackerPostureDrain: 22,
    successHitstopSec: 0.09,
    successCounterWindowSec: 0.5,
    attackerRecoilDurationSec: 0.42,
    whiffPostureCost: 30,
  },
  movement: {
    forwardSpeedMultiplier: 1.0, // standard run speed
    strafeSpeedMultiplier: 0.76, // moderate sideways strafe speed
    backwardSpeedMultiplier: 0.58, // slower tactical backpedal speed
  },
  duelist: {
    collisionRadius: 0.55,
    minSeparation: 1.12,
    turnSpeedRadPerSec: 18,
    playerBaseHp: 130,
    aiBaseHp: 520,
    playerDamageMultiplier: 1.0,
    aiDamageMultiplier: 0.55,
    hitFlashDurationSec: 0.13,
  },
  ai: {
    parryCooldownSec: 10.0,
    parryMinPosture: 35,
    parryChanceIsolated: 0.18,
    parryChancePredictable: 0.42,
    maxConsecutiveRepeats: 2, // can repeat the same attack at most 1 time in a row
    windupTelegraphScale: 1.42, // readable ground telegraphs for fair reaction parrying
  },
  np: {
    maxCharge: 100,
    cutInFreezeSec: 0.55,
    cutInZoomMultiplier: 0.72,
    cutInZoomHoldSec: 0.75,
    // Gauge charge gains (GDD 4.1.D: basic attacks +4%..+8%, skill +10%, parry +20%)
    gainComboHits: [4, 6, 8] as readonly [number, number, number],
    gainEchoHit: 2,
    gainFifthFormHit: 10,
    gainTsubameWaveHit: 5,
    gainParrySuccess: 20,
    // AI guaranteed climax unlock at <= 15% HP
    aiAutoUnlockHpRatio: 0.15,
    // Tighter core hurtbox radius for unblockable precision lanes (fair narrow safe pockets)
    precisionLaneHurtboxRadius: 0.36,
  },
  /**
   * Balanced Online 1v1 PvP rules (human vs human, proportional HP & damage, symmetric timings).
   */
  pvp: {
    hpByDuelist: {
      musashi: 270, // High speed & Fifth Form burst -> slightly leaner HP
      kojirou: 290, // Slower footwork & longer recovery -> slightly sturdier HP
    },
    damageMultiplierByDuelist: {
      musashi: 0.88, // 3-hit combo ~74 dmg (103 w/ Fifth Form), full Kurikara NP ~113 (~39% Kojirou HP)
      kojirou: 0.84, // 3-hit combo ~84 dmg, Tsubame Kaze ~34, 3-cut center Tsubame Gaeshi ~111 (~41% Musashi HP)
    },
    windupScale: 1.05, // Symmetric crisp windups readable for human parrying on both sides
    npWindupSec: 0.78, // Fair human-reactable ground telegraph before unblockable NP strikes
    npRecoverySec: 0.58, // Fair whiff punish window for both duelists
    lowHpNpUnlockRatio: 0.2, // Symmetric climax comeback: either player unlocks NP at <= 20% HP
  },
} as const;

