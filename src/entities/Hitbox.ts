import * as THREE from 'three';
import {
  ArcHitboxSpec,
  ComboHitData,
  DuelistRole,
  HitboxSpec,
  RectHitboxSpec,
} from '../data/duelistProfiles';

export interface ActiveStrike {
  id: number;
  attackerRole: DuelistRole;
  origin: THREE.Vector3;
  facingAngle: number;
  hitbox: HitboxSpec;
  damage: number;
  postureDamage: number;
  hitstopSec: number;
  knockback: number;
  unblockable: boolean;
  guaranteedStagger?: boolean;
  remainingSec: number;
  hasResolved: boolean;
  isEcho: boolean;
  isSkill: boolean;
  isNp?: boolean;
  /** Basic combo index (0, 1, 2) for exact NP charge reward (+4 / +6 / +8) */
  comboHitIndex?: number;
  /** True for melee swings following attacker lunge; false for fixed ground NP zones */
  anchoredToAttacker?: boolean;
  /** Optional tighter hurtbox radius for narrow unblockable precision lanes */
  targetRadiusOverride?: number;
  slashColor: number;
}

export interface PendingEchoStrike {
  attackerRole: DuelistRole;
  origin: THREE.Vector3;
  facingAngle: number;
  comboHit: ComboHitData;
  damage: number;
  postureDamage: number;
  delayRemaining: number;
  /** Linked parent strike id so if parent is parried, echo cancels cleanly */
  parentStrikeId: number;
}

export interface PendingNpStrike {
  attackerRole: DuelistRole;
  origin: THREE.Vector3;
  facingAngle: number;
  hitbox: HitboxSpec;
  damage: number;
  hitstopSec: number;
  knockback: number;
  delayRemaining: number;
  activeDurationSec: number;
  slashColor: number;
  targetRadiusOverride?: number;
  /** Visual callback triggered right when this NP wave/cut erupts */
  onSpawnVfx: () => void;
}

export interface WindSlashProjectile {
  id: number;
  attackerRole: DuelistRole;
  position: THREE.Vector3;
  direction: THREE.Vector3;
  facingAngle: number;
  speed: number;
  traveled: number;
  maxRange: number;
  width: number;
  damage: number;
  postureDamage: number;
  hitstopSec: number;
  knockback: number;
  hasResolved: boolean;
  slashColor: number;
  slashCoreColor: number;
  mesh: THREE.Group;
}

/**
 * Tests whether a target circle on the XZ ground plane intersects a directional arc cone.
 */
export function testArcHit(
  origin: THREE.Vector3,
  facingAngle: number,
  hitbox: ArcHitboxSpec,
  targetPos: THREE.Vector3,
  targetRadius: number
): boolean {
  const fwdX = Math.sin(facingAngle);
  const fwdZ = Math.cos(facingAngle);
  const offset = hitbox.forwardOffset ?? 0;

  const dx = targetPos.x - (origin.x + fwdX * offset);
  const dz = targetPos.z - (origin.z + fwdZ * offset);
  const distSq = dx * dx + dz * dz;
  const maxDist = hitbox.range + targetRadius;

  if (distSq > maxDist * maxDist) return false;
  // Point-blank contact always connects
  if (distSq <= targetRadius * targetRadius * 0.85) return true;

  const dist = Math.sqrt(distSq);
  const dot = Math.max(-1, Math.min(1, (dx * fwdX + dz * fwdZ) / dist));
  const angleToTarget = Math.acos(dot);

  const halfConeRad = THREE.MathUtils.degToRad(hitbox.angleDeg * 0.5);
  const targetAngularPad = Math.asin(Math.min(1, targetRadius / Math.max(dist, 0.001)));

  return angleToTarget <= halfConeRad + targetAngularPad;
}

/**
 * Tests whether a target circle on the XZ ground plane intersects an oriented forward rectangle.
 */
export function testRectHit(
  origin: THREE.Vector3,
  facingAngle: number,
  hitbox: RectHitboxSpec,
  targetPos: THREE.Vector3,
  targetRadius: number
): boolean {
  const fwdX = Math.sin(facingAngle);
  const fwdZ = Math.cos(facingAngle);
  const rightX = fwdZ;
  const rightZ = -fwdX;
  const offset = hitbox.forwardOffset ?? 0;

  const rx = targetPos.x - origin.x;
  const rz = targetPos.z - origin.z;

  const along = rx * fwdX + rz * fwdZ;
  const across = Math.abs(rx * rightX + rz * rightZ);

  return (
    along >= offset - targetRadius &&
    along <= offset + hitbox.range + targetRadius &&
    across <= hitbox.width * 0.5 + targetRadius
  );
}

export function testHitbox(
  origin: THREE.Vector3,
  facingAngle: number,
  hitbox: HitboxSpec,
  targetPos: THREE.Vector3,
  targetRadius: number
): boolean {
  if (hitbox.shape === 'arc') {
    return testArcHit(origin, facingAngle, hitbox, targetPos, targetRadius);
  }
  return testRectHit(origin, facingAngle, hitbox, targetPos, targetRadius);
}

/**
 * Tests whether a moving wind-crescent projectile intersects the target circle.
 */
export function testProjectileHit(
  projPos: THREE.Vector3,
  facingAngle: number,
  width: number,
  thickness: number,
  targetPos: THREE.Vector3,
  targetRadius: number
): boolean {
  const fwdX = Math.sin(facingAngle);
  const fwdZ = Math.cos(facingAngle);
  const rightX = fwdZ;
  const rightZ = -fwdX;

  const rx = targetPos.x - projPos.x;
  const rz = targetPos.z - projPos.z;

  const along = Math.abs(rx * fwdX + rz * fwdZ);
  const across = Math.abs(rx * rightX + rz * rightZ);

  return along <= thickness * 0.5 + targetRadius && across <= width * 0.5 + targetRadius;
}
