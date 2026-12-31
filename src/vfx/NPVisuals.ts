import * as THREE from 'three';
import { ARENA_CONFIG } from '../data/arena';
import { KurikaraNpData, TsubameGaeshiNpData } from '../data/duelistProfiles';

interface TransientNpEffect {
  group: THREE.Group;
  age: number;
  duration: number;
  onUpdate: (t: number, dt: number) => void;
}

/**
 * Bold Graphic Ink Cartoon 3D Noble Phantasm Spectacle VFX:
 * - Musashi: Flaming Kurikara guardian avatar behind caster + 4 colossal celestial corridor waves (10m x 4.5m)
 * - Kojirou: Multidimensional refraction cage sigil, ghostly triple afterimages, & 3 simultaneous razor cuts (7.5m)
 */
export class NPVisuals {
  private readonly scene: THREE.Scene;
  private readonly effects: TransientNpEffect[] = [];

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  /**
   * Summons the towering fiery Kurikara guardian silhouette behind Miyamoto Musashi
   * during windup + active execution of Rikudō Gorin — Kurikara Tenshō.
   */
  public spawnKurikaraManifest(
    casterPos: THREE.Vector3,
    facingAngle: number,
    totalDurationSec: number
  ): void {
    const group = new THREE.Group();
    const backX = -Math.sin(facingAngle) * 1.45;
    const backZ = -Math.cos(facingAngle) * 1.45;
    group.position.set(casterPos.x + backX, 0, casterPos.z + backZ);
    group.rotation.y = facingAngle;

    const trackedMats: THREE.MeshBasicMaterial[] = [];
    const makeMat = (color: number, opacity = 0.92): THREE.MeshBasicMaterial => {
      const m = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      trackedMats.push(m);
      return m;
    };

    const inkMat = makeMat(ARENA_CONFIG.palette.inkOutline, 0.88);
    const flameMat = makeMat(0xff3b2f, 0.88);
    const goldMat = makeMat(0xffca4b, 0.95);
    const azureMat = makeMat(0x38bdf8, 0.82);
    const eyeMat = makeMat(0xffffff, 1.0);

    const deity = new THREE.Group();
    group.add(deity);

    // Enkō blazing halo ring behind Kurikara
    const haloGroup = new THREE.Group();
    haloGroup.position.set(0, 3.35, -0.35);
    deity.add(haloGroup);

    const haloInk = new THREE.Mesh(new THREE.RingGeometry(1.52, 2.02, 24), inkMat);
    haloGroup.add(haloInk);

    const haloFlame = new THREE.Mesh(new THREE.RingGeometry(1.58, 1.94, 24), goldMat);
    haloFlame.position.z = 0.03;
    haloGroup.add(haloFlame);

    // 10 jagged comic flame spikes radiating around the mandorla halo
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.95, 4), i % 2 === 0 ? flameMat : goldMat);
      spike.position.set(Math.cos(a) * 2.15, Math.sin(a) * 2.15, 0.04);
      spike.rotation.z = a - Math.PI * 0.5;
      haloGroup.add(spike);
    }

    // Colossal flame torso + broad armored shoulders
    const torsoInk = new THREE.Mesh(new THREE.CylinderGeometry(1.02, 0.64, 2.35, 6), inkMat);
    torsoInk.position.set(0, 2.15, -0.05);
    deity.add(torsoInk);

    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.55, 2.25, 6), flameMat);
    torso.position.set(0, 2.15, 0.02);
    deity.add(torso);

    const chestCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), goldMat);
    chestCore.scale.set(1.2, 1.5, 0.6);
    chestCore.position.set(0, 2.45, 0.42);
    deity.add(chestCore);

    // Wrathful guardian head + blazing crown + piercing glowing eyes
    const head = new THREE.Mesh(new THREE.OctahedronGeometry(0.58, 0), flameMat);
    head.position.set(0, 3.65, 0.08);
    deity.add(head);

    const crown = new THREE.Mesh(new THREE.ConeGeometry(0.52, 0.98, 5), goldMat);
    crown.position.set(0, 4.35, 0.05);
    deity.add(crown);

    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.07, 0.1), eyeMat);
      eye.position.set(side * 0.19, 3.7, 0.52);
      eye.rotation.z = -side * 0.22;
      deity.add(eye);

      // Fiery shoulder pauldron
      const shoulder = new THREE.Mesh(new THREE.ConeGeometry(0.48, 0.92, 5), goldMat);
      shoulder.position.set(side * 1.15, 3.05, 0.05);
      shoulder.rotation.z = -side * 0.85;
      deity.add(shoulder);
    }

    // 4 multi-arms brandishing huge flaming blades (2 crimson-gold, 2 azure-celestial)
    const armConfigs = [
      { side: 1, y: 2.85, angle: 0.42, bladeMat: goldMat },
      { side: -1, y: 2.85, angle: -0.42, bladeMat: azureMat },
      { side: 1, y: 2.15, angle: 1.05, bladeMat: flameMat },
      { side: -1, y: 2.15, angle: -1.05, bladeMat: goldMat },
    ];
    const armPivots: THREE.Group[] = [];
    for (const cfg of armConfigs) {
      const pivot = new THREE.Group();
      pivot.position.set(cfg.side * 0.95, cfg.y, 0.1);
      pivot.rotation.z = -cfg.angle;

      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.26, 1.35, 0.24), flameMat);
      arm.position.y = 0.62;
      pivot.add(arm);

      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.2, 0.08), cfg.bladeMat);
      blade.position.set(0, 1.95, 0.08);
      pivot.add(blade);

      deity.add(pivot);
      armPivots.push(pivot);
    }

    // Ground summoning mandala ring beneath Musashi & Kurikara
    const groundRing = new THREE.Mesh(new THREE.RingGeometry(1.15, 1.65, 24), goldMat);
    groundRing.rotation.x = -Math.PI / 2;
    groundRing.position.set(0, 0.06, 1.1);
    group.add(groundRing);

    const azureRing = new THREE.Mesh(new THREE.RingGeometry(1.78, 2.04, 24), azureMat);
    azureRing.rotation.x = -Math.PI / 2;
    azureRing.position.set(0, 0.055, 1.1);
    group.add(azureRing);

    this.scene.add(group);
    this.effects.push({
      group,
      age: 0,
      duration: Math.max(0.4, totalDurationSec),
      onUpdate: (t, dt) => {
        const rise = Math.min(1, t * 4.2);
        const easeRise = 1 - Math.pow(1 - rise, 3);
        const fade = t < 0.72 ? 1 : Math.max(0, 1 - (t - 0.72) / 0.28);

        deity.scale.setScalar(0.35 + easeRise * 0.72);
        deity.position.y = -0.6 * (1 - easeRise) + Math.sin(t * 24) * 0.06;
        haloGroup.rotation.z += dt * 2.4;
        groundRing.rotation.z -= dt * 3.2;
        azureRing.rotation.z += dt * 2.2;

        // Subtle aggressive blade surge once slashes begin
        const surge = t > 0.45 ? Math.sin((t - 0.45) * 28) * 0.22 : 0;
        for (let i = 0; i < armPivots.length; i++) {
          armPivots[i].rotation.x = surge * (i % 2 === 0 ? 1 : -1);
        }

        for (const m of trackedMats) {
          m.opacity = fade * 0.9;
        }
      },
    });
  }

  /**
   * Launches one of Musashi's 4 colossal celestial slashes down the 10m x 4.5m corridor.
   */
  public spawnKurikaraWave(
    origin: THREE.Vector3,
    facingAngle: number,
    np: KurikaraNpData,
    waveIndex: number
  ): void {
    const group = new THREE.Group();
    group.position.set(origin.x, 0, origin.z);
    group.rotation.y = facingAngle;

    const isAzureWave = waveIndex === 1;
    const isFinalWave = waveIndex === np.slashCount - 1;
    const mainColor = isAzureWave ? np.secondaryColor : np.primaryColor;
    const accentColor = isFinalWave ? np.coreColor : isAzureWave ? 0xffffff : np.coreColor;

    const inkMat = new THREE.MeshBasicMaterial({
      color: ARENA_CONFIG.palette.inkOutline,
      transparent: true,
      opacity: 0.94,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const waveMat = new THREE.MeshBasicMaterial({
      color: mainColor,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const coreMat = new THREE.MeshBasicMaterial({
      color: accentColor,
      transparent: true,
      opacity: 0.98,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    // Sweeping giant crescent blade moving from Z = 0.6 -> Z = laneRange
    const wavePivot = new THREE.Group();
    wavePivot.position.set(0, 1.15 + (waveIndex % 2) * 0.16, np.forwardOffset + 0.5);
    // Diagonal comic tilt alternating left/right, then grand X-slash on final 4th wave!
    const tilt = isFinalWave ? 0 : waveIndex % 2 === 0 ? 0.34 : -0.34;
    wavePivot.rotation.z = tilt;
    group.add(wavePivot);

    const addBladeArc = (target: THREE.Group, extraTiltZ: number, colorM: THREE.MeshBasicMaterial) => {
      const sub = new THREE.Group();
      sub.rotation.z = extraTiltZ;

      const hw = np.laneWidth * 0.52;
      const bowShape = new THREE.Shape();
      bowShape.moveTo(-hw, 0);
      bowShape.quadraticCurveTo(0, 2.15, hw, 0);
      bowShape.quadraticCurveTo(0, 0.95, -hw, 0);

      const inkGeo = new THREE.ShapeGeometry(bowShape, 18);
      inkGeo.rotateX(Math.PI / 2);
      const inkMesh = new THREE.Mesh(inkGeo, inkMat);
      inkMesh.scale.set(1.06, 1, 1.16);
      inkMesh.position.y = -0.05;
      sub.add(inkMesh);

      const bladeGeo = new THREE.ShapeGeometry(bowShape, 18);
      bladeGeo.rotateX(Math.PI / 2);
      const bladeMesh = new THREE.Mesh(bladeGeo, colorM);
      sub.add(bladeMesh);

      const coreGeo = new THREE.ShapeGeometry(bowShape, 16);
      coreGeo.rotateX(Math.PI / 2);
      const coreMesh = new THREE.Mesh(coreGeo, coreMat);
      coreMesh.scale.set(0.92, 1, 0.45);
      coreMesh.position.set(0, 0.04, 0.45);
      sub.add(coreMesh);

      target.add(sub);
    };

    if (isFinalWave) {
      addBladeArc(wavePivot, 0.42, waveMat);
      const azureSecondMat = new THREE.MeshBasicMaterial({
        color: np.secondaryColor,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      addBladeArc(wavePivot, -0.42, azureSecondMat);
    } else {
      addBladeArc(wavePivot, 0, waveMat);
    }

    // Blazing ground scorch corridor flash that ignites along the full 10m lane
    const scorchGeo = new THREE.PlaneGeometry(np.laneWidth * (isFinalWave ? 1.02 : 0.86), np.laneRange);
    scorchGeo.rotateX(Math.PI / 2);
    scorchGeo.translate(0, 0, np.forwardOffset + np.laneRange * 0.5);
    const scorchMat = new THREE.MeshBasicMaterial({
      color: mainColor,
      transparent: true,
      opacity: 0.48,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const scorchMesh = new THREE.Mesh(scorchGeo, scorchMat);
    scorchMesh.position.y = 0.055;
    group.add(scorchMesh);

    this.scene.add(group);
    const travelDist = np.laneRange - 1.1;
    this.effects.push({
      group,
      age: 0,
      duration: isFinalWave ? 0.52 : 0.38,
      onUpdate: (t) => {
        const ease = 1 - Math.pow(1 - t, 2.4);
        wavePivot.position.z = np.forwardOffset + 0.5 + ease * travelDist;
        const scaleW = 0.88 + ease * 0.24;
        wavePivot.scale.set(scaleW, 1, 0.95 + ease * 0.3);

        const fade = t < 0.35 ? 1 : Math.max(0, 1 - (t - 0.35) / 0.65);
        inkMat.opacity = 0.94 * fade;
        waveMat.opacity = 0.92 * fade;
        coreMat.opacity = 0.98 * fade;
        scorchMat.opacity = (isFinalWave ? 0.52 : 0.38) * (1 - t);
      },
    });
  }

  /**
   * Manifests Sasaki Kojirou's multidimensional refraction sigil at the cage center (3.85m ahead)
   * plus two ghostly violet afterimages flanking Kojirou during windup (3 dimensions preparing at once).
   */
  public spawnTsubameCageManifest(
    casterPos: THREE.Vector3,
    facingAngle: number,
    np: TsubameGaeshiNpData,
    totalDurationSec: number
  ): void {
    const group = new THREE.Group();
    group.position.set(casterPos.x, 0, casterPos.z);
    group.rotation.y = facingAngle;

    const trackedMats: THREE.MeshBasicMaterial[] = [];
    const makeMat = (color: number, opacity: number): THREE.MeshBasicMaterial => {
      const m = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      trackedMats.push(m);
      return m;
    };

    const inkMat = makeMat(ARENA_CONFIG.palette.inkOutline, 0.8);
    const violetMat = makeMat(np.primaryColor, 0.82);
    const silverMat = makeMat(np.coreColor, 0.9);

    // Dimensional convergence sigil on the ground at Z = convergenceDistance (3.85m)
    const sigilGroup = new THREE.Group();
    sigilGroup.position.set(0, 0.065, np.convergenceDistance);
    group.add(sigilGroup);

    const outerInk = new THREE.Mesh(new THREE.RingGeometry(1.05, 1.38, 6), inkMat);
    outerInk.rotation.x = -Math.PI / 2;
    sigilGroup.add(outerInk);

    const outerRing = new THREE.Mesh(new THREE.RingGeometry(1.12, 1.3, 6), violetMat);
    outerRing.rotation.x = -Math.PI / 2;
    outerRing.position.y = 0.008;
    sigilGroup.add(outerRing);

    const innerTri = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.56, 3), silverMat);
    innerTri.rotation.x = -Math.PI / 2;
    innerTri.position.y = 0.014;
    sigilGroup.add(innerTri);

    // Two ghostly violet refraction clones flanking Kojirou (+X and -X)
    const clones: THREE.Group[] = [];
    for (const side of [-1, 1]) {
      const clone = new THREE.Group();
      clone.position.set(side * 1.15, 0, 0.25);

      const cloak = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.42, 1.55, 6), violetMat);
      cloak.position.y = 0.82;
      clone.add(cloak);

      const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), silverMat);
      head.position.y = 1.72;
      clone.add(head);

      // Extended ethereal Monohoshizao gleaming diagonally forward
      const nodachi = new THREE.Mesh(new THREE.BoxGeometry(0.05, 2.05, 0.09), silverMat);
      nodachi.position.set(side * -0.18, 1.15, 0.85);
      nodachi.rotation.x = Math.PI * 0.42;
      nodachi.rotation.z = side * 0.25;
      clone.add(nodachi);

      group.add(clone);
      clones.push(clone);
    }

    this.scene.add(group);
    this.effects.push({
      group,
      age: 0,
      duration: Math.max(0.35, totalDurationSec),
      onUpdate: (t, dt) => {
        sigilGroup.rotation.y += dt * 2.8;
        innerTri.rotation.z -= dt * 4.5;

        const spread = Math.sin(Math.min(1, t * 2.4) * Math.PI * 0.5);
        clones[0].position.x = -1.2 * spread;
        clones[1].position.x = 1.2 * spread;

        const fade = t < 0.78 ? 1 : Math.max(0, 1 - (t - 0.78) / 0.22);
        for (const m of trackedMats) {
          m.opacity = fade * 0.75;
        }
      },
    });
  }

  /**
   * Unleashes one of Kojirou's 3 simultaneous dimensional blade planes across its exact lane,
   * plus a shattering white-violet convergence flash at the center on the final cut.
   */
  public spawnTsubameDimensionalSlash(
    laneOrigin: THREE.Vector3,
    laneAngle: number,
    laneLength: number,
    laneWidth: number,
    primaryColor: number,
    coreColor: number,
    cutIndex: number
  ): void {
    const group = new THREE.Group();
    group.position.set(laneOrigin.x, 0, laneOrigin.z);
    group.rotation.y = laneAngle;

    const inkMat = new THREE.MeshBasicMaterial({
      color: ARENA_CONFIG.palette.inkOutline,
      transparent: true,
      opacity: 0.96,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const violetMat = new THREE.MeshBasicMaterial({
      color: primaryColor,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const coreMat = new THREE.MeshBasicMaterial({
      color: coreColor,
      transparent: true,
      opacity: 1.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    // Razor vertical + horizontal crossed dimensional slash planes along the full 7.2m lane
    const slashGroup = new THREE.Group();
    slashGroup.position.set(0, 1.08 + (cutIndex - 1) * 0.14, laneLength * 0.5);
    group.add(slashGroup);

    // Flat graphic horizontal ribbon
    const inkFlat = new THREE.Mesh(
      new THREE.PlaneGeometry(laneWidth * 1.18, laneLength * 1.06),
      inkMat
    );
    inkFlat.rotation.x = Math.PI / 2;
    inkFlat.position.y = -0.04;
    slashGroup.add(inkFlat);

    const violetFlat = new THREE.Mesh(
      new THREE.PlaneGeometry(laneWidth * 0.92, laneLength * 1.02),
      violetMat
    );
    violetFlat.rotation.x = Math.PI / 2;
    slashGroup.add(violetFlat);

    const coreFlat = new THREE.Mesh(
      new THREE.PlaneGeometry(laneWidth * 0.34, laneLength * 1.04),
      coreMat
    );
    coreFlat.rotation.x = Math.PI / 2;
    coreFlat.position.y = 0.04;
    slashGroup.add(coreFlat);

    // Tall vertical silver-violet blade rift standing upright along the cut!
    const verticalRift = new THREE.Mesh(
      new THREE.PlaneGeometry(laneLength * 1.02, 1.65),
      violetMat
    );
    verticalRift.rotation.y = Math.PI / 2;
    verticalRift.position.y = 0.2;
    slashGroup.add(verticalRift);

    const verticalCore = new THREE.Mesh(
      new THREE.PlaneGeometry(laneLength * 1.05, 0.42),
      coreMat
    );
    verticalCore.rotation.y = Math.PI / 2;
    verticalCore.position.y = 0.22;
    slashGroup.add(verticalCore);

    // Ground ink slash scar
    const groundScar = new THREE.Mesh(
      new THREE.PlaneGeometry(laneWidth * 0.72, laneLength),
      violetMat
    );
    groundScar.rotation.x = Math.PI / 2;
    groundScar.position.set(0, 0.06, laneLength * 0.5);
    group.add(groundScar);

    // Center convergence blinding burst star on cut #0
    let burstStar: THREE.Mesh | null = null;
    if (cutIndex === 0) {
      burstStar = new THREE.Mesh(new THREE.OctahedronGeometry(0.85, 0), coreMat);
      burstStar.position.set(0, 1.2, laneLength * 0.5);
      group.add(burstStar);
    }

    this.scene.add(group);
    this.effects.push({
      group,
      age: 0,
      duration: 0.48,
      onUpdate: (t) => {
        const snap = Math.min(1, t * 5.5);
        const widthShrink = Math.max(0.08, 1 - Math.pow(t, 1.35) * 0.92);
        slashGroup.scale.set(widthShrink, 0.75 + snap * 0.55, 0.35 + snap * 0.7);

        if (burstStar) {
          burstStar.scale.setScalar(1 + t * 2.4);
          burstStar.rotation.y = t * 6;
        }

        const fade = t < 0.22 ? 1 : Math.max(0, 1 - (t - 0.22) / 0.78);
        inkMat.opacity = 0.96 * fade;
        violetMat.opacity = 0.95 * fade;
        coreMat.opacity = 1.0 * fade;
      },
    });
  }

  public clearAll(): void {
    for (let i = this.effects.length - 1; i >= 0; i--) {
      this.scene.remove(this.effects[i].group);
      this.disposeGroup(this.effects[i].group);
    }
    this.effects.length = 0;
  }

  public update(dt: number): void {
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const fx = this.effects[i];
      fx.age += dt;
      const t = Math.min(1, fx.age / fx.duration);
      fx.onUpdate(t, dt);

      if (fx.age >= fx.duration) {
        this.scene.remove(fx.group);
        this.disposeGroup(fx.group);
        this.effects.splice(i, 1);
      }
    }
  }

  private disposeGroup(group: THREE.Group): void {
    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    group.traverse((child) => {
      if (child instanceof THREE.Mesh || child instanceof THREE.Line) {
        if (!disposedGeos.has(child.geometry)) {
          disposedGeos.add(child.geometry);
          child.geometry.dispose();
        }
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of mats) {
          if (!disposedMats.has(m)) {
            disposedMats.add(m);
            m.dispose();
          }
        }
      }
    });
  }
}
