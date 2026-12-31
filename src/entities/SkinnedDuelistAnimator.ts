import * as THREE from 'three';
import {
  addInvertedHullOutline,
  addSkinnedInvertedHullOutline,
  convertMaterialToToon,
} from '../core/ToonMaterials';
import { DuelistId } from '../data/duelistTypes';
import { BladeAnchorPair } from '../vfx/BladeTrailVfx';
import { LoadedDuelistBundle } from './ModelLoader';
import type { DuelistVisualState, RigPoseContext } from './DuelistRig';

type CanonicalClipKey =
  | 'idle'
  | 'run'
  | 'runback'
  | 'strafe'
  | 'attack1'
  | 'attack2'
  | 'attack3'
  | 'skill'
  | 'dash'
  | 'parryhold'
  | 'parrysuccess'
  | 'np_cast'
  | 'stagger'
  | 'hit'
  | 'death';

interface ClipWindow {
  /** Normalized clip fraction where dead lead-in ends and windup begins */
  startFrac: number;
  /** Normalized clip fraction where the blade enters its active cutting arc */
  strikeStartFrac: number;
  /** Normalized clip fraction where the active cutting arc finishes */
  strikeEndFrac: number;
  /** Normalized clip fraction where follow-through settles (trims long Mixamo idle tails) */
  endFrac: number;
}

interface CalibratedClipWindow extends ClipWindow {
  expectedDurationSec: number;
}

const CALIBRATED_CLIP_WINDOWS: Record<DuelistId, Partial<Record<CanonicalClipKey, CalibratedClipWindow>>> = {
  musashi: {
    // Verified against musashi.glb blade-tip FK trajectories; auto-falls back if GLB duration changes
    attack1: { expectedDurationSec: 2.53, startFrac: 0.15, strikeStartFrac: 0.28, strikeEndFrac: 0.40, endFrac: 0.56 },
    attack2: { expectedDurationSec: 2.23, startFrac: 0.35, strikeStartFrac: 0.48, strikeEndFrac: 0.62, endFrac: 0.76 },
    attack3: { expectedDurationSec: 3.03, startFrac: 0.56, strikeStartFrac: 0.64, strikeEndFrac: 0.74, endFrac: 0.87 },
    skill: { expectedDurationSec: 1.53, startFrac: 0.22, strikeStartFrac: 0.34, strikeEndFrac: 0.54, endFrac: 0.74 },
    np_cast: { expectedDurationSec: 3.57, startFrac: 0.08, strikeStartFrac: 0.24, strikeEndFrac: 0.78, endFrac: 0.94 },
    parrysuccess: { expectedDurationSec: 2.03, startFrac: 0.05, strikeStartFrac: 0.10, strikeEndFrac: 0.25, endFrac: 0.40 },
    dash: { expectedDurationSec: 1.27, startFrac: 0.04, strikeStartFrac: 0.10, strikeEndFrac: 0.46, endFrac: 0.58 },
  },
  kojirou: {
    // Guarded by expectedDurationSec tolerance so updated kojirou.glb clips seamlessly trigger auto-analysis
    attack1: { expectedDurationSec: 1.83, startFrac: 0.24, strikeStartFrac: 0.41, strikeEndFrac: 0.54, endFrac: 0.72 },
    attack2: { expectedDurationSec: 1.80, startFrac: 0.22, strikeStartFrac: 0.36, strikeEndFrac: 0.50, endFrac: 0.68 },
    attack3: { expectedDurationSec: 2.33, startFrac: 0.10, strikeStartFrac: 0.22, strikeEndFrac: 0.36, endFrac: 0.56 },
    skill: { expectedDurationSec: 3.53, startFrac: 0.12, strikeStartFrac: 0.22, strikeEndFrac: 0.56, endFrac: 0.72 },
    np_cast: { expectedDurationSec: 3.57, startFrac: 0.10, strikeStartFrac: 0.24, strikeEndFrac: 0.78, endFrac: 0.94 },
    parrysuccess: { expectedDurationSec: 0.50, startFrac: 0.02, strikeStartFrac: 0.12, strikeEndFrac: 0.56, endFrac: 0.94 },
    dash: { expectedDurationSec: 0.97, startFrac: 0.06, strikeStartFrac: 0.16, strikeEndFrac: 0.78, endFrac: 0.94 },
  },
};

interface SleeveChain {
  foreArm: THREE.Object3D;
  hand: THREE.Object3D;
  sleeve1: THREE.Object3D;
  sleeve2: THREE.Object3D;
  len1: number;
  len2: number;
  torsoRadius: number;
  hipsRadius: number;
  prevAnchorPos: THREE.Vector3;
  smoothedVel: THREE.Vector3;
  dir1: THREE.Vector3;
  dir2: THREE.Vector3;
  vel2: THREE.Vector3;
  phaseOffset: number;
  initialized: boolean;
}

/**
 * Manages a loaded GLB SkinnedMesh duelist:
 * - Bold Graphic Ink Cartoon toon shader conversion + bone-skinned inverted-hull outlines
 * - Hand-bone weapon attachment (RightHand / LeftHand) with real blade base/tip trail anchors
 * - Window-trimmed, peak-strike synchronized AnimationMixer state machine with smooth crossFades
 * - 8-directional combat locomotion (Run / RunBack / Strafe) with speed-matched playback
 * - Real-time twist-free gravity + spring-damper secondary motion for hanging kimono sleeves
 */
export class SkinnedDuelistAnimator {
  public readonly root = new THREE.Group();
  public readonly bodyMaterials: THREE.MeshToonMaterial[] = [];
  public readonly bladeMaterials: THREE.MeshToonMaterial[] = [];
  public readonly rightBladeMaterials: THREE.MeshToonMaterial[] = [];
  public readonly leftBladeMaterials: THREE.MeshToonMaterial[] = [];
  public readonly bladeAnchors: BladeAnchorPair[] = [];

  private readonly duelistId: DuelistId;
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<CanonicalClipKey, THREE.AnimationAction>();
  private readonly clipWindows = new Map<CanonicalClipKey, ClipWindow>();
  private readonly ownedMaterials: THREE.Material[] = [];
  private readonly ownedOutlineMeshes: THREE.Object3D[] = [];
  private readonly sleeveChains: SleeveChain[] = [];
  private readonly hipsBone: THREE.Object3D | null;
  private readonly spine2Bone: THREE.Object3D | null;

  private currentAction: THREE.AnimationAction | null = null;
  private currentClipKey: CanonicalClipKey | null = null;
  private lastState: DuelistVisualState | null = null;
  private lastAttackToken = -1;
  private lastAttackIndex = -1;
  private windTime = 0;

  // Reusable scratch math objects for zero-GC per-frame sleeve physics
  private readonly tmpForePos = new THREE.Vector3();
  private readonly tmpHandPos = new THREE.Vector3();
  private readonly tmpAnchorPos = new THREE.Vector3();
  private readonly tmpHipsPos = new THREE.Vector3();
  private readonly tmpSpinePos = new THREE.Vector3();
  private readonly tmpSpineMid = new THREE.Vector3();
  private readonly tmpFDir = new THREE.Vector3();
  private readonly tmpRawVel = new THREE.Vector3();
  private readonly tmpWind = new THREE.Vector3();
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpZAxis = new THREE.Vector3();
  private readonly tmpMat4 = new THREE.Matrix4();
  private readonly tmpParentQ = new THREE.Quaternion();
  private readonly tmpQ1 = new THREE.Quaternion();
  private readonly tmpQ2 = new THREE.Quaternion();
  private readonly tmpDeltaQ = new THREE.Quaternion();

  constructor(bundle: LoadedDuelistBundle) {
    this.duelistId = bundle.duelistId;
    this.root.name = 'SkinnedDuelistModelRoot';

    const charRoot = bundle.scene;
    charRoot.scale.setScalar(bundle.config.scale);
    if (bundle.config.facingOffsetDeg !== 0) {
      charRoot.rotation.y = THREE.MathUtils.degToRad(bundle.config.facingOffsetDeg);
    }
    this.root.add(charRoot);

    // 1. Convert character meshes to Bold Graphic Toon + add bone-skinned ink outlines
    const charMeshes: THREE.Mesh[] = [];
    charRoot.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        charMeshes.push(obj);
      }
    });

    for (const mesh of charMeshes) {
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;

      if (Array.isArray(mesh.material)) {
        mesh.material = mesh.material.map((m) => {
          const toon = convertMaterialToToon(m);
          this.bodyMaterials.push(toon);
          this.ownedMaterials.push(toon);
          return toon;
        });
      } else if (mesh.material) {
        const toon = convertMaterialToToon(mesh.material);
        mesh.material = toon;
        this.bodyMaterials.push(toon);
        this.ownedMaterials.push(toon);
      }

      if (mesh instanceof THREE.SkinnedMesh && bundle.config.outlineThickness > 0) {
        const outline = addSkinnedInvertedHullOutline(mesh, bundle.config.outlineThickness);
        this.ownedOutlineMeshes.push(outline);
        if (outline.material instanceof THREE.Material) {
          this.ownedMaterials.push(outline.material);
        }
      }
    }

    // 2. Attach weapons to target hand bones with calibrated grip sockets + real blade trail anchors
    for (const weaponInst of bundle.weapons) {
      const targetBone = this.findBone(charRoot, weaponInst.config.boneNames);
      if (!targetBone) {
        console.warn(
          `[SkinnedDuelistAnimator] Could not find weapon bone (${weaponInst.config.boneNames.join(', ')})`
        );
        continue;
      }

      const socket = new THREE.Group();
      socket.name = `WeaponSocket_${targetBone.name}`;
      socket.position.set(
        weaponInst.config.position[0],
        weaponInst.config.position[1],
        weaponInst.config.position[2]
      );
      socket.rotation.set(
        THREE.MathUtils.degToRad(weaponInst.config.rotationDeg[0]),
        THREE.MathUtils.degToRad(weaponInst.config.rotationDeg[1]),
        THREE.MathUtils.degToRad(weaponInst.config.rotationDeg[2]),
        'XYZ'
      );
      socket.scale.setScalar(weaponInst.config.scale);

      // Measure real local blade length BEFORE outlines are added so trail anchors match the exact 3D sword
      weaponInst.root.updateMatrixWorld(true);
      const localWeaponBox = new THREE.Box3().setFromObject(weaponInst.root);
      const bladeTipY = Number.isFinite(localWeaponBox.max.y) && localWeaponBox.max.y > 0.25
        ? localWeaponBox.max.y * 0.985
        : 0.92;
      const bladeBaseY = Math.max(0.04, bladeTipY * 0.12);

      const handBladeList =
        weaponInst.config.hand === 'left' ? this.leftBladeMaterials : this.rightBladeMaterials;

      const weaponMeshes: THREE.Mesh[] = [];
      weaponInst.root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          weaponMeshes.push(obj);
        }
      });

      for (const wMesh of weaponMeshes) {
        wMesh.castShadow = true;
        wMesh.receiveShadow = false;
        wMesh.frustumCulled = false;

        if (Array.isArray(wMesh.material)) {
          wMesh.material = wMesh.material.map((m) => {
            const toon = convertMaterialToToon(m, {
              emissive: weaponInst.config.edgeTint,
              emissiveIntensity: 0.14,
            });
            this.bladeMaterials.push(toon);
            handBladeList.push(toon);
            this.ownedMaterials.push(toon);
            return toon;
          });
        } else if (wMesh.material) {
          const toon = convertMaterialToToon(wMesh.material, {
            emissive: weaponInst.config.edgeTint,
            emissiveIntensity: 0.14,
          });
          wMesh.material = toon;
          this.bladeMaterials.push(toon);
          handBladeList.push(toon);
          this.ownedMaterials.push(toon);
        }

        if (weaponInst.config.outlineThickness > 0) {
          const outline = addInvertedHullOutline(wMesh, weaponInst.config.outlineThickness, 'normal');
          this.ownedOutlineMeshes.push(outline);
          if (outline.material instanceof THREE.Material) {
            this.ownedMaterials.push(outline.material);
          }
        }
      }

      const bladeBase = new THREE.Object3D();
      bladeBase.name = `BladeBase_${weaponInst.config.hand}_${weaponInst.config.element}`;
      bladeBase.position.set(0, bladeBaseY, 0);

      const bladeTip = new THREE.Object3D();
      bladeTip.name = `BladeTip_${weaponInst.config.hand}_${weaponInst.config.element}`;
      bladeTip.position.set(0, bladeTipY, 0);

      socket.add(weaponInst.root, bladeBase, bladeTip);
      targetBone.add(socket);

      this.bladeAnchors.push({
        id: `${this.duelistId}_${weaponInst.config.hand}_${weaponInst.config.element}`,
        hand: weaponInst.config.hand,
        element: weaponInst.config.element,
        base: bladeBase,
        tip: bladeTip,
      });
    }

    // 3. Discover optional kimono sleeve bone chains for real-time gravity & cloth sway
    this.hipsBone = this.findBone(charRoot, ['mixamorig:Hips', 'mixamorigHips', 'Hips']);
    this.spine2Bone = this.findBone(charRoot, ['mixamorig:Spine2', 'mixamorigSpine2', 'Spine2']);
    this.root.updateMatrixWorld(true);
    this.registerSleeveChains(charRoot);

    // 4. Build AnimationMixer, index all clips canonically, and resolve per-clip strike windows
    this.mixer = new THREE.AnimationMixer(charRoot);
    for (const clip of bundle.animations) {
      const key = this.normalizeClipName(clip.name);
      if (!key) continue;
      const action = this.mixer.clipAction(clip);
      this.actions.set(key, action);
      if (this.isWindowedCombatClip(key)) {
        this.clipWindows.set(key, this.resolveClipWindow(key, clip));
      }
    }

    // Start smoothly in Idle
    this.transitionTo('idle', {
      loop: THREE.LoopRepeat,
      fadeSec: 0.01,
      timeScale: 1.0,
      restart: true,
    });
  }

  public reset(): void {
    this.mixer.stopAllAction();
    this.currentAction = null;
    this.currentClipKey = null;
    this.lastState = null;
    this.lastAttackToken = -1;
    this.lastAttackIndex = -1;

    for (const chain of this.sleeveChains) {
      chain.initialized = false;
      chain.smoothedVel.set(0, 0, 0);
      chain.vel2.set(0, 0, 0);
      chain.dir1.set(0, -1, 0);
      chain.dir2.set(0, -1, 0);
    }

    this.transitionTo('idle', {
      loop: THREE.LoopRepeat,
      fadeSec: 0.01,
      timeScale: 1.0,
      restart: true,
    });
    this.mixer.update(0.016);
    this.updateSleevePhysics(0.016);
    this.root.updateMatrixWorld(true);
  }

  public update(dt: number, ctx: RigPoseContext): void {
    const stateChanged = ctx.state !== this.lastState;
    const attackToken = ctx.attackToken ?? 0;
    const tokenChanged = attackToken !== this.lastAttackToken;
    const p = THREE.MathUtils.clamp(ctx.phaseProgress, 0, 1);

    switch (ctx.state) {
      case 'IDLE': {
        this.transitionTo('idle', {
          loop: THREE.LoopRepeat,
          fadeSec: 0.16,
          timeScale: 1.0,
        });
        break;
      }

      case 'MOVE': {
        const lx = ctx.localMoveX ?? 0;
        const lz = ctx.localMoveZ ?? 1;
        const speedMul = THREE.MathUtils.clamp(ctx.moveSpeedRatio || 1, 0.45, 1.25);

        if (Math.abs(lx) > Math.abs(lz) * 1.15 && this.actions.has('strafe')) {
          // Strafe clip moves along +X (character's left); reverse playback cleanly when strafing right.
          // Moderate sideways playback cadence matching slower lateral footwork speed.
          const sign = lx >= 0 ? 1 : -1;
          const strafeScale = THREE.MathUtils.clamp(speedMul * 1.0, 0.58, 0.92);
          this.transitionTo('strafe', {
            loop: THREE.LoopRepeat,
            fadeSec: 0.12,
            timeScale: sign * strafeScale,
          });
        } else if (lz < -0.3 && this.actions.has('runback')) {
          // Slower, deliberate backward stepping cadence matching reduced backpedal speed
          const backScale = THREE.MathUtils.clamp(speedMul * 1.14, 0.54, 0.84);
          this.transitionTo('runback', {
            loop: THREE.LoopRepeat,
            fadeSec: 0.12,
            timeScale: backScale,
          });
        } else {
          // Standard full-speed forward combat sprint
          const runScale = THREE.MathUtils.clamp(speedMul * 1.12, 0.82, 1.25);
          this.transitionTo('run', {
            loop: THREE.LoopRepeat,
            fadeSec: 0.12,
            timeScale: runScale,
          });
        }
        break;
      }

      case 'DASH': {
        this.driveSingleWindowAction('dash', 'run', dt, p, stateChanged, 0.05);
        break;
      }

      case 'ATTACK_WINDUP':
      case 'ATTACK_ACTIVE':
      case 'ATTACK_RECOVERY': {
        const clipKey: CanonicalClipKey =
          ctx.attackIndex === 0 ? 'attack1' : ctx.attackIndex === 1 ? 'attack2' : 'attack3';
        const isNewSwing = tokenChanged || ctx.attackIndex !== this.lastAttackIndex;
        const phase =
          ctx.state === 'ATTACK_WINDUP'
            ? 'windup'
            : ctx.state === 'ATTACK_ACTIVE'
              ? 'active'
              : 'recovery';
        this.driveCombatPhaseAction(clipKey, 'attack1', dt, phase, p, isNewSwing, 0.065);
        break;
      }

      case 'SKILL_WINDUP':
      case 'SKILL_ACTIVE':
      case 'SKILL_RECOVERY': {
        const phase =
          ctx.state === 'SKILL_WINDUP'
            ? 'windup'
            : ctx.state === 'SKILL_ACTIVE'
              ? 'active'
              : 'recovery';
        this.driveCombatPhaseAction('skill', 'attack1', dt, phase, p, tokenChanged, 0.07);
        break;
      }

      case 'NP_WINDUP':
      case 'NP_ACTIVE':
      case 'NP_RECOVERY': {
        const prefKey: CanonicalClipKey = this.actions.has('np_cast') ? 'np_cast' : 'skill';
        const phase =
          ctx.state === 'NP_WINDUP'
            ? 'windup'
            : ctx.state === 'NP_ACTIVE'
              ? 'active'
              : 'recovery';
        this.driveCombatPhaseAction(prefKey, 'attack1', dt, phase, p, tokenChanged, 0.08);
        break;
      }

      case 'PARRY_ACTIVE': {
        this.transitionTo('parryhold', {
          loop: THREE.LoopRepeat,
          fadeSec: 0.05,
          timeScale: 0.85,
          restart: stateChanged,
        });
        break;
      }

      case 'PARRY_SUCCESS': {
        this.driveSingleWindowAction('parrysuccess', 'parryhold', dt, p, stateChanged, 0.04);
        break;
      }

      case 'PARRY_RECOVERY': {
        this.transitionTo('hit', {
          loop: THREE.LoopOnce,
          clampWhenFinished: true,
          fadeSec: 0.07,
          timeScale: 1.45,
          restart: stateChanged,
        });
        break;
      }

      case 'PARRY_RECOIL': {
        this.transitionTo('hit', {
          loop: THREE.LoopOnce,
          clampWhenFinished: true,
          fadeSec: 0.05,
          timeScale: 1.35,
          restart: stateChanged,
        });
        break;
      }

      case 'STAGGERED': {
        const hasStagger = this.actions.has('stagger');
        const key: CanonicalClipKey = hasStagger ? 'stagger' : 'hit';
        const staggerAction = this.actions.get(key);
        const clipDur = staggerAction ? staggerAction.getClip().duration : 1.0;
        const timeScale = hasStagger && clipDur > 2.0 ? 1.08 : 0.68;
        this.transitionTo(key, {
          loop: THREE.LoopRepeat,
          fadeSec: 0.1,
          timeScale,
          restart: stateChanged,
        });
        break;
      }

      case 'DEFEATED': {
        this.transitionTo('death', {
          loop: THREE.LoopOnce,
          clampWhenFinished: true,
          fadeSec: 0.12,
          timeScale: 1.35,
          restart: stateChanged,
        });
        break;
      }
    }

    this.lastState = ctx.state;
    this.lastAttackToken = attackToken;
    this.lastAttackIndex = ctx.attackIndex;

    this.mixer.update(dt);
    this.updateSleevePhysics(dt);
    // Keep all bone/weapon/blade-anchor world matrices fresh for frame-accurate 3D sword trails
    this.root.updateMatrixWorld(true);
  }

  public dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.root);

    // Dispose ONLY materials created specifically for this instance; never dispose shared cached GLB geometries/textures
    for (const mat of this.ownedMaterials) {
      mat.dispose();
    }
    this.ownedMaterials.length = 0;

    for (const outline of this.ownedOutlineMeshes) {
      outline.removeFromParent();
    }
    this.ownedOutlineMeshes.length = 0;
  }

  private registerSleeveChains(charRoot: THREE.Object3D): void {
    const sides = [
      { side: 'Left', phaseOffset: 0.0 },
      { side: 'Right', phaseOffset: 1.45 },
    ] as const;

    for (const { side, phaseOffset } of sides) {
      const sleeve1 = this.findBone(charRoot, [`${side}Sleeve1`, `mixamorig:${side}Sleeve1`]);
      const sleeve2 = this.findBone(charRoot, [`${side}Sleeve2`, `mixamorig:${side}Sleeve2`]);
      const foreArm = this.findBone(charRoot, [
        `mixamorig:${side}ForeArm`,
        `mixamorig${side}ForeArm`,
        `${side}ForeArm`,
      ]);
      const hand = this.findBone(charRoot, [
        `mixamorig:${side}Hand`,
        `mixamorig${side}Hand`,
        `${side}Hand`,
      ]);

      if (!sleeve1 || !sleeve2 || !foreArm || !hand) continue;

      sleeve1.getWorldPosition(this.tmpAnchorPos);
      sleeve2.getWorldPosition(this.tmpVecA);
      const len1 = Math.max(0.12, this.tmpAnchorPos.distanceTo(this.tmpVecA));
      // Musashi's long furisode sleeve has len1 ~0.285m (slimmer torso); Kojirou has len1 ~0.185m
      const isLongFurisode = len1 > 0.23;

      this.sleeveChains.push({
        foreArm,
        hand,
        sleeve1,
        sleeve2,
        len1,
        len2: len1,
        torsoRadius: isLongFurisode ? 0.14 : 0.17,
        hipsRadius: isLongFurisode ? 0.17 : 0.20,
        prevAnchorPos: this.tmpAnchorPos.clone(),
        smoothedVel: new THREE.Vector3(),
        dir1: new THREE.Vector3(0, -1, 0),
        dir2: new THREE.Vector3(0, -1, 0),
        vel2: new THREE.Vector3(),
        phaseOffset,
        initialized: false,
      });
    }
  }

  /**
   * Real-time twist-free gravity drape + damped pendulum cloth sway for kimono sleeves.
   * Keeps Sleeve1 wrapped cleanly around the forearm centerline while hanging downward,
   * and lets Sleeve2 trail organically with world movement velocity, sword swings, and arena breeze.
   */
  private updateSleevePhysics(dt: number): void {
    if (this.sleeveChains.length === 0) return;
    const stepDt = Math.min(0.05, Math.max(0, dt));
    this.windTime += stepDt;

    this.root.updateMatrixWorld(true);

    let hasTorso = false;
    if (this.hipsBone && this.spine2Bone) {
      this.hipsBone.getWorldPosition(this.tmpHipsPos);
      this.spine2Bone.getWorldPosition(this.tmpSpinePos);
      this.tmpSpineMid.lerpVectors(this.tmpHipsPos, this.tmpSpinePos, 0.55);
      hasTorso = true;
    }

    const velLerp = stepDt > 0 ? 1 - Math.exp(-12 * stepDt) : 0;
    const dir1Lerp = stepDt > 0 ? 1 - Math.exp(-17 * stepDt) : 1;

    for (let i = 0; i < this.sleeveChains.length; i++) {
      const chain = this.sleeveChains[i];
      chain.foreArm.getWorldPosition(this.tmpForePos);
      chain.hand.getWorldPosition(this.tmpHandPos);
      chain.sleeve1.getWorldPosition(this.tmpAnchorPos);

      // Forearm axis (+X of Sleeve1 rest frame in both Blender & Three.js)
      this.tmpFDir.subVectors(this.tmpHandPos, this.tmpForePos);
      const fLen = this.tmpFDir.length();
      if (fLen < 0.001) continue;
      this.tmpFDir.divideScalar(fLen);

      // World velocity of sleeve anchor (captures locomotion, dashes, turns & arm swings)
      if (
        !chain.initialized ||
        this.tmpAnchorPos.distanceToSquared(chain.prevAnchorPos) > 2.25
      ) {
        chain.prevAnchorPos.copy(this.tmpAnchorPos);
        chain.smoothedVel.set(0, 0, 0);
        chain.vel2.set(0, 0, 0);
        chain.initialized = true;
      } else if (stepDt > 0.0005) {
        this.tmpRawVel.subVectors(this.tmpAnchorPos, chain.prevAnchorPos).divideScalar(stepDt);
        const rawSpeed = this.tmpRawVel.length();
        if (rawSpeed > 6.5) {
          this.tmpRawVel.multiplyScalar(6.5 / rawSpeed);
        }
        chain.smoothedVel.lerp(this.tmpRawVel, velLerp);
        chain.prevAnchorPos.copy(this.tmpAnchorPos);
      }

      // Subtle moonlit courtyard wind matching SakuraPetals drift (-X, +Z) so sleeves feel alive even in Idle
      const gust = 0.095 + Math.sin(this.windTime * 1.45 + chain.phaseOffset) * 0.045;
      const flutter = Math.cos(this.windTime * 2.8 + chain.phaseOffset * 1.7) * 0.03;
      this.tmpWind.set(-0.88 * gust + flutter, 0, 0.46 * gust - flutter * 0.5);

      // --- 1. Sleeve1: gravity + gentle drag projected perpendicular to forearm axis (zero candy-wrap!) ---
      this.tmpVecA
        .set(0, -1, 0)
        .addScaledVector(chain.smoothedVel, -0.075)
        .addScaledVector(this.tmpWind, 0.6);
      if (this.tmpVecA.lengthSq() < 0.04) {
        this.tmpVecA.set(0, -1, 0);
      } else {
        this.tmpVecA.normalize();
      }

      // Project perpendicular to forearm axis
      const dotF = this.tmpVecA.dot(this.tmpFDir);
      this.tmpVecA.addScaledVector(this.tmpFDir, -dotF);
      const projLen = this.tmpVecA.length();

      if (projLen < 0.22) {
        // Forearm near vertical: smoothly blend toward previous dir1 projected perpendicular to fDir
        this.tmpVecB.copy(chain.dir1);
        this.tmpVecB.addScaledVector(this.tmpFDir, -this.tmpVecB.dot(this.tmpFDir));
        if (this.tmpVecB.lengthSq() < 0.0001) {
          this.tmpVecB.set(0, 0, 1).addScaledVector(this.tmpFDir, -this.tmpFDir.z);
        }
        this.tmpVecB.normalize();
        if (projLen > 0.001) {
          const blend = THREE.MathUtils.smoothstep(projLen, 0.04, 0.22);
          this.tmpVecA.divideScalar(projLen).lerp(this.tmpVecB, 1 - blend).normalize();
        } else {
          this.tmpVecA.copy(this.tmpVecB);
        }
      } else {
        this.tmpVecA.divideScalar(projLen);
      }

      // Soft torso anti-clip push-out in XZ
      if (hasTorso) {
        const midX = this.tmpAnchorPos.x + this.tmpVecA.x * chain.len1 * 0.78;
        const midZ = this.tmpAnchorPos.z + this.tmpVecA.z * chain.len1 * 0.78;
        const dx = midX - this.tmpSpineMid.x;
        const dz = midZ - this.tmpSpineMid.z;
        const dist = Math.hypot(dx, dz);
        if (dist < chain.torsoRadius && dist > 0.001) {
          const push = ((chain.torsoRadius - dist) / dist) * 1.35;
          this.tmpVecA.x += dx * push;
          this.tmpVecA.z += dz * push;
          this.tmpVecA.addScaledVector(this.tmpFDir, -this.tmpVecA.dot(this.tmpFDir));
          if (this.tmpVecA.lengthSq() > 0.0001) {
            this.tmpVecA.normalize();
          }
        }
      }

      // Exponentially smooth dir1 and enforce strict orthogonality to fDir
      chain.dir1.lerp(this.tmpVecA, dir1Lerp);
      chain.dir1.addScaledVector(this.tmpFDir, -chain.dir1.dot(this.tmpFDir));
      if (chain.dir1.lengthSq() > 0.0001) {
        chain.dir1.normalize();
      } else {
        chain.dir1.copy(this.tmpVecA);
      }

      // Build exact orthonormal world frame for Sleeve1: X = fDir, Y = dir1 (down), Z = fDir x dir1
      this.tmpZAxis.crossVectors(this.tmpFDir, chain.dir1).normalize();
      this.tmpMat4.makeBasis(this.tmpFDir, chain.dir1, this.tmpZAxis);
      this.tmpQ1.setFromRotationMatrix(this.tmpMat4);

      if (chain.sleeve1.parent) {
        chain.sleeve1.parent.getWorldQuaternion(this.tmpParentQ);
        chain.sleeve1.quaternion.copy(this.tmpParentQ).invert().multiply(this.tmpQ1).normalize();
        chain.sleeve1.updateMatrixWorld(false);
      }

      // --- 2. Sleeve2: spring-damper pendulum hanging straight down with movement trail & breeze ---
      this.tmpVecB
        .set(0, -1, 0)
        .addScaledVector(chain.smoothedVel, -0.16)
        .addScaledVector(this.tmpWind, 1.15);
      if (this.tmpVecB.lengthSq() < 0.04) {
        this.tmpVecB.set(0, -1, 0);
      } else {
        this.tmpVecB.normalize();
      }

      // Soft hips anti-clip push-out for lower hem
      if (hasTorso) {
        const tipX =
          this.tmpAnchorPos.x + chain.dir1.x * chain.len1 + this.tmpVecB.x * chain.len2;
        const tipZ =
          this.tmpAnchorPos.z + chain.dir1.z * chain.len1 + this.tmpVecB.z * chain.len2;
        const dx = tipX - this.tmpHipsPos.x;
        const dz = tipZ - this.tmpHipsPos.z;
        const dist = Math.hypot(dx, dz);
        if (dist < chain.hipsRadius && dist > 0.001) {
          const push = ((chain.hipsRadius - dist) / dist) * 1.5;
          this.tmpVecB.x += dx * push;
          this.tmpVecB.z += dz * push;
          this.tmpVecB.normalize();
        }
      }

      this.clampDirectionAngle(chain.dir1, this.tmpVecB, 1.02); // <= ~58 deg bend from Sleeve1

      if (stepDt > 0.0005) {
        // Critically-damped spring for smooth weighted silk motion
        const stiffness = 68;
        const damping = 12.5;
        chain.vel2.x += ((this.tmpVecB.x - chain.dir2.x) * stiffness - chain.vel2.x * damping) * stepDt;
        chain.vel2.y += ((this.tmpVecB.y - chain.dir2.y) * stiffness - chain.vel2.y * damping) * stepDt;
        chain.vel2.z += ((this.tmpVecB.z - chain.dir2.z) * stiffness - chain.vel2.z * damping) * stepDt;
        chain.dir2.addScaledVector(chain.vel2, stepDt);
        if (chain.dir2.lengthSq() > 0.0001) {
          chain.dir2.normalize();
        } else {
          chain.dir2.copy(this.tmpVecB);
        }
        this.clampDirectionAngle(chain.dir1, chain.dir2, 1.08);
      } else {
        chain.dir2.copy(this.tmpVecB);
      }

      // Parallel-transport Sleeve2 orientation from dir1 -> dir2 (zero twist!)
      this.tmpDeltaQ.setFromUnitVectors(chain.dir1, chain.dir2);
      this.tmpQ2.copy(this.tmpDeltaQ).multiply(this.tmpQ1).normalize();
      chain.sleeve2.quaternion.copy(this.tmpQ1).invert().multiply(this.tmpQ2).normalize();
      chain.sleeve2.updateMatrixWorld(false);
    }
  }

  private clampDirectionAngle(baseDir: THREE.Vector3, dir: THREE.Vector3, maxRad: number): void {
    const dot = THREE.MathUtils.clamp(baseDir.dot(dir), -1, 1);
    const angle = Math.acos(dot);
    if (angle <= maxRad || angle < 0.0001) return;
    this.tmpDeltaQ.setFromUnitVectors(baseDir, dir);
    // Slerp identity -> deltaQ by (maxRad / angle)
    const t = maxRad / angle;
    this.tmpParentQ.identity().slerp(this.tmpDeltaQ, t);
    dir.copy(baseDir).applyQuaternion(this.tmpParentQ).normalize();
  }

  private transitionTo(
    key: CanonicalClipKey,
    opts: {
      loop: THREE.AnimationActionLoopStyles;
      fadeSec: number;
      timeScale: number;
      clampWhenFinished?: boolean;
      restart?: boolean;
      startAtSec?: number;
    }
  ): void {
    const next = this.resolveAction(key, 'idle');
    if (!next) return;

    const sameClip = this.currentAction === next && this.currentClipKey === key;
    if (sameClip && !opts.restart) {
      next.timeScale = opts.timeScale;
      return;
    }

    next.enabled = true;
    next.setLoop(opts.loop, opts.loop === THREE.LoopOnce ? 1 : Infinity);
    next.clampWhenFinished = opts.clampWhenFinished ?? false;
    next.timeScale = opts.timeScale;

    if (opts.restart || !sameClip) {
      next.reset();
      if (opts.startAtSec !== undefined) {
        next.time = opts.startAtSec;
      } else if (opts.timeScale < 0) {
        next.time = next.getClip().duration;
      }
    }

    next.play();

    if (this.currentAction && this.currentAction !== next) {
      this.currentAction.crossFadeTo(next, opts.fadeSec, false);
    } else if (opts.fadeSec > 0.015 && !sameClip) {
      next.fadeIn(opts.fadeSec);
    }

    this.currentAction = next;
    this.currentClipKey = key;
  }

  private driveCombatPhaseAction(
    primaryKey: CanonicalClipKey,
    fallbackKey: CanonicalClipKey,
    dt: number,
    phase: 'windup' | 'active' | 'recovery',
    phaseProgress: number,
    isNewCast: boolean,
    fadeSec: number
  ): void {
    const resolvedKey = this.actions.has(primaryKey) ? primaryKey : fallbackKey;
    const action = this.resolveAction(primaryKey, fallbackKey);
    if (!action) return;

    const clipDur = Math.max(0.05, action.getClip().duration);
    const w = this.clipWindows.get(resolvedKey) ?? {
      startFrac: 0.08,
      strikeStartFrac: 0.32,
      strikeEndFrac: 0.56,
      endFrac: 0.84,
    };

    // Ease windup (poised coil -> snap acceleration), linear crisp active sweep, ease-out recovery (zanshin)
    let targetFrac: number;
    if (phase === 'windup') {
      const eased = phaseProgress * phaseProgress * 0.65 + phaseProgress * 0.35;
      targetFrac = THREE.MathUtils.lerp(w.startFrac, w.strikeStartFrac, eased);
    } else if (phase === 'active') {
      targetFrac = THREE.MathUtils.lerp(w.strikeStartFrac, w.strikeEndFrac, phaseProgress);
    } else {
      const eased = 1 - Math.pow(1 - phaseProgress, 2.2);
      targetFrac = THREE.MathUtils.lerp(w.strikeEndFrac, w.endFrac, eased);
    }

    const startTime = w.startFrac * clipDur;
    const targetTime = THREE.MathUtils.clamp(targetFrac * clipDur, startTime, w.endFrac * clipDur);
    const safeDt = Math.max(0.014, dt);

    if (isNewCast || this.currentAction !== action) {
      const initialRate = THREE.MathUtils.clamp(
        ((w.strikeStartFrac - w.startFrac) * clipDur) / 0.24,
        0.5,
        4.2
      );
      this.transitionTo(resolvedKey, {
        loop: THREE.LoopOnce,
        clampWhenFinished: true,
        fadeSec,
        timeScale: initialRate,
        startAtSec: startTime,
        restart: true,
      });
    } else {
      const delta = targetTime - action.time;
      // Smoothly chase targetTime without ever reversing or stuttering
      if (delta <= 0.002) {
        action.timeScale = phase === 'recovery' ? 0.05 : 0.14;
      } else {
        action.timeScale = THREE.MathUtils.clamp(delta / safeDt, 0.14, 6.2);
      }
    }
  }

  private driveSingleWindowAction(
    primaryKey: CanonicalClipKey,
    fallbackKey: CanonicalClipKey,
    dt: number,
    phaseProgress: number,
    isNewState: boolean,
    fadeSec: number
  ): void {
    const resolvedKey = this.actions.has(primaryKey) ? primaryKey : fallbackKey;
    const action = this.resolveAction(primaryKey, fallbackKey);
    if (!action) return;

    const clipDur = Math.max(0.05, action.getClip().duration);
    const w = this.clipWindows.get(resolvedKey) ?? {
      startFrac: 0.04,
      strikeStartFrac: 0.2,
      strikeEndFrac: 0.72,
      endFrac: 0.92,
    };

    const eased = 1 - Math.pow(1 - phaseProgress, 1.4);
    const startTime = w.startFrac * clipDur;
    const targetTime = THREE.MathUtils.lerp(startTime, w.endFrac * clipDur, eased);
    const safeDt = Math.max(0.014, dt);

    if (isNewState || this.currentAction !== action) {
      const initialRate = THREE.MathUtils.clamp(
        ((w.endFrac - w.startFrac) * clipDur) / 0.22,
        0.8,
        5.2
      );
      this.transitionTo(resolvedKey, {
        loop: THREE.LoopOnce,
        clampWhenFinished: true,
        fadeSec,
        timeScale: initialRate,
        startAtSec: startTime,
        restart: true,
      });
    } else {
      const delta = targetTime - action.time;
      action.timeScale = delta <= 0.002 ? 0.06 : THREE.MathUtils.clamp(delta / safeDt, 0.18, 6.0);
    }
  }

  private isWindowedCombatClip(key: CanonicalClipKey): boolean {
    return (
      key === 'attack1' ||
      key === 'attack2' ||
      key === 'attack3' ||
      key === 'skill' ||
      key === 'np_cast' ||
      key === 'parrysuccess' ||
      key === 'dash'
    );
  }

  private resolveClipWindow(key: CanonicalClipKey, clip: THREE.AnimationClip): ClipWindow {
    const calibrated = CALIBRATED_CLIP_WINDOWS[this.duelistId]?.[key];
    if (calibrated && Math.abs(clip.duration - calibrated.expectedDurationSec) <= 0.12) {
      return {
        startFrac: calibrated.startFrac,
        strikeStartFrac: calibrated.strikeStartFrac,
        strikeEndFrac: calibrated.strikeEndFrac,
        endFrac: calibrated.endFrac,
      };
    }
    return this.analyzeClipWindow(key, clip);
  }

  /**
   * Automatically inspects arm/hand QuaternionKeyframeTracks to find the peak swing velocity window
   * and trim dead Mixamo lead-in/tail-out — keeps phase sync accurate even when GLB clips are updated.
   */
  private analyzeClipWindow(key: CanonicalClipKey, clip: THREE.AnimationClip): ClipWindow {
    const dur = Math.max(0.05, clip.duration);
    if (key === 'dash') {
      return { startFrac: 0.05, strikeStartFrac: 0.14, strikeEndFrac: 0.68, endFrac: 0.85 };
    }
    if (key === 'np_cast') {
      return { startFrac: 0.08, strikeStartFrac: 0.24, strikeEndFrac: 0.78, endFrac: 0.94 };
    }

    const buckets = 24;
    const energy = new Float32Array(buckets);

    for (const track of clip.tracks) {
      if (!(track instanceof THREE.QuaternionKeyframeTrack)) continue;
      if (!/(Right|Left)(Arm|ForeArm|Hand)\.quaternion$/i.test(track.name)) continue;

      const times = track.times;
      const vals = track.values;
      for (let i = 1; i < times.length; i++) {
        const dt = times[i] - times[i - 1];
        if (dt <= 1e-4) continue;
        const a = (i - 1) * 4;
        const b = i * 4;
        const dot = Math.min(
          1,
          Math.abs(
            vals[a] * vals[b] +
              vals[a + 1] * vals[b + 1] +
              vals[a + 2] * vals[b + 2] +
              vals[a + 3] * vals[b + 3]
          )
        );
        const angVel = (2 * Math.acos(dot)) / dt;
        const midFrac = ((times[i] + times[i - 1]) * 0.5) / dur;
        const bucket = Math.min(buckets - 1, Math.max(0, Math.floor(midFrac * buckets)));
        energy[bucket] = Math.max(energy[bucket], angVel);
      }
    }

    // Prefer primary strike peak inside [15%..72%] of clip so idle/recovery motion isn't picked
    let bestBucket = Math.floor(buckets * 0.38);
    let bestScore = -1;
    for (let b = 2; b < buckets - 3; b++) {
      const f = (b + 0.5) / buckets;
      const centerWeight = f >= 0.14 && f <= 0.72 ? 1.0 : 0.45;
      const smoothed =
        (energy[Math.max(0, b - 1)] * 0.25 + energy[b] * 0.5 + energy[Math.min(buckets - 1, b + 1)] * 0.25) *
        centerWeight;
      if (smoothed > bestScore) {
        bestScore = smoothed;
        bestBucket = b;
      }
    }

    const peakFrac = (bestBucket + 0.5) / buckets;
    const isSkill = key === 'skill';
    const halfStrike = isSkill ? 0.16 : 0.075;
    const strikeStartFrac = THREE.MathUtils.clamp(peakFrac - halfStrike, 0.12, 0.68);
    const strikeEndFrac = THREE.MathUtils.clamp(peakFrac + halfStrike, strikeStartFrac + 0.1, 0.84);
    const startFrac = THREE.MathUtils.clamp(strikeStartFrac - (isSkill ? 0.12 : 0.14), 0.02, strikeStartFrac - 0.06);
    const endFrac = THREE.MathUtils.clamp(strikeEndFrac + (isSkill ? 0.16 : 0.18), strikeEndFrac + 0.08, 0.94);

    return { startFrac, strikeStartFrac, strikeEndFrac, endFrac };
  }

  private resolveAction(
    primary: CanonicalClipKey,
    fallback: CanonicalClipKey
  ): THREE.AnimationAction | null {
    return this.actions.get(primary) ?? this.actions.get(fallback) ?? this.actions.get('idle') ?? null;
  }

  private normalizeClipName(raw: string): CanonicalClipKey | null {
    const lower = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
    const directMap: Record<string, CanonicalClipKey> = {
      idle: 'idle',
      run: 'run',
      runback: 'runback',
      run_back: 'runback',
      strafe: 'strafe',
      attack1: 'attack1',
      atk_1: 'attack1',
      atk1: 'attack1',
      attack2: 'attack2',
      atk_2: 'attack2',
      atk2: 'attack2',
      attack3: 'attack3',
      atk_3: 'attack3',
      atk3: 'attack3',
      skill: 'skill',
      dash: 'dash',
      dodge: 'dash',
      parryhold: 'parryhold',
      parry_hold: 'parryhold',
      parrysuccess: 'parrysuccess',
      parry_success: 'parrysuccess',
      np_cast: 'np_cast',
      npcast: 'np_cast',
      mp_cast: 'np_cast',
      mpcast: 'np_cast',
      stagger: 'stagger',
      stunned: 'stagger',
      stun: 'stagger',
      hit: 'hit',
      death: 'death',
      dying: 'death',
    };
    return directMap[lower] ?? null;
  }

  private findBone(root: THREE.Object3D, candidateNames: readonly string[]): THREE.Object3D | null {
    for (const target of candidateNames) {
      const exact = root.getObjectByName(target);
      if (exact) return exact;
    }

    // Fallback: case-insensitive suffix match (handles Mixamo prefix variations)
    const lowerCandidates = candidateNames.map((n) => n.toLowerCase());
    let match: THREE.Object3D | null = null;
    root.traverse((obj) => {
      if (match) return;
      const lname = obj.name.toLowerCase();
      for (const cand of lowerCandidates) {
        if (lname === cand || lname.endsWith(cand)) {
          match = obj;
          return;
        }
      }
    });
    return match;
  }
}
