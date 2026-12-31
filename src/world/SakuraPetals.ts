import * as THREE from 'three';

interface PetalState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  spinX: number;
  spinY: number;
  spinZ: number;
  scale: number;
  phase: number;
}

/**
 * Dynamic floating sakura petals drifting across the moonlit arena via a single InstancedMesh.
 */
export class SakuraPetals {
  public readonly mesh: THREE.InstancedMesh;
  private readonly petals: PetalState[] = [];
  private readonly dummy = new THREE.Object3D();
  private readonly material: THREE.MeshBasicMaterial;
  private readonly baseColor = new THREE.Color(0xffb3ce);
  private readonly frozenColor = new THREE.Color(0xe9d8ff);
  private freezeRemaining = 0;

  constructor(scene: THREE.Scene, count = 88) {
    // Stylized leaf/petal diamond silhouette
    const shape = new THREE.Shape();
    shape.moveTo(0, 0.09);
    shape.quadraticCurveTo(0.065, 0.03, 0.04, -0.07);
    shape.lineTo(0, -0.045);
    shape.lineTo(-0.04, -0.07);
    shape.quadraticCurveTo(-0.065, 0.03, 0, 0.09);

    const geo = new THREE.ShapeGeometry(shape);
    this.material = new THREE.MeshBasicMaterial({
      color: 0xffb3ce,
      side: THREE.DoubleSide,
    });

    this.mesh = new THREE.InstancedMesh(geo, this.material, count);
    this.mesh.name = 'SakuraPetals';
    this.mesh.frustumCulled = false;

    const palette = [
      new THREE.Color(0xffbfd6),
      new THREE.Color(0xf497b8),
      new THREE.Color(0xffd7e6),
      new THREE.Color(0xe67da6),
    ];

    for (let i = 0; i < count; i++) {
      const p = this.spawnPetal(true);
      this.petals.push(p);
      this.mesh.setColorAt(i, palette[i % palette.length]);
    }
    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
    }

    this.syncMatrices();
    scene.add(this.mesh);
  }

  /**
   * Suspends all sakura petals motionless in mid-air (Kojirou's Hiken: Tsubame Gaeshi).
   */
  public freezeFor(durationSec: number): void {
    this.freezeRemaining = Math.max(this.freezeRemaining, durationSec);
  }

  public resetFreeze(): void {
    this.freezeRemaining = 0;
    this.material.color.copy(this.baseColor);
  }

  public update(dt: number, elapsed: number): void {
    if (this.freezeRemaining > 0) {
      this.freezeRemaining = Math.max(0, this.freezeRemaining - dt);
      const freezeBlend = Math.min(1, this.freezeRemaining * 4);
      this.material.color.lerpColors(this.baseColor, this.frozenColor, freezeBlend);
      // Petals hang frozen in eerie stillness during multidimensional refraction
      return;
    }

    this.material.color.lerp(this.baseColor, Math.min(1, dt * 6));

    for (let i = 0; i < this.petals.length; i++) {
      const p = this.petals[i];
      const gust = Math.sin(elapsed * 0.8 + p.phase) * 0.55;

      p.x += (p.vx + gust) * dt;
      p.y += p.vy * dt;
      p.z += (p.vz + Math.cos(elapsed * 0.65 + p.phase) * 0.35) * dt;

      p.rotX += p.spinX * dt;
      p.rotY += p.spinY * dt;
      p.rotZ += p.spinZ * dt;

      // Recycle petal once it lands or drifts far past the western edge
      if (p.y < 0.06 || p.x < -16 || p.z > 15.5) {
        this.petals[i] = this.spawnPetal(false);
      }
    }
    this.syncMatrices();
  }

  private spawnPetal(initialSpread: boolean): PetalState {
    // Spawn around the East Sakura canopy (Blender Prop_SakuraTree at x=15.4, z=-3.8) or scattered mid-air on startup
    const x = initialSpread ? -12 + Math.random() * 27 : 10.2 + Math.random() * 6.8;
    const y = initialSpread ? 0.6 + Math.random() * 7.6 : 4.2 + Math.random() * 4.0;
    const z = initialSpread ? -12 + Math.random() * 24 : -7.2 + Math.random() * 7.2;

    return {
      x,
      y,
      z,
      vx: -1.1 - Math.random() * 1.15,
      vy: -0.32 - Math.random() * 0.36,
      vz: 0.35 + Math.random() * 0.75,
      rotX: Math.random() * Math.PI * 2,
      rotY: Math.random() * Math.PI * 2,
      rotZ: Math.random() * Math.PI * 2,
      spinX: (Math.random() - 0.5) * 3.4,
      spinY: (Math.random() - 0.5) * 3.0,
      spinZ: (Math.random() - 0.5) * 2.8,
      scale: 0.85 + Math.random() * 0.75,
      phase: Math.random() * Math.PI * 2,
    };
  }

  private syncMatrices(): void {
    for (let i = 0; i < this.petals.length; i++) {
      const p = this.petals[i];
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(p.rotX, p.rotY, p.rotZ);
      this.dummy.scale.setScalar(p.scale);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
