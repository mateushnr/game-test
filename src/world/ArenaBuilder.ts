import * as THREE from 'three';
import { ARENA_CONFIG } from '../data/arena';
import {
  addInkCreaseEdges,
  convertMaterialToToon,
  createCourtyardStoneTexture,
  createToonMaterial,
} from '../core/ToonMaterials';
import { loadArenaModel } from '../entities/ModelLoader';

export interface ArenaBuilderOptions {
  onArenaModelLoaded?: () => void;
}

/**
 * Mounts the Blender-crafted Ganryu Arena (`assets/models/arena.glb`) with:
 * - Playable 24m flat circular stone courtyard (Y = 0)
 * - Modeled Japanese Shrine, volumetric 3D Sakura Tree, and 4 instanced Stone Toro Lanterns
 * - Surrounding two-layer stylized fictional mountain range + valley basin
 * - Ultra-lightweight Bold Graphic nocturnal full moon & distant stars backdrop
 *
 * Keeps a minimal instant stone-floor placeholder visible during the brief async load.
 */
export class ArenaBuilder {
  public readonly group = new THREE.Group();

  private readonly fallbackGroup = new THREE.Group();
  private readonly glbGroup = new THREE.Group();
  private sakuraObject: THREE.Object3D | null = null;
  private sakuraBaseRotZ = 0;

  constructor(scene: THREE.Scene, opts?: ArenaBuilderOptions) {
    this.group.name = 'ArenaCourtyard';
    this.fallbackGroup.name = 'ArenaFallbackFloor';
    this.glbGroup.name = 'ArenaGlbRoot';

    this.buildInstantFallbackFloor();
    this.buildCourtyardInkRim();
    this.buildNocturnalSkyBackdrop();

    this.group.add(this.fallbackGroup);
    this.group.add(this.glbGroup);
    scene.add(this.group);

    this.loadBlenderArena(opts?.onArenaModelLoaded);
  }

  public update(elapsed: number): void {
    // Subtle organic night-breeze sway on the volumetric Sakura tree
    if (this.sakuraObject) {
      this.sakuraObject.rotation.z =
        this.sakuraBaseRotZ + Math.sin(elapsed * 1.15) * 0.0085 + Math.sin(elapsed * 2.4) * 0.003;
    }
  }

  private buildInstantFallbackFloor(): void {
    const { radius } = ARENA_CONFIG;
    const stoneTex = createCourtyardStoneTexture();
    const floorGeo = new THREE.CylinderGeometry(radius, radius + 0.12, 0.14, 64);
    const floorMat = createToonMaterial({
      color: 0xe9eef8,
      map: stoneTex,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.position.set(0, -0.07, 0);
    floor.receiveShadow = true;
    this.fallbackGroup.add(floor);
  }

  private buildCourtyardInkRim(): void {
    const { radius } = ARENA_CONFIG;
    const rimRingGeo = new THREE.RingGeometry(radius - 0.055, radius + 0.075, 64);
    rimRingGeo.rotateX(-Math.PI / 2);
    const rimRingMat = new THREE.MeshBasicMaterial({
      color: ARENA_CONFIG.palette.inkOutline,
      side: THREE.DoubleSide,
    });
    const rimRing = new THREE.Mesh(rimRingGeo, rimRingMat);
    rimRing.position.y = 0.004;
    this.group.add(rimRing);
  }

  /**
   * Stylized Bold Graphic full moon + subtle distant starfield above the fictional mountain skyline.
   * Zero lighting overhead (2 lightweight draw calls, fog-exempt).
   */
  private buildNocturnalSkyBackdrop(): void {
    const skyGroup = new THREE.Group();
    skyGroup.name = 'NocturnalSkyBackdrop';

    // Pale silver-blue full moon in upper North-West sky (aligned with LightingRig moonLight)
    const moonPos = new THREE.Vector3(-42, 46, -165);

    const moonDisk = new THREE.Mesh(
      new THREE.CircleGeometry(7.2, 32),
      new THREE.MeshBasicMaterial({
        color: 0xeaf2ff,
        fog: false,
        depthWrite: false,
      })
    );
    moonDisk.position.copy(moonPos);
    moonDisk.lookAt(0, 6, 0);
    skyGroup.add(moonDisk);

    // Subtle graphic ink ring + soft outer nocturnal halo around the moon
    const haloTex = this.createRadialGlowTexture(
      'rgba(182, 210, 255, 0.55)',
      'rgba(116, 152, 235, 0.16)',
      'rgba(16, 20, 35, 0)'
    );
    const moonHalo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: haloTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    );
    moonHalo.position.copy(moonPos);
    moonHalo.scale.set(42, 42, 1);
    skyGroup.add(moonHalo);

    // Lightweight starfield scattered across the upper hemisphere
    const starCount = 140;
    const positions = new Float32Array(starCount * 3);
    let seed = 9001;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < starCount; i++) {
      const theta = rand() * Math.PI * 2;
      const elev = 0.16 + rand() * 0.72; // above mountain silhouettes
      const dist = 195 + rand() * 45;
      positions[i * 3] = Math.cos(theta) * Math.cos(elev) * dist;
      positions[i * 3 + 1] = Math.sin(elev) * dist;
      positions[i * 3 + 2] = Math.sin(theta) * Math.cos(elev) * dist;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const starMat = new THREE.PointsMaterial({
      color: 0xd6e4ff,
      size: 1.45,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.72,
      fog: false,
      depthWrite: false,
    });
    const stars = new THREE.Points(starGeo, starMat);
    skyGroup.add(stars);

    this.group.add(skyGroup);
  }

  private createRadialGlowTexture(inner: string, mid: string, outer: string): THREE.CanvasTexture {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
    grad.addColorStop(0, inner);
    grad.addColorStop(0.42, mid);
    grad.addColorStop(1, outer);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private loadBlenderArena(onLoaded?: () => void): void {
    void loadArenaModel()
      .then((gltf) => {
        const arenaScene = gltf.scene.clone(true);

        // Cache converted toon materials by source material UUID so instanced lanterns share 1 material
        const convertedMaterials = new Map<string, THREE.MeshToonMaterial>();

        arenaScene.traverse((obj) => {
          if (obj.name.startsWith('Prop_SakuraTree')) {
            this.sakuraObject = obj;
            this.sakuraBaseRotZ = obj.rotation.z;
          }

          if (!(obj instanceof THREE.Mesh)) return;

          const name = obj.name;
          const hasVertexColors = Boolean(obj.geometry?.attributes?.color);
          const isMountainOrValley =
            name.includes('Mountains') || name.includes('ValleyFloor');
          const isFloorOrPlateau =
            name.includes('StoneFloor') || name.includes('GroundPlateau');
          const isCliff = name.includes('TerraceCliffs');
          const isSakura = name.includes('Sakura');
          const isLantern = name.includes('Lantern');
          const isArchitecture = name.includes('StoneCurb') || name.includes('StoneArchitecture');

          // Shadow roles optimized for 60 FPS (distant mountains never burn shadow-map budget)
          obj.castShadow = !isMountainOrValley && !isFloorOrPlateau && !isCliff;
          obj.receiveShadow = !isMountainOrValley && !isSakura;

          const convertOne = (srcMat: THREE.Material): THREE.MeshToonMaterial => {
            const cacheKey = `${srcMat.uuid}_${hasVertexColors ? 1 : 0}_${isSakura ? 1 : 0}_${isLantern ? 1 : 0}`;
            const cached = convertedMaterials.get(cacheKey);
            if (cached) return cached;

            const toon = convertMaterialToToon(srcMat, {
              vertexColors: hasVertexColors,
              side: isSakura ? THREE.DoubleSide : THREE.FrontSide,
              anisotropy: isFloorOrPlateau ? 8 : 4,
              emissive: isLantern ? 0xff9b38 : isSakura ? 0x5c233a : 0x000000,
              emissiveIntensity: isLantern ? 0.08 : isSakura ? 0.08 : 0,
            });
            convertedMaterials.set(cacheKey, toon);
            return toon;
          };

          if (Array.isArray(obj.material)) {
            obj.material = obj.material.map(convertOne);
          } else if (obj.material) {
            obj.material = convertOne(obj.material);
          }

          // Crisp Bold Graphic comic ink lines on stone curb & perimeter ruins
          if (isArchitecture) {
            addInkCreaseEdges(obj, 36);
          }
        });

        this.glbGroup.add(arenaScene);
        this.fallbackGroup.visible = false;
        onLoaded?.();
      })
      .catch((err) => {
        console.warn('[ArenaBuilder] Failed to load arena.glb, keeping fallback floor:', err);
      });
  }
}
