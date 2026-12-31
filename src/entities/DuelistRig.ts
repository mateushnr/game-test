import * as THREE from 'three';
import { DuelistProfile, DuelistRole } from '../data/duelistProfiles';
import { DUELIST_MODEL_CONFIGS, WeaponBladeElement } from '../data/duelistModels';
import {
  addInkCreaseEdges,
  addInvertedHullOutline,
  createToonMaterial,
} from '../core/ToonMaterials';
import { BladeAnchorPair, BladeTrailVfx } from '../vfx/BladeTrailVfx';
import { loadDuelistModelBundle } from './ModelLoader';
import { SkinnedDuelistAnimator } from './SkinnedDuelistAnimator';

export type DuelistVisualState =
  | 'IDLE'
  | 'MOVE'
  | 'DASH'
  | 'PARRY_ACTIVE'
  | 'PARRY_RECOVERY'
  | 'PARRY_SUCCESS'
  | 'PARRY_RECOIL'
  | 'ATTACK_WINDUP'
  | 'ATTACK_ACTIVE'
  | 'ATTACK_RECOVERY'
  | 'SKILL_WINDUP'
  | 'SKILL_ACTIVE'
  | 'SKILL_RECOVERY'
  | 'NP_WINDUP'
  | 'NP_ACTIVE'
  | 'NP_RECOVERY'
  | 'STAGGERED'
  | 'DEFEATED';

export interface RigPoseContext {
  state: DuelistVisualState;
  moveSpeedRatio: number;
  isInvulnerable: boolean;
  attackIndex: number;
  swingDir: -1 | 0 | 1;
  /** Which hand(s) perform the current basic combo strike (drives Musashi Fire vs Water blade trails) */
  activeHand?: 'right' | 'left' | 'both';
  phaseProgress: number;
  fifthFormActive: boolean;
  npReady: boolean;
  hitFlashActive: boolean;
  /** Movement projected onto character's local +X (left) axis in [-1, 1] */
  localMoveX?: number;
  /** Movement projected onto character's local +Z (forward) axis in [-1, 1] */
  localMoveZ?: number;
  /** Total duration (sec) of current combat phase for frame-synced clip pacing */
  phaseDuration?: number;
  /** Monotonic attack/skill/NP cast counter to restart clips cleanly on consecutive attacks */
  attackToken?: number;
}

/**
 * Stylized Bold Graphic Ink Cartoon duelist rig.
 * Supports both final Blender-exported GLB SkinnedMesh rigs (Stage 6) and procedural
 * greybox fallback puppets seamlessly, honoring Section 5 technical contract:
 * - 1 unit = 1 meter (Musashi ~1.72m, Kojirou ~1.95m)
 * - Feet anchored at Y = 0
 * - Forward facing along +Z
 */
export class DuelistRig {
  public readonly root = new THREE.Group();
  private readonly bodyPivot = new THREE.Group();
  private readonly torsoGroup = new THREE.Group();
  private readonly headGroup = new THREE.Group();
  private readonly ponytailPivot = new THREE.Group();
  private readonly rightArmPivot = new THREE.Group();
  private readonly leftArmPivot = new THREE.Group();
  private readonly rightLegPivot = new THREE.Group();
  private readonly leftLegPivot = new THREE.Group();

  private readonly parryArcMesh: THREE.Mesh;
  private readonly teamRingMesh: THREE.Mesh;
  private readonly teamRingMat: THREE.MeshBasicMaterial;
  private readonly staggerHaloGroup = new THREE.Group();
  private readonly fifthFormAuraGroup = new THREE.Group();
  private readonly npReadyAuraGroup = new THREE.Group();
  private readonly npAuraMotes: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; phase: number; angle: number; radius: number }> = [];
  private readonly bodyMaterials: THREE.MeshToonMaterial[] = [];
  private readonly bladeMaterials: THREE.MeshToonMaterial[] = [];
  private readonly rightBladeMaterials: THREE.MeshToonMaterial[] = [];
  private readonly leftBladeMaterials: THREE.MeshToonMaterial[] = [];
  private readonly proceduralBladeAnchors: BladeAnchorPair[] = [];
  private readonly bladeTrailVfx: BladeTrailVfx | null;

  private readonly profile: DuelistProfile;
  private readonly scaleRatio: number;
  private animTime = 0;

  private skinnedAnimator: SkinnedDuelistAnimator | null = null;
  private disposed = false;

  constructor(profile: DuelistProfile, role: DuelistRole, scene?: THREE.Scene) {
    this.profile = profile;
    // Normalize base 1.8m humanoid skeleton proportions to exact GDD height
    this.scaleRatio = profile.height / 1.8;

    this.root.name = `DuelistRig_${profile.id}_${role}`;
    this.bodyPivot.scale.setScalar(this.scaleRatio);
    this.root.add(this.bodyPivot);

    this.buildCharacterGeometry();

    this.bladeTrailVfx = scene ? new BladeTrailVfx(scene) : null;
    if (this.bladeTrailVfx && this.proceduralBladeAnchors.length > 0) {
      this.bladeTrailVfx.setAnchors(this.proceduralBladeAnchors);
    }

    this.parryArcMesh = this.buildParryGuardVisual();
    this.parryArcMesh.visible = false;
    this.root.add(this.parryArcMesh);

    this.teamRingMat = new THREE.MeshBasicMaterial({
      color: 0x59d5ff,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.teamRingMesh = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.74, 36), this.teamRingMat);
    this.teamRingMesh.rotation.x = -Math.PI / 2;
    this.teamRingMesh.position.y = 0.035;
    this.teamRingMesh.visible = false;
    this.root.add(this.teamRingMesh);

    this.buildStaggerHalo();
    this.staggerHaloGroup.visible = false;
    this.root.add(this.staggerHaloGroup);

    this.buildFifthFormAura();
    this.fifthFormAuraGroup.visible = false;
    this.root.add(this.fifthFormAuraGroup);

    this.buildNpReadyAura();
    this.npReadyAuraGroup.visible = false;
    this.root.add(this.npReadyAuraGroup);

    // Mount final GLB character & weapon models when configured for this duelist
    if (DUELIST_MODEL_CONFIGS[profile.id]) {
      this.initSkinnedGlbModel();
    }
  }

  public setTeamRing(color: number | null): void {
    if (color === null) {
      this.teamRingMesh.visible = false;
      return;
    }
    this.teamRingMat.color.setHex(color);
    this.teamRingMesh.visible = true;
  }

  public resetAnimationState(): void {
    this.animTime = 0;
    this.skinnedAnimator?.reset();
    this.bladeTrailVfx?.clear();
  }

  private initSkinnedGlbModel(): void {
    void loadDuelistModelBundle(this.profile.id)
      .then((bundle) => {
        if (this.disposed || !bundle) return;
        const animator = new SkinnedDuelistAnimator(bundle);
        this.skinnedAnimator = animator;
        this.root.add(animator.root);
        // Swap out procedural greybox puppet cleanly once final GLB is mounted
        this.bodyPivot.visible = false;
        if (this.bladeTrailVfx && animator.bladeAnchors.length > 0) {
          this.bladeTrailVfx.setAnchors(animator.bladeAnchors);
        }
      })
      .catch((err) => {
        console.warn(`[DuelistRig] Falling back to greybox rig for ${this.profile.id}:`, err);
      });
  }

  public updatePose(dt: number, ctx: RigPoseContext): void {
    this.animTime += dt;
    const t = this.animTime;
    const p = Math.max(0, Math.min(1, ctx.phaseProgress));

    if (this.skinnedAnimator) {
      this.skinnedAnimator.update(dt, ctx);
    } else {
      this.updateProceduralPose(t, p, ctx);
      this.root.updateMatrixWorld(true);
    }

    this.updateBladeTrails(dt, p, ctx);
    this.updateVisualOverlays(t, ctx);
  }

  private updateBladeTrails(dt: number, p: number, ctx: RigPoseContext): void {
    if (!this.bladeTrailVfx) return;

    const hand = ctx.activeHand ?? 'right';
    let activeHands: 'none' | 'right' | 'left' | 'both' = 'none';
    let intensity = 0;
    let particleScale = 1.0;

    switch (ctx.state) {
      case 'ATTACK_WINDUP':
        if (p >= 0.68) {
          activeHands = hand;
          intensity = ((p - 0.68) / 0.32) * 0.72;
          particleScale = 0.65;
        }
        break;
      case 'ATTACK_ACTIVE':
        activeHands = hand;
        intensity = ctx.fifthFormActive ? 1.12 : 1.0;
        particleScale = ctx.fifthFormActive ? 1.2 : 1.0;
        break;
      case 'ATTACK_RECOVERY':
        if (p <= 0.36) {
          activeHands = hand;
          intensity = (1 - p / 0.36) * 0.65;
          particleScale = 0.55;
        }
        break;
      case 'SKILL_WINDUP':
        if (p >= 0.72) {
          activeHands = 'both';
          intensity = ((p - 0.72) / 0.28) * 0.65;
          particleScale = 0.7;
        }
        break;
      case 'SKILL_ACTIVE':
        activeHands = 'both';
        intensity = 1.15;
        particleScale = 1.25;
        break;
      case 'SKILL_RECOVERY':
        if (p <= 0.28) {
          activeHands = 'both';
          intensity = (1 - p / 0.28) * 0.55;
          particleScale = 0.45;
        }
        break;
      case 'NP_ACTIVE':
        activeHands = 'both';
        intensity = 1.28;
        particleScale = 1.45;
        break;
      case 'PARRY_SUCCESS':
        if (p <= 0.55) {
          activeHands = 'both';
          intensity = (1 - p / 0.55) * 0.6;
          particleScale = 0.5;
        }
        break;
      default:
        break;
    }

    this.bladeTrailVfx.update(dt, { activeHands, intensity, particleScale });
  }

  private updateProceduralPose(t: number, p: number, ctx: RigPoseContext): void {
    // Reset default transforms before layering state animation
    this.bodyPivot.position.set(0, 0, 0);
    this.bodyPivot.rotation.set(0, 0, 0);
    this.torsoGroup.rotation.set(0, 0, 0);
    this.headGroup.rotation.set(0, 0, 0);
    this.rightLegPivot.rotation.set(0, 0, 0);
    this.leftLegPivot.rotation.set(0, 0, 0);

    // Default combat weapon stances
    if (this.profile.id === 'musashi') {
      this.rightArmPivot.rotation.set(-0.35, 0.25, -0.35);
      this.leftArmPivot.rotation.set(-0.25, -0.3, 0.42);
    } else {
      // Kojirou serene diagonal carry with Monohoshizao
      this.rightArmPivot.rotation.set(-0.22, 0.42, -0.25);
      this.leftArmPivot.rotation.set(0.18, -0.1, 0.16);
    }

    this.ponytailPivot.rotation.x = 0.28 + Math.sin(t * 3.1) * 0.08;
    this.ponytailPivot.rotation.z = Math.cos(t * 2.4) * 0.07;

    switch (ctx.state) {
      case 'IDLE': {
        const breath = Math.sin(t * 2.8);
        this.bodyPivot.position.y = breath * 0.025;
        this.torsoGroup.rotation.x = 0.05 + breath * 0.02;
        break;
      }

      case 'MOVE': {
        const stride = Math.sin(t * 13.5) * Math.min(1, ctx.moveSpeedRatio);
        this.bodyPivot.position.y = Math.abs(stride) * 0.075;
        this.torsoGroup.rotation.x = 0.22 * ctx.moveSpeedRatio;
        this.torsoGroup.rotation.y = stride * 0.14;
        this.rightLegPivot.rotation.x = stride * 0.62;
        this.leftLegPivot.rotation.x = -stride * 0.62;
        this.rightArmPivot.rotation.x -= stride * 0.22;
        this.leftArmPivot.rotation.x += stride * 0.28;
        this.ponytailPivot.rotation.x = 0.65 + Math.abs(stride) * 0.18;
        break;
      }

      case 'DASH': {
        this.bodyPivot.position.y = -0.12;
        this.torsoGroup.rotation.x = 0.56;
        this.rightLegPivot.rotation.x = -0.7;
        this.leftLegPivot.rotation.x = 0.45;
        this.rightArmPivot.rotation.set(0.65, 0.35, -0.5);
        this.leftArmPivot.rotation.set(0.65, -0.35, 0.5);
        this.ponytailPivot.rotation.x = 1.05;
        break;
      }

      case 'ATTACK_WINDUP': {
        const coil = Math.min(1, p * 1.15);
        this.bodyPivot.position.y = -0.05 * coil;
        this.torsoGroup.rotation.x = 0.18 * coil;
        this.rightLegPivot.rotation.x = -0.3 * coil;
        this.leftLegPivot.rotation.x = 0.25 * coil;

        if (this.profile.id === 'musashi') {
          if (ctx.swingDir === 1) {
            this.torsoGroup.rotation.y = -0.68 * coil;
            this.rightArmPivot.rotation.set(-1.55 * coil, 0.65, -0.85);
            this.leftArmPivot.rotation.set(-0.3, -0.35, 0.45);
          } else if (ctx.swingDir === -1) {
            this.torsoGroup.rotation.y = 0.68 * coil;
            this.leftArmPivot.rotation.set(-1.55 * coil, -0.65, 0.85);
            this.rightArmPivot.rotation.set(-0.3, 0.35, -0.45);
          } else {
            // Dual X-slash coil: both swords pulled back wide
            this.torsoGroup.rotation.x = 0.28 * coil;
            this.rightArmPivot.rotation.set(-1.3 * coil, 0.9, -1.1);
            this.leftArmPivot.rotation.set(-1.3 * coil, -0.9, 1.1);
          }
        } else {
          // Kojirou wide nodachi windup
          if (ctx.swingDir === 1) {
            this.torsoGroup.rotation.y = -0.85 * coil;
            this.rightArmPivot.rotation.set(-0.85 * coil, 1.15 * coil, -0.95);
            this.leftArmPivot.rotation.set(-0.4, 0.4, 0.25);
          } else if (ctx.swingDir === -1) {
            this.torsoGroup.rotation.y = 0.78 * coil;
            this.rightArmPivot.rotation.set(0.35 * coil, -0.95 * coil, -0.5);
            this.leftArmPivot.rotation.set(0.25, -0.4, 0.35);
          } else {
            // Hit 3: Estocada do Vento (piercing wind thrust coil)
            this.bodyPivot.position.y = -0.14 * coil;
            this.torsoGroup.rotation.y = -0.52 * coil;
            this.torsoGroup.rotation.x = 0.32 * coil;
            this.rightArmPivot.rotation.set(0.55 * coil, 0.25, -0.35);
            this.leftArmPivot.rotation.set(-0.6, 0.3, 0.2);
          }
        }
        break;
      }

      case 'ATTACK_ACTIVE': {
        const sweep = 1 - Math.pow(1 - p, 3);
        this.bodyPivot.position.y = -0.08;
        this.torsoGroup.rotation.x = 0.32;
        this.rightLegPivot.rotation.x = 0.45;
        this.leftLegPivot.rotation.x = -0.4;
        this.ponytailPivot.rotation.x = 0.95;

        if (this.profile.id === 'musashi') {
          if (ctx.swingDir === 1) {
            this.torsoGroup.rotation.y = THREE.MathUtils.lerp(-0.68, 0.82, sweep);
            this.rightArmPivot.rotation.set(-1.15, THREE.MathUtils.lerp(0.75, -1.15, sweep), -0.55);
          } else if (ctx.swingDir === -1) {
            this.torsoGroup.rotation.y = THREE.MathUtils.lerp(0.68, -0.82, sweep);
            this.leftArmPivot.rotation.set(-1.15, THREE.MathUtils.lerp(-0.75, 1.15, sweep), 0.55);
          } else {
            // Dual X-slash scissor cross
            this.rightArmPivot.rotation.set(-1.25, THREE.MathUtils.lerp(0.9, -1.1, sweep), -0.4);
            this.leftArmPivot.rotation.set(-1.25, THREE.MathUtils.lerp(-0.9, 1.1, sweep), 0.4);
          }
        } else {
          if (ctx.swingDir === 1) {
            this.torsoGroup.rotation.y = THREE.MathUtils.lerp(-0.85, 0.95, sweep);
            this.rightArmPivot.rotation.set(-0.95, THREE.MathUtils.lerp(1.15, -1.25, sweep), -0.65);
          } else if (ctx.swingDir === -1) {
            this.torsoGroup.rotation.y = THREE.MathUtils.lerp(0.78, -0.85, sweep);
            this.rightArmPivot.rotation.set(THREE.MathUtils.lerp(0.35, -1.65, sweep), -0.35, -0.3);
          } else {
            // Hit 3: Extreme forward lunge thrust
            this.bodyPivot.position.y = -0.14;
            this.torsoGroup.rotation.x = 0.48;
            this.torsoGroup.rotation.y = 0.22;
            this.rightArmPivot.rotation.set(-1.45, -0.08, -0.1);
            this.leftArmPivot.rotation.set(0.45, -0.35, 0.45);
          }
        }
        break;
      }

      case 'ATTACK_RECOVERY': {
        const settle = 1 - p;
        this.torsoGroup.rotation.x = 0.18 * settle;
        this.torsoGroup.rotation.y = (ctx.swingDir || 1) * 0.45 * settle;
        if (this.profile.id === 'musashi') {
          this.rightArmPivot.rotation.set(-0.35 - 0.55 * settle, 0.25 - 0.6 * settle, -0.35);
          this.leftArmPivot.rotation.set(-0.25 - 0.45 * settle, -0.3 + 0.5 * settle, 0.42);
        } else {
          this.rightArmPivot.rotation.set(-0.22 - 0.6 * settle, 0.42 - 0.8 * settle, -0.25);
        }
        break;
      }

      case 'SKILL_WINDUP': {
        const coil = Math.min(1, p * 1.2);
        this.bodyPivot.position.y = -0.16 * coil;
        this.torsoGroup.rotation.x = 0.36 * coil;
        if (this.profile.id === 'musashi') {
          this.rightArmPivot.rotation.set(0.55 * coil, 0.6, -0.9);
          this.leftArmPivot.rotation.set(0.55 * coil, -0.6, 0.9);
        } else {
          this.torsoGroup.rotation.y = -0.75 * coil;
          this.rightArmPivot.rotation.set(-0.9 * coil, 1.05 * coil, -0.75);
        }
        break;
      }

      case 'SKILL_ACTIVE': {
        this.bodyPivot.position.y = -0.12;
        this.torsoGroup.rotation.x = 0.46;
        this.ponytailPivot.rotation.x = 1.1;
        if (this.profile.id === 'musashi') {
          const swing = Math.sin(p * Math.PI);
          this.torsoGroup.rotation.y = (p - 0.5) * 1.4;
          this.rightArmPivot.rotation.set(-1.35, -0.8 * swing, -0.5);
          this.leftArmPivot.rotation.set(-1.35, 0.8 * swing, 0.5);
        } else {
          // Graceful gliding double slash motion
          const flick = Math.sin(p * Math.PI * 2);
          this.torsoGroup.rotation.y = flick * 0.72;
          this.rightArmPivot.rotation.set(-1.05, flick * 1.0, -0.55);
          this.leftArmPivot.rotation.set(-0.4, -0.35, 0.35);
        }
        break;
      }

      case 'SKILL_RECOVERY': {
        const settle = 1 - p;
        this.torsoGroup.rotation.x = 0.24 * settle;
        this.rightArmPivot.rotation.x -= 0.4 * settle;
        break;
      }

      case 'NP_WINDUP': {
        const charge = Math.min(1, p * 1.15);
        this.ponytailPivot.rotation.x = 0.85 + Math.sin(t * 20) * 0.14;
        if (this.profile.id === 'musashi') {
          // Musashi crosses & raises both katanas channeling Kurikara flame
          this.bodyPivot.position.y = 0.04 * charge + Math.sin(t * 24) * 0.02;
          this.torsoGroup.rotation.x = -0.14 * charge;
          this.rightArmPivot.rotation.set(-1.58 * charge, -0.52 * charge, -0.78);
          this.leftArmPivot.rotation.set(-1.58 * charge, 0.52 * charge, 0.78);
        } else {
          // Kojirou low serene iaijutsu crouch — Monohoshizao drawn back for Tsubame Gaeshi
          this.bodyPivot.position.y = -0.22 * charge;
          this.torsoGroup.rotation.x = 0.34 * charge;
          this.torsoGroup.rotation.y = -0.92 * charge;
          this.rightLegPivot.rotation.x = -0.45 * charge;
          this.leftLegPivot.rotation.x = 0.45 * charge;
          this.rightArmPivot.rotation.set(-0.65 * charge, 1.25 * charge, -0.82);
          this.leftArmPivot.rotation.set(-0.45 * charge, 0.55 * charge, 0.25);
        }
        break;
      }

      case 'NP_ACTIVE': {
        this.ponytailPivot.rotation.x = 1.18;
        if (this.profile.id === 'musashi') {
          // 4 rapid alternating colossal celestial waves
          const slashCycle = Math.sin(p * Math.PI * 4);
          this.bodyPivot.position.y = -0.06;
          this.torsoGroup.rotation.x = 0.32;
          this.torsoGroup.rotation.y = slashCycle * 0.75;
          this.rightArmPivot.rotation.set(-1.35, -slashCycle * 1.1, -0.55);
          this.leftArmPivot.rotation.set(-1.35, slashCycle * 1.1, 0.55);
        } else {
          // Blinding triple simultaneous flash swing
          const flash = Math.sin(p * Math.PI * 3);
          this.bodyPivot.position.y = -0.12;
          this.torsoGroup.rotation.x = 0.42;
          this.torsoGroup.rotation.y = THREE.MathUtils.lerp(-0.95, 1.05, Math.min(1, p * 2.2));
          this.rightArmPivot.rotation.set(-1.25 + flash * 0.45, flash * 1.15, -0.45);
          this.leftArmPivot.rotation.set(0.35, -0.3, 0.35);
        }
        break;
      }

      case 'NP_RECOVERY': {
        const settle = 1 - p;
        this.torsoGroup.rotation.x = 0.28 * settle;
        this.torsoGroup.rotation.y = (this.profile.id === 'kojirou' ? 0.85 : 0.4) * settle;
        if (this.profile.id === 'musashi') {
          this.rightArmPivot.rotation.set(-0.35 - 0.8 * settle, 0.25 - 0.7 * settle, -0.45);
          this.leftArmPivot.rotation.set(-0.25 - 0.8 * settle, -0.3 + 0.7 * settle, 0.45);
        } else {
          this.rightArmPivot.rotation.set(-0.22 - 0.85 * settle, 0.42 - 0.9 * settle, -0.3);
        }
        break;
      }

      case 'PARRY_ACTIVE': {
        this.bodyPivot.position.y = -0.06;
        this.torsoGroup.rotation.x = 0.14;
        if (this.profile.id === 'musashi') {
          this.rightArmPivot.rotation.set(-1.25, -0.68, -0.55);
          this.leftArmPivot.rotation.set(-1.2, 0.72, 0.55);
        } else {
          this.rightArmPivot.rotation.set(-1.35, -0.82, -0.42);
          this.leftArmPivot.rotation.set(-1.05, 0.55, 0.22);
        }
        break;
      }

      case 'PARRY_RECOVERY': {
        this.torsoGroup.rotation.x = -0.16;
        this.torsoGroup.rotation.z = 0.1;
        this.rightArmPivot.rotation.set(0.25, 0.55, -0.65);
        this.leftArmPivot.rotation.set(0.2, -0.5, 0.65);
        break;
      }

      case 'PARRY_SUCCESS': {
        this.bodyPivot.position.y = 0.04;
        this.torsoGroup.rotation.y = -0.25;
        this.rightArmPivot.rotation.set(-1.1, 0.45, -0.75);
        this.leftArmPivot.rotation.set(-0.95, -0.45, 0.75);
        break;
      }

      case 'PARRY_RECOIL': {
        // Knocked back off-balance after enemy parried your strike
        const knock = 1 - p * 0.6;
        this.bodyPivot.position.y = -0.05;
        this.torsoGroup.rotation.x = -0.34 * knock;
        this.torsoGroup.rotation.z = 0.22 * knock;
        this.rightArmPivot.rotation.set(-0.75, 0.95, -1.15);
        this.leftArmPivot.rotation.set(-0.65, -0.85, 1.05);
        break;
      }

      case 'STAGGERED': {
        this.bodyPivot.position.y = -0.16;
        this.torsoGroup.rotation.x = 0.36 + Math.sin(t * 7) * 0.06;
        this.torsoGroup.rotation.z = Math.sin(t * 6.5) * 0.2;
        this.headGroup.rotation.z = Math.cos(t * 8) * 0.26;
        this.rightArmPivot.rotation.set(0.35, 0.3, -0.9);
        this.leftArmPivot.rotation.set(0.35, -0.3, 0.9);
        break;
      }

      case 'DEFEATED': {
        // Dramatic kneeling defeat pose
        this.bodyPivot.position.y = -0.42;
        this.torsoGroup.rotation.x = 0.68;
        this.torsoGroup.rotation.z = 0.14;
        this.headGroup.rotation.x = 0.35;
        this.rightLegPivot.rotation.x = -1.15;
        this.leftLegPivot.rotation.x = 0.85;
        this.rightArmPivot.rotation.set(0.3, 0.2, -0.75);
        this.leftArmPivot.rotation.set(0.2, -0.2, 0.75);
        break;
      }
    }
  }

  private updateVisualOverlays(t: number, ctx: RigPoseContext): void {
    // Visual overlays for active states
    this.parryArcMesh.visible = ctx.state === 'PARRY_ACTIVE' || ctx.state === 'PARRY_SUCCESS';
    if (this.parryArcMesh.visible) {
      const pulse = ctx.state === 'PARRY_SUCCESS' ? 1.24 : 1.0 + Math.sin(t * 24) * 0.05;
      this.parryArcMesh.scale.set(pulse, pulse, pulse);
    }

    this.staggerHaloGroup.visible = ctx.state === 'STAGGERED';
    if (this.staggerHaloGroup.visible) {
      this.staggerHaloGroup.rotation.y = t * 4.2;
    }

    this.fifthFormAuraGroup.visible = ctx.fifthFormActive && ctx.state !== 'DEFEATED';
    if (this.fifthFormAuraGroup.visible) {
      this.fifthFormAuraGroup.rotation.y = t * 2.4;
      const pulse = 1 + Math.sin(t * 7) * 0.04;
      this.fifthFormAuraGroup.scale.set(pulse, 1, pulse);
    }

    const castingNp = ctx.state === 'NP_WINDUP' || ctx.state === 'NP_ACTIVE';
    this.npReadyAuraGroup.visible = (ctx.npReady || castingNp) && ctx.state !== 'DEFEATED';
    if (this.npReadyAuraGroup.visible) {
      const riseSpeed = castingNp ? 1.25 : 0.48;
      const maxOpacity = castingNp ? 0.46 : 0.24;
      for (let i = 0; i < this.npAuraMotes.length; i++) {
        const m = this.npAuraMotes[i];
        const cycle = (t * riseSpeed + m.phase) % 1;
        const a = m.angle + t * (castingNp ? 2.4 : 0.9);
        const r = m.radius * (1 - cycle * 0.25);
        m.mesh.position.set(Math.cos(a) * r, 0.22 + cycle * 1.45, Math.sin(a) * r);
        const env = Math.sin(cycle * Math.PI);
        m.mat.opacity = env * maxOpacity;
        const s = 0.55 + env * 0.65;
        m.mesh.scale.setScalar(s);
      }
    }

    // Subtle emissive highlights (hit flash > parry > recoil/stagger > NP cast > dash > fifth form)
    let emissiveHex = 0x000000;
    let emissivePower = 0;

    if (ctx.hitFlashActive) {
      emissiveHex = 0xffffff;
      emissivePower = 0.85;
    } else if (castingNp) {
      emissiveHex = this.profile.noblePhantasm.primaryColor;
      emissivePower = 0.18 + Math.sin(t * 16) * 0.06;
    } else if (ctx.isInvulnerable) {
      emissiveHex = this.profile.colors.dashTrail;
      emissivePower = 0.22;
    } else if (ctx.state === 'PARRY_SUCCESS') {
      emissiveHex = this.profile.colors.parryFlash;
      emissivePower = 0.62;
    } else if (ctx.state === 'PARRY_RECOIL') {
      emissiveHex = 0xff9f43;
      emissivePower = 0.36;
    } else if (ctx.state === 'STAGGERED') {
      emissiveHex = 0x8a1426;
      emissivePower = 0.24 + Math.sin(t * 14) * 0.12;
    } else if (ctx.fifthFormActive) {
      emissiveHex = 0xff5a36;
      emissivePower = 0.05 + Math.sin(t * 7) * 0.02;
    }

    const activeBodyMats = this.skinnedAnimator ? this.skinnedAnimator.bodyMaterials : this.bodyMaterials;
    for (const mat of activeBodyMats) {
      mat.emissive.setHex(emissiveHex);
      mat.emissiveIntensity = emissivePower;
    }

    const baseIdleGlow = this.skinnedAnimator ? 0.14 : 0.24;
    const isSwingState =
      ctx.state === 'ATTACK_WINDUP' ||
      ctx.state === 'ATTACK_ACTIVE' ||
      ctx.state === 'SKILL_ACTIVE' ||
      ctx.state === 'NP_ACTIVE';
    const activeHand =
      ctx.state === 'SKILL_ACTIVE' || ctx.state === 'NP_ACTIVE' || castingNp
        ? 'both'
        : ctx.activeHand ?? 'right';

    const getHandBoost = (hand: 'right' | 'left'): number => {
      if (castingNp) return 0.92;
      if (ctx.fifthFormActive) {
        const isActiveHand = activeHand === 'both' || activeHand === hand;
        return isSwingState && isActiveHand ? 0.78 : 0.42;
      }
      if (isSwingState) {
        const isActiveHand = activeHand === 'both' || activeHand === hand;
        if (ctx.state === 'ATTACK_WINDUP') {
          return isActiveHand ? 0.38 : baseIdleGlow;
        }
        return isActiveHand ? 0.62 : baseIdleGlow;
      }
      if (ctx.npReady) return 0.36;
      return baseIdleGlow;
    };

    const rightMats = this.skinnedAnimator
      ? this.skinnedAnimator.rightBladeMaterials
      : this.rightBladeMaterials;
    const leftMats = this.skinnedAnimator
      ? this.skinnedAnimator.leftBladeMaterials
      : this.leftBladeMaterials;

    const rightBoost = getHandBoost('right');
    for (const bMat of rightMats) {
      bMat.emissiveIntensity = rightBoost;
    }
    const leftBoost = getHandBoost('left');
    for (const bMat of leftMats) {
      bMat.emissiveIntensity = leftBoost;
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.bladeTrailVfx?.dispose();

    // Detach & cleanly dispose skinned GLB animator FIRST so we never free shared cached GLB geometries/textures
    if (this.skinnedAnimator) {
      this.root.remove(this.skinnedAnimator.root);
      this.skinnedAnimator.dispose();
      this.skinnedAnimator = null;
    }

    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
  }

  private createTrackedToonMat(color: number): THREE.MeshToonMaterial {
    const mat = createToonMaterial({ color });
    this.bodyMaterials.push(mat);
    return mat;
  }

  private buildCharacterGeometry(): void {
    const c = this.profile.colors;
    const primaryMat = this.createTrackedToonMat(c.primary);
    const secondaryMat = this.createTrackedToonMat(c.secondary);
    const accentMat = this.createTrackedToonMat(c.accent);
    const hairMat = this.createTrackedToonMat(c.hair);
    const skinMat = this.createTrackedToonMat(c.skin);
    const bootMat = this.createTrackedToonMat(0x221f2b);

    // Legs (pivoted at hip Y = 0.82)
    this.leftLegPivot.position.set(-0.15, 0.82, 0);
    this.rightLegPivot.position.set(0.15, 0.82, 0);
    this.bodyPivot.add(this.leftLegPivot, this.rightLegPivot);

    const legGeo = new THREE.CapsuleGeometry(0.095, 0.56, 4, 8);
    for (const [pivot, isMusashi] of [
      [this.leftLegPivot, this.profile.id === 'musashi'],
      [this.rightLegPivot, this.profile.id === 'musashi'],
    ] as const) {
      const leg = new THREE.Mesh(legGeo, isMusashi ? secondaryMat : primaryMat);
      leg.position.y = -0.38;
      leg.castShadow = true;
      addInvertedHullOutline(leg, 0.032, 'normal');
      pivot.add(leg);

      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 0.26), bootMat);
      foot.position.set(0, -0.76, 0.04);
      foot.castShadow = true;
      addInkCreaseEdges(foot, 30);
      pivot.add(foot);
    }

    // Torso pivot at waist (Y = 0.84)
    this.torsoGroup.position.set(0, 0.84, 0);
    this.bodyPivot.add(this.torsoGroup);

    const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.36, 0.48, 8), primaryMat);
    skirt.position.y = -0.14;
    skirt.castShadow = true;
    addInvertedHullOutline(skirt, 0.035, 'normal');
    this.torsoGroup.add(skirt);

    const obi = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.24, 0.16, 10), accentMat);
    obi.position.y = 0.08;
    obi.castShadow = true;
    addInvertedHullOutline(obi, 0.028, 'normal');
    this.torsoGroup.add(obi);

    const chest = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.48, 0.26),
      this.profile.id === 'kojirou' ? secondaryMat : primaryMat
    );
    chest.position.y = 0.36;
    chest.castShadow = true;
    addInvertedHullOutline(chest, 0.04, 'scale');
    addInkCreaseEdges(chest, 30);
    this.torsoGroup.add(chest);

    if (this.profile.id === 'musashi') {
      const pauldron = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.14, 0.28), secondaryMat);
      pauldron.position.set(0.26, 0.56, 0);
      pauldron.rotation.z = -0.22;
      pauldron.castShadow = true;
      addInkCreaseEdges(pauldron, 30);
      this.torsoGroup.add(pauldron);

      const bow = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.18, 0.14), secondaryMat);
      bow.position.set(0, 0.12, -0.22);
      bow.castShadow = true;
      addInkCreaseEdges(bow, 30);
      this.torsoGroup.add(bow);
    } else {
      for (const side of [-1, 1]) {
        const lapel = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.52, 0.3), secondaryMat);
        lapel.position.set(side * 0.19, 0.36, 0.02);
        lapel.castShadow = true;
        addInkCreaseEdges(lapel, 30);
        this.torsoGroup.add(lapel);
      }
    }

    // Head + signature high ponytail
    this.headGroup.position.set(0, 0.72, 0);
    this.torsoGroup.add(this.headGroup);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), skinMat);
    head.castShadow = true;
    addInvertedHullOutline(head, 0.032, 'normal');
    this.headGroup.add(head);

    const hairCap = new THREE.Mesh(
      new THREE.SphereGeometry(0.175, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.65),
      hairMat
    );
    hairCap.position.set(0, 0.02, -0.02);
    hairCap.castShadow = true;
    addInvertedHullOutline(hairCap, 0.03, 'normal');
    this.headGroup.add(hairCap);

    this.ponytailPivot.position.set(0, 0.09, -0.15);
    this.headGroup.add(this.ponytailPivot);

    const tailLen = this.profile.id === 'kojirou' ? 0.68 : 0.44;
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.11, tailLen, 7), hairMat);
    tail.rotation.x = Math.PI;
    tail.position.set(0, -tailLen * 0.42, -0.08);
    tail.castShadow = true;
    addInvertedHullOutline(tail, 0.03, 'normal');
    this.ponytailPivot.add(tail);

    // Arms + Iconic Weapons
    this.rightArmPivot.position.set(0.28, 0.52, 0);
    this.leftArmPivot.position.set(-0.28, 0.52, 0);
    this.torsoGroup.add(this.rightArmPivot, this.leftArmPivot);

    const armGeo = new THREE.CapsuleGeometry(0.075, 0.36, 4, 8);

    const rArm = new THREE.Mesh(armGeo, primaryMat);
    rArm.position.y = -0.22;
    rArm.castShadow = true;
    addInvertedHullOutline(rArm, 0.028, 'normal');
    this.rightArmPivot.add(rArm);

    const lArm = new THREE.Mesh(armGeo, primaryMat);
    lArm.position.y = -0.22;
    lArm.castShadow = true;
    addInvertedHullOutline(lArm, 0.028, 'normal');
    this.leftArmPivot.add(lArm);

    if (this.profile.id === 'musashi') {
      const fireKatana = this.buildSwordMesh(1.12, 0x2a1820, 0xe8b944, 0xeef3ff, 0xff5a36, 'right', 'fire');
      fireKatana.position.set(0, -0.44, 0.08);
      fireKatana.rotation.x = Math.PI * 0.42;
      this.rightArmPivot.add(fireKatana);

      const waterKatana = this.buildSwordMesh(0.94, 0x182238, 0x7dd3fc, 0xeef8ff, 0x38bdf8, 'left', 'water');
      waterKatana.position.set(0, -0.44, 0.08);
      waterKatana.rotation.x = Math.PI * 0.42;
      this.leftArmPivot.add(waterKatana);
    } else {
      const monohoshizao = this.buildSwordMesh(1.92, 0x272038, 0xc7b272, 0xf2f4ff, 0xa78bfa, 'right', 'wind');
      monohoshizao.position.set(0, -0.44, 0.06);
      monohoshizao.rotation.x = Math.PI * 0.36;
      this.rightArmPivot.add(monohoshizao);
    }
  }

  private buildSwordMesh(
    bladeLength: number,
    hiltColor: number,
    tsubaColor: number,
    bladeColor: number,
    edgeTint: number,
    hand: 'right' | 'left',
    element: WeaponBladeElement
  ): THREE.Group {
    const sword = new THREE.Group();

    const hiltLen = bladeLength > 1.5 ? 0.44 : 0.28;
    const hilt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.028, hiltLen, 6),
      createToonMaterial({ color: hiltColor })
    );
    hilt.position.y = -hiltLen * 0.35;
    sword.add(hilt);

    const tsuba = new THREE.Mesh(
      new THREE.CylinderGeometry(0.075, 0.075, 0.025, 8),
      createToonMaterial({ color: tsubaColor })
    );
    tsuba.position.y = hiltLen * 0.16;
    sword.add(tsuba);

    const bladeMat = new THREE.MeshToonMaterial({
      color: bladeColor,
      emissive: edgeTint,
      emissiveIntensity: 0.24,
    });
    this.bladeMaterials.push(bladeMat);
    if (hand === 'left') {
      this.leftBladeMaterials.push(bladeMat);
    } else {
      this.rightBladeMaterials.push(bladeMat);
    }

    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.044, bladeLength, 0.095), bladeMat);
    blade.position.y = hiltLen * 0.16 + bladeLength * 0.5;
    blade.castShadow = true;
    addInvertedHullOutline(blade, 0.025, 'normal');
    sword.add(blade);

    const baseAnchor = new THREE.Object3D();
    baseAnchor.position.set(0, hiltLen * 0.16 + bladeLength * 0.12, 0);
    const tipAnchor = new THREE.Object3D();
    tipAnchor.position.set(0, hiltLen * 0.16 + bladeLength, 0);
    sword.add(baseAnchor, tipAnchor);

    this.proceduralBladeAnchors.push({
      id: `proc_${this.profile.id}_${hand}_${element}`,
      hand,
      element,
      base: baseAnchor,
      tip: tipAnchor,
    });

    return sword;
  }

  private buildParryGuardVisual(): THREE.Mesh {
    const geo = new THREE.TorusGeometry(0.86, 0.044, 6, 22, Math.PI * 0.72);
    const mat = new THREE.MeshBasicMaterial({
      color: this.profile.colors.parryFlash,
      transparent: true,
      opacity: 0.74,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const arc = new THREE.Mesh(geo, mat);
    arc.rotation.x = Math.PI / 2;
    arc.rotation.z = Math.PI * 0.14;
    arc.position.set(0, 1.05, 0.16);
    addInvertedHullOutline(arc, 0.018, 'normal');
    return arc;
  }

  private buildStaggerHalo(): void {
    this.staggerHaloGroup.position.set(0, this.profile.height + 0.32, 0);
    const starMat = new THREE.MeshBasicMaterial({ color: 0xffd15c });
    const count = 4;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.085, 0), starMat);
      star.position.set(Math.cos(a) * 0.32, 0, Math.sin(a) * 0.32);
      addInvertedHullOutline(star, 0.022, 'normal');
      this.staggerHaloGroup.add(star);
    }
  }

  private buildFifthFormAura(): void {
    // Subtle orbiting Fire & Water sparks with zero ground ring clutter
    this.fifthFormAuraGroup.position.set(0, 0.96, 0);
    const colors = [0xff5a36, 0x38bdf8, 0xffe48f, 0x7dd3fc];
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const mote = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.042, 0),
        new THREE.MeshBasicMaterial({
          color: colors[i],
          transparent: true,
          opacity: 0.56,
          depthWrite: false,
        })
      );
      mote.position.set(Math.cos(a) * 0.54, i % 2 === 0 ? 0.14 : -0.14, Math.sin(a) * 0.54);
      this.fifthFormAuraGroup.add(mote);
    }
  }

  private buildNpReadyAura(): void {
    // Whisper-light rising elemental motes instead of bright hexagonal ground circles
    const np = this.profile.noblePhantasm;
    this.npReadyAuraGroup.position.set(0, 0, 0);
    const colors = [np.primaryColor, np.coreColor, np.secondaryColor];
    const count = 6;
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: colors[i % colors.length],
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.036, 0), mat);
      this.npReadyAuraGroup.add(mesh);
      this.npAuraMotes.push({
        mesh,
        mat,
        phase: i / count,
        angle: (i / count) * Math.PI * 2,
        radius: 0.42 + (i % 2) * 0.14,
      });
    }
  }
}
