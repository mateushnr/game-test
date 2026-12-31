import * as THREE from 'three';

interface TransientEffect {
  mesh: THREE.Object3D;
  age: number;
  duration: number;
  onUpdate: (progress: number) => void;
}

const UP_AXIS = new THREE.Vector3(0, 1, 0);

/**
 * Crisp Bold Graphic combat feedback VFX with shared primitive geometries (zero per-hit buffer churn):
 * - Dash burst & speed lines
 * - Parry success golden/violet spark clash
 * - Hit impact comic spark shards
 * - Posture break fracture burst
 * - Graphic ring pulses
 */
export class ActionFeedbackVfx {
  private readonly scene: THREE.Scene;
  private readonly effects: TransientEffect[] = [];

  // Shared lightweight geometries (allocated once, never disposed per effect)
  private readonly dashStreakGeo = new THREE.PlaneGeometry(0.045, 1.15);
  private readonly parryRingGeo = new THREE.RingGeometry(0.25, 0.52, 24);
  private readonly parryShardGeo = new THREE.ConeGeometry(0.065, 0.62, 4);
  private readonly hitFlashLightGeo = new THREE.OctahedronGeometry(0.17, 0);
  private readonly hitFlashHeavyGeo = new THREE.OctahedronGeometry(0.24, 0);
  private readonly hitShardLightGeo = new THREE.ConeGeometry(0.034, 0.32, 4);
  private readonly hitShardHeavyGeo = new THREE.ConeGeometry(0.045, 0.44, 4);
  private readonly pulseRingGeo: THREE.RingGeometry;

  private readonly sharedGeos: Set<THREE.BufferGeometry>;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.pulseRingGeo = new THREE.RingGeometry(0.49, 0.54, 32);
    this.pulseRingGeo.rotateX(-Math.PI / 2);

    this.sharedGeos = new Set<THREE.BufferGeometry>([
      this.dashStreakGeo,
      this.parryRingGeo,
      this.parryShardGeo,
      this.hitFlashLightGeo,
      this.hitFlashHeavyGeo,
      this.hitShardLightGeo,
      this.hitShardHeavyGeo,
      this.pulseRingGeo,
    ]);
  }

  public spawnDashBurst(position: THREE.Vector3, direction: THREE.Vector3, color: number): void {
    const group = new THREE.Group();
    group.position.set(position.x, 0.08, position.z);
    group.rotation.y = Math.atan2(direction.x, direction.z);

    const streakMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    for (const ox of [-0.32, 0, 0.32]) {
      const streak = new THREE.Mesh(this.dashStreakGeo, streakMat);
      streak.rotation.x = -Math.PI / 2;
      streak.position.set(ox, 0.32 + Math.abs(ox) * 0.35, -0.5);
      group.add(streak);
    }

    this.scene.add(group);
    this.effects.push({
      mesh: group,
      age: 0,
      duration: 0.24,
      onUpdate: (t) => {
        streakMat.opacity = (1 - t) * 0.42;
        group.position.y = 0.08 + t * 0.1;
      },
    });
  }

  public spawnParrySuccessBurst(position: THREE.Vector3, color: number): void {
    const group = new THREE.Group();
    group.position.set(position.x, 1.15, position.z);

    const ringMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 1,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.parryRingGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    group.add(ring);

    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xfff4c2,
      transparent: true,
      opacity: 1,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const sparks: Array<{ mesh: THREE.Mesh; dir: THREE.Vector3 }> = [];
    const sparkCount = 12;
    for (let i = 0; i < sparkCount; i++) {
      const angle = (i / sparkCount) * Math.PI * 2 + (i % 2) * 0.15;
      const shard = new THREE.Mesh(this.parryShardGeo, sparkMat);
      const dir = new THREE.Vector3(Math.cos(angle), ((i % 3) - 1) * 0.35, Math.sin(angle)).normalize();
      shard.quaternion.setFromUnitVectors(UP_AXIS, dir);
      group.add(shard);
      sparks.push({ mesh: shard, dir });
    }

    this.scene.add(group);
    this.effects.push({
      mesh: group,
      age: 0,
      duration: 0.38,
      onUpdate: (t) => {
        const ease = 1 - Math.pow(1 - t, 3);
        ring.scale.setScalar(1 + ease * 4.5);
        ringMat.opacity = 1 - t;
        sparkMat.opacity = 1 - t;
        for (const s of sparks) {
          s.mesh.position.copy(s.dir).multiplyScalar(0.35 + ease * 2.6);
          s.mesh.scale.set(1 - t * 0.6, 1 + (1 - t) * 0.6, 1 - t * 0.6);
        }
      },
    });
  }

  public spawnHitImpact(position: THREE.Vector3, color: number, heavy = false): void {
    const group = new THREE.Group();
    group.position.set(position.x, 1.05, position.z);

    const flashMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    const flash = new THREE.Mesh(
      heavy ? this.hitFlashHeavyGeo : this.hitFlashLightGeo,
      flashMat
    );
    group.add(flash);

    const shardMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const shardGeo = heavy ? this.hitShardHeavyGeo : this.hitShardLightGeo;
    const shards: Array<{ mesh: THREE.Mesh; dir: THREE.Vector3 }> = [];
    const count = heavy ? 8 : 5;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const shard = new THREE.Mesh(shardGeo, shardMat);
      const dir = new THREE.Vector3(
        Math.cos(angle),
        0.15 + Math.random() * 0.55,
        Math.sin(angle)
      ).normalize();
      shard.quaternion.setFromUnitVectors(UP_AXIS, dir);
      group.add(shard);
      shards.push({ mesh: shard, dir });
    }

    this.scene.add(group);
    const maxDist = heavy ? 1.75 : 1.15;
    this.effects.push({
      mesh: group,
      age: 0,
      duration: heavy ? 0.28 : 0.2,
      onUpdate: (t) => {
        const ease = 1 - Math.pow(1 - t, 3);
        flash.scale.setScalar(1 + ease * 1.1);
        flashMat.opacity = Math.max(0, 0.78 * (1 - t * 1.8));
        shardMat.opacity = 0.85 * (1 - t);
        for (const s of shards) {
          s.mesh.position.copy(s.dir).multiplyScalar(0.18 + ease * maxDist);
          s.mesh.scale.setScalar(1 - t * 0.65);
        }
      },
    });
  }

  public spawnStaggerBreakBurst(position: THREE.Vector3): void {
    this.spawnRingPulse(position, 0xff2a44, 3.8, 0.44);
    this.spawnHitImpact(position, 0xffd15c, true);
  }

  public spawnRingPulse(position: THREE.Vector3, color: number, maxScale = 2.2, duration = 0.28): void {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.pulseRingGeo, mat);
    mesh.position.set(position.x, 0.06, position.z);

    this.scene.add(mesh);
    this.effects.push({
      mesh,
      age: 0,
      duration,
      onUpdate: (t) => {
        const ease = 1 - Math.pow(1 - t, 2);
        mesh.scale.setScalar(1 + ease * maxScale);
        mat.opacity = (1 - t) * 0.28;
      },
    });
  }

  public clearAll(): void {
    for (let i = this.effects.length - 1; i >= 0; i--) {
      this.scene.remove(this.effects[i].mesh);
      this.disposeObject(this.effects[i].mesh);
    }
    this.effects.length = 0;
  }

  public update(dt: number): void {
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const fx = this.effects[i];
      fx.age += dt;
      const progress = Math.min(1, fx.age / fx.duration);
      fx.onUpdate(progress);

      if (fx.age >= fx.duration) {
        this.scene.remove(fx.mesh);
        this.disposeObject(fx.mesh);
        this.effects.splice(i, 1);
      }
    }
  }

  public dispose(): void {
    this.clearAll();
    for (const geo of this.sharedGeos) {
      geo.dispose();
    }
  }

  private disposeObject(obj: THREE.Object3D): void {
    const disposedMats = new Set<THREE.Material>();
    obj.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        if (!this.sharedGeos.has(child.geometry)) {
          child.geometry.dispose();
        }
        if (Array.isArray(child.material)) {
          for (const m of child.material) {
            if (!disposedMats.has(m)) {
              disposedMats.add(m);
              m.dispose();
            }
          }
        } else if (!disposedMats.has(child.material)) {
          disposedMats.add(child.material);
          child.material.dispose();
        }
      }
    });
  }
}
