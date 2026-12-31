import * as THREE from 'three';
import { DuelistRole, HitboxSpec } from '../data/duelistProfiles';
import { ARENA_CONFIG } from '../data/arena';

interface ActiveTelegraph {
  id: number;
  ownerRole: DuelistRole;
  group: THREE.Group;
  fillMesh: THREE.Mesh;
  borderLine: THREE.Line;
  fillMat: THREE.MeshBasicMaterial;
  borderMat: THREE.LineBasicMaterial;
  rimMat?: THREE.MeshBasicMaterial;
  baseColor: number;
  unblockable: boolean;
  age: number;
  duration: number;
  isRect: boolean;
  forwardOffset: number;
  range: number;
  /** Optional dynamic tracking during early windup */
  getAnchor?: () => { position: THREE.Vector3; facingAngle: number };
  trackRatio: number;
}

const PARRY_SWEET_SPOT_SEC = 0.22;

/**
 * Refined ground telegraph zones matching exact attack hitboxes (arc sector & linear lane).
 * Blockable attacks stay subtle and translucent, flashing a crisp GOLD rim in the final 0.22s Parry window.
 * Unblockable Noble Phantasms render high-contrast warning rails & crimson/white danger pulsing.
 */
export class GroundTelegraphManager {
  private readonly scene: THREE.Scene;
  private readonly telegraphs: ActiveTelegraph[] = [];
  private nextId = 1;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  public spawnTelegraph(params: {
    ownerRole: DuelistRole;
    origin: THREE.Vector3;
    facingAngle: number;
    hitbox: HitboxSpec;
    durationSec: number;
    color: number;
    unblockable?: boolean;
    getAnchor?: () => { position: THREE.Vector3; facingAngle: number };
    trackRatio?: number;
  }): number {
    const id = this.nextId++;
    const unblockable = params.unblockable ?? false;
    const group = new THREE.Group();
    group.position.set(params.origin.x, unblockable ? 0.038 : 0.032, params.origin.z);
    group.rotation.y = params.facingAngle;

    const offset = params.hitbox.forwardOffset ?? 0;
    const isRect = params.hitbox.shape === 'rect';

    let baseGeo: THREE.BufferGeometry;
    let fillGeo: THREE.BufferGeometry;
    let outlinePoints: THREE.Vector3[];
    let rimMat: THREE.MeshBasicMaterial | undefined;

    if (params.hitbox.shape === 'arc') {
      const halfRad = THREE.MathUtils.degToRad(params.hitbox.angleDeg * 0.5);
      const r = params.hitbox.range;
      const shape = this.createArcShape(r, halfRad);

      baseGeo = new THREE.ShapeGeometry(shape, 22);
      baseGeo.rotateX(Math.PI / 2);
      if (offset !== 0) baseGeo.translate(0, 0, offset);

      fillGeo = baseGeo.clone();
      outlinePoints = this.createArcOutlinePoints(r, halfRad, offset, 24);

      if (!unblockable) {
        // Sleek curved outer reach rim so the attack radius reads subtly without a loud filled cone
        const rimShape = this.createArcRimShape(Math.max(0.2, r - 0.11), r, halfRad);
        const rimGeo = new THREE.ShapeGeometry(rimShape, 24);
        rimGeo.rotateX(Math.PI / 2);
        if (offset !== 0) rimGeo.translate(0, 0, offset);
        rimMat = new THREE.MeshBasicMaterial({
          color: params.color,
          transparent: true,
          opacity: 0.34,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const rimMesh = new THREE.Mesh(rimGeo, rimMat);
        rimMesh.position.y = 0.01;
        group.add(rimMesh);
      }
    } else {
      const w = params.hitbox.width;
      const r = params.hitbox.range;

      baseGeo = new THREE.PlaneGeometry(w, r);
      baseGeo.rotateX(Math.PI / 2);
      baseGeo.translate(0, 0, offset + r * 0.5);

      // Anchor fill at Z = offset so scaling Z grows smoothly forward along the lane
      fillGeo = new THREE.PlaneGeometry(w, r);
      fillGeo.rotateX(Math.PI / 2);
      fillGeo.translate(0, 0, r * 0.5);

      const hw = w * 0.5;
      outlinePoints = [
        new THREE.Vector3(-hw, 0.014, offset),
        new THREE.Vector3(hw, 0.014, offset),
        new THREE.Vector3(hw, 0.014, offset + r),
        new THREE.Vector3(-hw, 0.014, offset + r),
        new THREE.Vector3(-hw, 0.014, offset),
      ];
    }

    // Whisper-light dark ink base backdrop (stronger only for unblockable Noble Phantasms)
    const backdropMat = new THREE.MeshBasicMaterial({
      color: ARENA_CONFIG.palette.inkOutline,
      transparent: true,
      opacity: unblockable ? 0.22 : 0.11,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const backdropMesh = new THREE.Mesh(baseGeo, backdropMat);
    group.add(backdropMesh);

    // Expanding inner threat wash (intentionally subtle)
    const fillMat = new THREE.MeshBasicMaterial({
      color: params.color,
      transparent: true,
      opacity: unblockable ? 0.26 : 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const fillMesh = new THREE.Mesh(fillGeo, fillMat);
    fillMesh.position.y = 0.006;
    if (isRect) {
      fillMesh.position.z = offset;
      fillMesh.scale.set(1, 1, 0.04);
    } else {
      fillMesh.scale.set(0.05, 1, 0.05);
    }
    group.add(fillMesh);

    // Unblockable Noble Phantasm: sleek graphic edge rails & thin center axis
    if (unblockable && params.hitbox.shape === 'rect') {
      const w = params.hitbox.width;
      const r = params.hitbox.range;
      const hw = w * 0.5;
      const railMat = new THREE.MeshBasicMaterial({
        color: params.color,
        transparent: true,
        opacity: 0.62,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const railGeo = new THREE.PlaneGeometry(0.065, r);
      railGeo.rotateX(Math.PI / 2);

      for (const side of [-1, 1]) {
        const rail = new THREE.Mesh(railGeo, railMat);
        rail.position.set(side * (hw - 0.032), 0.012, offset + r * 0.5);
        group.add(rail);
      }

      const centerLineGeo = new THREE.PlaneGeometry(0.035, r * 0.96);
      centerLineGeo.rotateX(Math.PI / 2);
      const centerLineMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.34,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const centerLine = new THREE.Mesh(centerLineGeo, centerLineMat);
      centerLine.position.set(0, 0.014, offset + r * 0.5);
      group.add(centerLine);
    }

    // Crisp outer border line
    const borderGeo = new THREE.BufferGeometry().setFromPoints(outlinePoints);
    const borderMat = new THREE.LineBasicMaterial({
      color: unblockable ? 0xffffff : params.color,
      transparent: true,
      opacity: unblockable ? 0.72 : 0.48,
    });
    const borderLine = new THREE.Line(borderGeo, borderMat);
    group.add(borderLine);

    this.scene.add(group);
    this.telegraphs.push({
      id,
      ownerRole: params.ownerRole,
      group,
      fillMesh,
      borderLine,
      fillMat,
      borderMat,
      rimMat,
      baseColor: params.color,
      unblockable,
      age: 0,
      duration: Math.max(0.05, params.durationSec),
      isRect,
      forwardOffset: offset,
      range: params.hitbox.range,
      getAnchor: params.getAnchor,
      trackRatio: params.trackRatio ?? 0.45,
    });

    return id;
  }

  public cancelByOwner(ownerRole: DuelistRole): void {
    for (let i = this.telegraphs.length - 1; i >= 0; i--) {
      if (this.telegraphs[i].ownerRole === ownerRole) {
        this.removeAt(i);
      }
    }
  }

  public clearAll(): void {
    for (let i = this.telegraphs.length - 1; i >= 0; i--) {
      this.removeAt(i);
    }
  }

  public update(dt: number): void {
    for (let i = this.telegraphs.length - 1; i >= 0; i--) {
      const tele = this.telegraphs[i];
      tele.age += dt;
      const t = Math.min(1, tele.age / tele.duration);

      if (tele.getAnchor) {
        const anchor = tele.getAnchor();
        tele.group.position.set(anchor.position.x, tele.unblockable ? 0.038 : 0.032, anchor.position.z);
        if (t <= tele.trackRatio) {
          tele.group.rotation.y = anchor.facingAngle;
        }
      }

      if (tele.isRect) {
        tele.fillMesh.scale.set(1, 1, 0.04 + t * 0.96);
      } else {
        const s = 0.05 + t * 0.95;
        tele.fillMesh.scale.set(s, 1, s);
      }

      const remaining = tele.duration - tele.age;

      if (tele.unblockable) {
        // NEVER flash parry-gold on unblockable NP! Pulse crisp danger white/crimson/violet instead.
        const urgent = remaining <= 0.28;
        const strobe = Math.sin(tele.age * (urgent ? 44 : 18)) > 0;
        tele.borderMat.color.setHex(urgent && strobe ? 0xffffff : tele.baseColor);
        tele.fillMat.color.setHex(urgent && strobe ? 0xff2a44 : tele.baseColor);
        tele.fillMat.opacity = urgent ? 0.56 : 0.28 + t * 0.24;
      } else {
        const inParryWindow = remaining <= PARRY_SWEET_SPOT_SEC;
        if (inParryWindow) {
          tele.borderMat.color.setHex(0xffdf5c);
          tele.borderMat.opacity = 0.88;
          tele.fillMat.color.setHex(0xffca4b);
          tele.fillMat.opacity = 0.28;
          if (tele.rimMat) {
            tele.rimMat.color.setHex(0xffdf5c);
            tele.rimMat.opacity = 0.72;
          }
        } else {
          tele.borderMat.color.setHex(tele.baseColor);
          tele.borderMat.opacity = 0.42 + t * 0.14;
          tele.fillMat.color.setHex(tele.baseColor);
          tele.fillMat.opacity = 0.1 + t * 0.12;
          if (tele.rimMat) {
            tele.rimMat.color.setHex(tele.baseColor);
            tele.rimMat.opacity = 0.26 + t * 0.16;
          }
        }
      }

      if (tele.age >= tele.duration) {
        this.removeAt(i);
      }
    }
  }

  private createArcRimShape(innerR: number, outerR: number, halfRad: number): THREE.Shape {
    const startA = Math.PI * 0.5 - halfRad;
    const endA = Math.PI * 0.5 + halfRad;
    const shape = new THREE.Shape();
    shape.moveTo(Math.cos(startA) * outerR, Math.sin(startA) * outerR);
    shape.absarc(0, 0, outerR, startA, endA, false);
    shape.lineTo(Math.cos(endA) * innerR, Math.sin(endA) * innerR);
    shape.absarc(0, 0, innerR, endA, startA, true);
    shape.closePath();
    return shape;
  }

  private createArcShape(radius: number, halfRad: number): THREE.Shape {
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.absarc(0, 0, radius, Math.PI * 0.5 - halfRad, Math.PI * 0.5 + halfRad, false);
    shape.lineTo(0, 0);
    return shape;
  }

  private createArcOutlinePoints(
    radius: number,
    halfRad: number,
    offset: number,
    segments: number
  ): THREE.Vector3[] {
    const pts: THREE.Vector3[] = [];
    pts.push(new THREE.Vector3(0, 0.012, offset));
    for (let i = 0; i <= segments; i++) {
      const a = -halfRad + (i / segments) * (halfRad * 2);
      pts.push(new THREE.Vector3(Math.sin(a) * radius, 0.012, offset + Math.cos(a) * radius));
    }
    pts.push(new THREE.Vector3(0, 0.012, offset));
    return pts;
  }

  private removeAt(index: number): void {
    const tele = this.telegraphs[index];
    this.scene.remove(tele.group);
    tele.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
    this.telegraphs.splice(index, 1);
  }
}
