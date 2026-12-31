import * as THREE from 'three';
import { ARENA_CONFIG } from '../data/arena';

export class CameraController {
  public readonly camera: THREE.PerspectiveCamera;

  private readonly unitOffsetDir = new THREE.Vector3();
  private readonly currentLookTarget = new THREE.Vector3(0, ARENA_CONFIG.camera.lookTargetY, 0);
  private readonly desiredLookTarget = new THREE.Vector3(0, ARENA_CONFIG.camera.lookTargetY, 0);
  private readonly desiredPosition = new THREE.Vector3();
  private readonly lookAheadVec = new THREE.Vector3();
  private readonly rivalBiasVec = new THREE.Vector3();
  private readonly shakeOffset = new THREE.Vector3();

  private currentDistance: number = ARENA_CONFIG.camera.distance;
  private shakeIntensity = 0;
  private shakeTimer = 0;
  private shakeDuration = 0;

  // Dramatic NP / finisher zoom state
  private zoomFactor = 1;
  private zoomTarget = 1;
  private zoomTimer = 0;
  private hasZoomFocus = false;
  private readonly zoomFocusPoint = new THREE.Vector3();

  constructor(aspect: number) {
    const cfg = ARENA_CONFIG.camera;
    this.camera = new THREE.PerspectiveCamera(cfg.fov, aspect, cfg.near, cfg.far);

    // Hybrid 3rd-person / elevated-arena direction vector (~22 deg pitch)
    const pitchRad = THREE.MathUtils.degToRad(cfg.pitchDeg);
    this.unitOffsetDir.set(0, Math.sin(pitchRad), Math.cos(pitchRad)).normalize();
    this.currentDistance = cfg.distance;

    this.camera.position
      .copy(this.currentLookTarget)
      .addScaledVector(this.unitOffsetDir, this.currentDistance);
    this.camera.lookAt(this.currentLookTarget);
  }

  public resize(width: number, height: number): void {
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }

  public snapTo(targetPos: THREE.Vector3, opponentPos?: THREE.Vector3): void {
    const cfg = ARENA_CONFIG.camera;
    this.zoomFactor = 1;
    this.zoomTarget = 1;
    this.zoomTimer = 0;
    this.hasZoomFocus = false;

    let biasX = 0;
    let biasZ = 0;
    let dist = cfg.distance;

    if (opponentPos) {
      const dx = opponentPos.x - targetPos.x;
      const dz = opponentPos.z - targetPos.z;
      const sep = Math.hypot(dx, dz);
      const pullbackT = THREE.MathUtils.clamp((sep - 5.5) / 11.5, 0, 1);
      dist = cfg.distance + pullbackT * cfg.maxRivalPullback;

      const biasMag = Math.min(cfg.rivalBiasMax, sep * cfg.rivalBiasFactor);
      if (sep > 0.001) {
        biasX = (dx / sep) * biasMag;
        biasZ = (dz / sep) * biasMag;
      }
    }

    this.currentDistance = dist;
    this.currentLookTarget.set(targetPos.x + biasX, cfg.lookTargetY, targetPos.z + biasZ);
    this.camera.position
      .copy(this.currentLookTarget)
      .addScaledVector(this.unitOffsetDir, this.currentDistance);
    this.camera.lookAt(this.currentLookTarget);
  }

  public addShake(intensity: number, durationSec: number): void {
    if (intensity >= this.shakeIntensity || this.shakeTimer <= 0) {
      this.shakeIntensity = intensity;
      this.shakeDuration = Math.max(0.01, durationSec);
      this.shakeTimer = durationSec;
    }
  }

  public triggerDramaticZoom(
    zoomMultiplier = 0.80,
    durationSec = 0.55,
    focusWorldPoint?: THREE.Vector3
  ): void {
    this.zoomTarget = zoomMultiplier;
    this.zoomTimer = durationSec;
    if (focusWorldPoint) {
      this.zoomFocusPoint.set(focusWorldPoint.x, 1.38, focusWorldPoint.z);
      this.hasZoomFocus = true;
    } else {
      this.hasZoomFocus = false;
    }
  }

  /**
   * Returns camera-relative horizontal basis vectors for 8-directional WASD movement.
   */
  public getGroundMovementBasis(outForward: THREE.Vector3, outRight: THREE.Vector3): void {
    this.camera.getWorldDirection(outForward);
    outForward.y = 0;
    if (outForward.lengthSq() < 1e-6) {
      outForward.set(0, 0, -1);
    } else {
      outForward.normalize();
    }
    outRight.crossVectors(outForward, THREE.Object3D.DEFAULT_UP).normalize();
  }

  public update(
    dt: number,
    playerPosition: THREE.Vector3,
    aimWorldPoint: THREE.Vector3,
    hasAimPoint: boolean,
    opponentPosition?: THREE.Vector3
  ): void {
    const cfg = ARENA_CONFIG.camera;
    const safeDt = Math.max(dt, 0.001);

    // Gentle look-ahead offset toward mouse cursor on the arena floor
    this.lookAheadVec.set(0, 0, 0);
    if (hasAimPoint) {
      this.lookAheadVec.subVectors(aimWorldPoint, playerPosition);
      this.lookAheadVec.y = 0;
      this.lookAheadVec.multiplyScalar(cfg.cursorLookAheadFactor);
      const len = this.lookAheadVec.length();
      if (len > cfg.cursorLookAheadMax) {
        this.lookAheadVec.multiplyScalar(cfg.cursorLookAheadMax / len);
      }
    }

    // Frame both duelists cleanly: bias target slightly toward rival and ease distance when far apart
    this.rivalBiasVec.set(0, 0, 0);
    let desiredDist = cfg.distance;
    if (opponentPosition) {
      this.rivalBiasVec.subVectors(opponentPosition, playerPosition);
      this.rivalBiasVec.y = 0;
      const sep = this.rivalBiasVec.length();
      const pullbackT = THREE.MathUtils.clamp((sep - 5.5) / 11.5, 0, 1);
      desiredDist = cfg.distance + pullbackT * cfg.maxRivalPullback;

      this.rivalBiasVec.multiplyScalar(cfg.rivalBiasFactor);
      const rLen = this.rivalBiasVec.length();
      if (rLen > cfg.rivalBiasMax) {
        this.rivalBiasVec.multiplyScalar(cfg.rivalBiasMax / rLen);
      }
    }

    if (this.zoomTimer > 0 && this.hasZoomFocus) {
      // Pull camera cleanly toward the NP caster during the dramatic cut-in zoom
      this.desiredLookTarget.set(
        THREE.MathUtils.lerp(playerPosition.x, this.zoomFocusPoint.x, 0.72),
        1.38,
        THREE.MathUtils.lerp(playerPosition.z, this.zoomFocusPoint.z, 0.72)
      );
    } else {
      this.desiredLookTarget.set(
        playerPosition.x + this.lookAheadVec.x + this.rivalBiasVec.x,
        cfg.lookTargetY,
        playerPosition.z + this.lookAheadVec.z + this.rivalBiasVec.z
      );
    }

    // Framerate-independent exponential lerp for smooth 3rd-person follow
    const followSpeed = this.zoomTimer > 0 && this.hasZoomFocus ? cfg.followSpeed * 1.45 : cfg.followSpeed;
    const smoothAlpha = 1 - Math.exp(-followSpeed * safeDt);
    this.currentLookTarget.lerp(this.desiredLookTarget, smoothAlpha);

    const distAlpha = 1 - Math.exp(-4.5 * safeDt);
    this.currentDistance = THREE.MathUtils.lerp(this.currentDistance, desiredDist, distAlpha);

    // Dramatic zoom decay
    if (this.zoomTimer > 0) {
      this.zoomTimer = Math.max(0, this.zoomTimer - dt);
      if (this.zoomTimer <= 0) {
        this.zoomTarget = 1;
        this.hasZoomFocus = false;
      }
    }
    this.zoomFactor = THREE.MathUtils.lerp(
      this.zoomFactor,
      this.zoomTarget,
      1 - Math.exp(-9 * safeDt)
    );

    // Camera shake
    this.shakeOffset.set(0, 0, 0);
    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - dt);
      const decay = this.shakeTimer / this.shakeDuration;
      const mag = this.shakeIntensity * decay;
      this.shakeOffset.set(
        (Math.random() * 2 - 1) * mag,
        (Math.random() * 2 - 1) * mag * 0.6,
        (Math.random() * 2 - 1) * mag
      );
    }

    const effectiveDist = this.currentDistance * this.zoomFactor;
    this.desiredPosition
      .copy(this.currentLookTarget)
      .addScaledVector(this.unitOffsetDir, effectiveDist)
      .add(this.shakeOffset);

    this.camera.position.copy(this.desiredPosition);
    this.camera.lookAt(
      this.currentLookTarget.x + this.shakeOffset.x * 0.35,
      this.currentLookTarget.y + this.shakeOffset.y * 0.35,
      this.currentLookTarget.z + this.shakeOffset.z * 0.35
    );
  }

  /**
   * Scenic moonlit showcase camera used behind the Title and Character Select screens.
   * Frames the duelists closer against the Japanese Shrine, Sakura tree, glowing toro lanterns,
   * and the surrounding fictional nocturnal mountain skyline.
   */
  public updateShowcase(
    dt: number,
    elapsed: number,
    focusWorldPoint: THREE.Vector3 | null,
    mode: 'title' | 'select'
  ): void {
    const safeDt = Math.max(dt, 0.001);
    const alpha = 1 - Math.exp(-3.4 * safeDt);

    if (mode === 'title') {
      const sway = Math.sin(elapsed * 0.22) * 0.34;
      const dist = 16.4;
      this.desiredPosition.set(
        Math.sin(sway) * dist,
        6.2 + Math.sin(elapsed * 0.32) * 0.25,
        Math.cos(sway) * dist + 0.8
      );
      this.desiredLookTarget.set(0, 1.85, -2.4);
    } else {
      const sway = Math.sin(elapsed * 0.30) * 0.20;
      const focusX = focusWorldPoint ? focusWorldPoint.x * 0.35 : 0;
      const focusZ = focusWorldPoint ? focusWorldPoint.z * 0.55 : 2.2;
      const dist = 10.8;
      this.desiredPosition.set(
        focusX + Math.sin(sway) * dist * 0.58,
        4.35,
        focusZ + Math.cos(sway) * dist * 0.90
      );
      this.desiredLookTarget.set(focusX * 0.5, 1.38, focusZ * 0.35 - 1.2);
    }

    this.camera.position.lerp(this.desiredPosition, alpha);
    this.currentLookTarget.lerp(this.desiredLookTarget, alpha);
    this.camera.lookAt(this.currentLookTarget);
  }
}
