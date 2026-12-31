import * as THREE from 'three';
import { ARENA_CONFIG, PropAnchor } from '../data/arena';
import {
  addInkCreaseEdges,
  addInvertedHullOutline,
  createShojiTexture,
  createToonMaterial,
} from '../core/ToonMaterials';

interface AnimatedLantern {
  light: THREE.PointLight;
  baseIntensity: number;
  phase: number;
}

/**
 * Modular greybox arena props aligned with docs/art-references/arena/props/:
 * - Traditional Japanese Temple Shrine (North)
 * - Gnarled Sakura Tree (East)
 * - 4 Stone Toro Lanterns with warm animated point lights
 *
 * Each prop mounts inside its own named anchor Group so Stage 6 GLB assets
 * can swap directly into the exact coordinates.
 */
export class ArenaProps {
  public readonly group = new THREE.Group();
  public readonly greyboxGroup = new THREE.Group();
  public readonly lightsGroup = new THREE.Group();
  public readonly templeAnchor = new THREE.Group();
  public readonly sakuraAnchor = new THREE.Group();
  public readonly lanternAnchors: THREE.Group[] = [];

  private readonly animatedLanterns: AnimatedLantern[] = [];
  private readonly lanternHalos: Array<{ sprite: THREE.Sprite; baseScale: number; phase: number }> = [];
  private readonly sakuraCanopyClusters: Array<{ mesh: THREE.Object3D; basePos: THREE.Vector3; phase: number }> = [];

  constructor(scene: THREE.Scene) {
    this.group.name = 'ArenaProps';
    this.greyboxGroup.name = 'ArenaPropsGreybox';
    this.lightsGroup.name = 'ArenaPropLights';

    this.mountAnchor(this.templeAnchor, ARENA_CONFIG.anchors.temple);
    this.buildTempleGreybox(this.templeAnchor);
    this.greyboxGroup.add(this.templeAnchor);

    this.mountAnchor(this.sakuraAnchor, ARENA_CONFIG.anchors.sakura);
    this.buildSakuraTreeGreybox(this.sakuraAnchor);
    this.greyboxGroup.add(this.sakuraAnchor);

    ARENA_CONFIG.anchors.lanterns.forEach((anchorCfg, idx) => {
      const anchor = new THREE.Group();
      this.mountAnchor(anchor, anchorCfg);
      this.buildToroLanternGreybox(anchor);
      this.lanternAnchors.push(anchor);
      this.greyboxGroup.add(anchor);
      this.mountLanternDynamicLight(anchorCfg, idx);
    });

    this.mountShrineDynamicLight();

    this.group.add(this.greyboxGroup);
    this.group.add(this.lightsGroup);
    scene.add(this.group);
  }

  /**
   * Hides fallback greybox prop geometry once Blender's arena.glb mounts,
   * while keeping all warm animated lantern & shrine dynamic lights active.
   */
  public setGreyboxVisualsVisible(visible: boolean): void {
    this.greyboxGroup.visible = visible;
  }

  public update(elapsed: number): void {
    // Gentle organic flicker on the warm amber lantern lights & firebox glow halos
    for (const lantern of this.animatedLanterns) {
      const wave =
        Math.sin(elapsed * 5.2 + lantern.phase) * 0.06 +
        Math.sin(elapsed * 11.7 + lantern.phase * 1.9) * 0.035;
      lantern.light.intensity = lantern.baseIntensity * (1 + wave);
    }

    for (const halo of this.lanternHalos) {
      const pulse = 1 + Math.sin(elapsed * 4.8 + halo.phase) * 0.055;
      halo.sprite.scale.setScalar(halo.baseScale * pulse);
    }

    // Subtle night-breeze sway on the greybox sakura canopy (when fallback is visible)
    if (this.greyboxGroup.visible) {
      for (const c of this.sakuraCanopyClusters) {
        c.mesh.position.x = c.basePos.x + Math.sin(elapsed * 1.45 + c.phase) * 0.06;
        c.mesh.position.y = c.basePos.y + Math.cos(elapsed * 1.9 + c.phase) * 0.03;
      }
    }
  }

  private sharedWarmGlowTex: THREE.CanvasTexture | null = null;

  private getWarmGlowSpriteTexture(): THREE.CanvasTexture {
    if (this.sharedWarmGlowTex) return this.sharedWarmGlowTex;
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(255, 236, 175, 0.72)');
    grad.addColorStop(0.35, 'rgba(255, 170, 72, 0.34)');
    grad.addColorStop(1, 'rgba(255, 130, 30, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.sharedWarmGlowTex = tex;
    return tex;
  }

  private mountLanternDynamicLight(cfg: PropAnchor, index: number): void {
    const { palette } = ARENA_CONFIG;
    const baseIntensity = 24;
    const light = new THREE.PointLight(palette.lanternLight, baseIntensity, 16.5, 1.6);
    light.position.set(cfg.position.x, 2.18, cfg.position.z);
    this.lightsGroup.add(light);

    this.animatedLanterns.push({
      light,
      baseIntensity,
      phase: index * 1.73,
    });

    // Subtle warm nocturnal bloom halo centered on the lantern's shoji firebox
    const haloSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.getWarmGlowSpriteTexture(),
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    haloSprite.position.set(cfg.position.x, 2.15, cfg.position.z);
    const baseScale = 2.65;
    haloSprite.scale.setScalar(baseScale);
    this.lightsGroup.add(haloSprite);

    this.lanternHalos.push({
      sprite: haloSprite,
      baseScale,
      phase: index * 1.73,
    });
  }

  private mountShrineDynamicLight(): void {
    const shrineCfg = ARENA_CONFIG.anchors.temple;
    const shrineLight = new THREE.PointLight(0xffae52, 16, 13, 1.55);
    shrineLight.position.set(shrineCfg.position.x, 2.75, shrineCfg.position.z + 2.75);
    this.lightsGroup.add(shrineLight);
  }

  private mountAnchor(target: THREE.Group, cfg: PropAnchor): void {
    target.name = cfg.id;
    target.position.set(cfg.position.x, cfg.position.y, cfg.position.z);
    target.rotation.y = cfg.rotationY;
    target.scale.setScalar(cfg.scale);
  }

  private buildTempleGreybox(parent: THREE.Group): void {
    const { palette } = ARENA_CONFIG;
    const woodDarkMat = createToonMaterial({ color: palette.woodDark });
    const woodMidMat = createToonMaterial({ color: palette.woodMid });
    const roofMat = createToonMaterial({ color: palette.roofTile });
    const roofTrimMat = createToonMaterial({ color: 0x262e40 });
    const stoneMat = createToonMaterial({ color: palette.stoneCurb });
    const shojiMat = createToonMaterial({ color: 0xe6dac5, map: createShojiTexture(false) });
    const sanctuaryDarkMat = createToonMaterial({ color: 0x14121b });
    const ropeMat = createToonMaterial({ color: 0xd9b36c });
    const paperMat = createToonMaterial({ color: 0xf4f2eb });

    // Raised wooden verandah platform
    const deck = new THREE.Mesh(new THREE.BoxGeometry(8.8, 0.32, 5.4), woodMidMat);
    deck.position.set(0, 0.86, 0);
    deck.castShadow = true;
    deck.receiveShadow = true;
    addInkCreaseEdges(deck, 28);
    parent.add(deck);

    // Sub-floor stilts on stone footings
    const stiltXs = [-4.0, -2.0, 2.0, 4.0];
    const stiltZs = [-2.3, 2.3];
    for (const x of stiltXs) {
      for (const z of stiltZs) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.82, 0.26), woodDarkMat);
        post.position.set(x, 0.41, z);
        post.castShadow = true;
        addInkCreaseEdges(post, 30);
        parent.add(post);

        const pad = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 0.42), stoneMat);
        pad.position.set(x, 0.08, z);
        addInkCreaseEdges(pad, 30);
        parent.add(pad);
      }
    }

    // Front stone steps leading onto the courtyard
    for (let s = 0; s < 3; s++) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.26, 0.48), stoneMat);
      step.position.set(0, 0.13 + s * 0.24, 3.2 - s * 0.36);
      step.castShadow = true;
      step.receiveShadow = true;
      addInkCreaseEdges(step, 30);
      parent.add(step);
    }

    // Verandah wooden railings (left & right of stairs)
    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.12, 0.14), woodMidMat);
      rail.position.set(side * 2.9, 1.56, 2.55);
      addInkCreaseEdges(rail, 30);
      parent.add(rail);

      const lowerRail = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.1, 0.1), woodDarkMat);
      lowerRail.position.set(side * 2.9, 1.24, 2.55);
      parent.add(lowerRail);

      for (const px of [1.55, 2.9, 4.25]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.68, 0.16), woodDarkMat);
        post.position.set(side * px, 1.34, 2.55);
        addInkCreaseEdges(post, 30);
        parent.add(post);
      }
    }

    // Main shrine hall body & shoji screens
    const hallBody = new THREE.Mesh(new THREE.BoxGeometry(6.6, 3.1, 3.6), woodDarkMat);
    hallBody.position.set(0, 2.55, -0.3);
    hallBody.castShadow = true;
    hallBody.receiveShadow = true;
    addInkCreaseEdges(hallBody, 28);
    parent.add(hallBody);

    // Shoji lattice windows flanking the dark central sanctuary opening
    for (const side of [-1, 1]) {
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(1.75, 2.0), shojiMat);
      panel.position.set(side * 2.25, 2.45, 1.52);
      parent.add(panel);
    }

    // Dark interior sanctuary recess + wooden entrance pillars
    const opening = new THREE.Mesh(new THREE.BoxGeometry(2.35, 2.55, 0.4), sanctuaryDarkMat);
    opening.position.set(0, 2.32, 1.42);
    parent.add(opening);

    for (const side of [-1, 1]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.32, 3.25, 0.32), woodMidMat);
      pillar.position.set(side * 1.35, 2.62, 1.62);
      pillar.castShadow = true;
      addInkCreaseEdges(pillar, 30);
      parent.add(pillar);
    }

    // Shimenawa sacred braided rope + 2 white paper shide ornaments
    const ropeCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-1.25, 3.35, 1.8),
      new THREE.Vector3(0, 2.95, 1.84),
      new THREE.Vector3(1.25, 3.35, 1.8),
    ]);
    const ropeMesh = new THREE.Mesh(new THREE.TubeGeometry(ropeCurve, 14, 0.09, 6, false), ropeMat);
    addInvertedHullOutline(ropeMesh, 0.025, 'normal');
    parent.add(ropeMesh);

    for (const sx of [-0.62, 0.62]) {
      const shide = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.42, 0.04), paperMat);
      shide.position.set(sx, 2.88, 1.85);
      shide.rotation.z = sx < 0 ? 0.14 : -0.14;
      addInkCreaseEdges(shide, 30);
      parent.add(shide);
    }

    // Traditional curved overhanging irimoya-style roof (stylized layered pitches)
    const eaves = new THREE.Mesh(new THREE.BoxGeometry(10.6, 0.28, 6.8), roofTrimMat);
    eaves.position.set(0, 4.18, -0.05);
    eaves.castShadow = true;
    addInkCreaseEdges(eaves, 28);
    parent.add(eaves);

    // Lower flared hipped roof block
    const lowerRoofGeo = new THREE.CylinderGeometry(3.4, 6.8, 1.55, 4);
    lowerRoofGeo.rotateY(Math.PI / 4);
    lowerRoofGeo.scale(1.15, 1, 0.72);
    const lowerRoof = new THREE.Mesh(lowerRoofGeo, roofMat);
    lowerRoof.position.set(0, 5.05, -0.1);
    lowerRoof.castShadow = true;
    lowerRoof.receiveShadow = true;
    addInvertedHullOutline(lowerRoof, 0.022, 'scale');
    addInkCreaseEdges(lowerRoof, 24);
    parent.add(lowerRoof);

    // Upper gable ridge beam (mune) with upturned finials
    const ridge = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.48, 0.56), roofTrimMat);
    ridge.position.set(0, 6.0, -0.15);
    ridge.castShadow = true;
    addInkCreaseEdges(ridge, 28);
    parent.add(ridge);

    for (const side of [-1, 1]) {
      const finial = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.72, 0.52), roofTrimMat);
      finial.position.set(side * 3.15, 6.24, -0.15);
      finial.rotation.z = side * -0.22;
      addInkCreaseEdges(finial, 28);
      parent.add(finial);
    }

    // Front ornamental entrance gable canopy (karahafu)
    const frontGable = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.7, 0.9, 6, 1, false, 0, Math.PI), roofMat);
    frontGable.rotation.z = Math.PI / 2;
    frontGable.rotation.y = Math.PI / 2;
    frontGable.scale.set(1.2, 1.0, 0.78);
    frontGable.position.set(0, 4.35, 2.35);
    frontGable.castShadow = true;
    addInkCreaseEdges(frontGable, 24);
    parent.add(frontGable);
  }

  private buildSakuraTreeGreybox(parent: THREE.Group): void {
    const { palette } = ARENA_CONFIG;
    const barkMat = createToonMaterial({ color: palette.sakuraBark });
    const pinkMainMat = createToonMaterial({ color: palette.sakuraPinkMain });
    const pinkBrightMat = createToonMaterial({ color: palette.sakuraPinkBright });
    const pinkShadowMat = createToonMaterial({ color: palette.sakuraPinkShadow });

    // Gnarled curved trunk leaning gracefully inward toward the courtyard
    const trunkCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -0.1, 0),
      new THREE.Vector3(-0.35, 1.4, 0.1),
      new THREE.Vector3(-1.0, 3.1, 0.35),
      new THREE.Vector3(-2.1, 4.6, 0.6),
    ]);
    const trunkGeo = new THREE.TubeGeometry(trunkCurve, 14, 0.44, 7, false);
    // Taper trunk smoothly from roots to crown
    const pos = trunkGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const t = THREE.MathUtils.clamp(y / 4.8, 0, 1);
      const factor = THREE.MathUtils.lerp(1.25, 0.42, t);
      const center = trunkCurve.getPoint(t);
      pos.setX(i, center.x + (pos.getX(i) - center.x) * factor);
      pos.setZ(i, center.z + (pos.getZ(i) - center.z) * factor);
    }
    trunkGeo.computeVertexNormals();

    const trunk = new THREE.Mesh(trunkGeo, barkMat);
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    addInvertedHullOutline(trunk, 0.055, 'normal');
    parent.add(trunk);

    // Secondary spreading boughs
    const branches: Array<THREE.Vector3[]> = [
      [new THREE.Vector3(-0.85, 2.7, 0.25), new THREE.Vector3(-2.7, 3.5, 1.15), new THREE.Vector3(-4.0, 3.85, 1.4)],
      [new THREE.Vector3(-1.2, 3.4, 0.35), new THREE.Vector3(-0.2, 4.5, -1.1), new THREE.Vector3(0.8, 5.1, -1.7)],
      [new THREE.Vector3(-1.6, 4.0, 0.45), new THREE.Vector3(-3.3, 5.2, -0.6), new THREE.Vector3(-4.4, 5.6, -0.9)],
    ];

    for (const pts of branches) {
      const bCurve = new THREE.CatmullRomCurve3(pts);
      const bMesh = new THREE.Mesh(new THREE.TubeGeometry(bCurve, 8, 0.16, 6, false), barkMat);
      bMesh.castShadow = true;
      addInvertedHullOutline(bMesh, 0.038, 'normal');
      parent.add(bMesh);
    }

    // Layered Bold Graphic pink sakura blossom clusters
    const clusters: Array<{ pos: [number, number, number]; scale: [number, number, number]; mat: THREE.Material }> = [
      { pos: [-2.4, 5.2, 0.5], scale: [2.2, 1.25, 2.0], mat: pinkMainMat },
      { pos: [-4.1, 4.3, 1.45], scale: [1.9, 1.05, 1.75], mat: pinkBrightMat },
      { pos: [-4.4, 5.7, -0.75], scale: [2.1, 1.15, 1.85], mat: pinkBrightMat },
      { pos: [-0.8, 5.6, -0.4], scale: [2.3, 1.35, 2.1], mat: pinkMainMat },
      { pos: [0.85, 5.2, -1.55], scale: [1.85, 1.1, 1.65], mat: pinkShadowMat },
      { pos: [-2.8, 3.6, 1.9], scale: [1.45, 0.85, 1.35], mat: pinkShadowMat },
      { pos: [-2.1, 6.2, -0.1], scale: [1.75, 1.0, 1.6], mat: pinkBrightMat },
      { pos: [0.4, 4.5, 0.9], scale: [1.55, 0.9, 1.45], mat: pinkShadowMat },
    ];

    clusters.forEach((c, idx) => {
      const geo = new THREE.IcosahedronGeometry(1, 1);
      const mesh = new THREE.Mesh(geo, c.mat);
      mesh.position.set(c.pos[0], c.pos[1], c.pos[2]);
      mesh.scale.set(c.scale[0], c.scale[1], c.scale[2]);
      mesh.rotation.set(idx * 0.4, idx * 0.9, idx * 0.25);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      addInvertedHullOutline(mesh, 0.055, 'normal');
      parent.add(mesh);

      this.sakuraCanopyClusters.push({
        mesh,
        basePos: mesh.position.clone(),
        phase: idx * 1.15,
      });
    });
  }

  private buildToroLanternGreybox(parent: THREE.Group): void {
    const stoneMat = createToonMaterial({ color: 0x767f94 });
    const stoneDarkMat = createToonMaterial({ color: 0x596275 });
    const glowingShoji = createShojiTexture(true);
    const fireboxMat = new THREE.MeshBasicMaterial({
      color: 0xffdf9a,
      map: glowingShoji,
    });

    // Stepped stone pedestal base
    const base1 = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.26, 1.36), stoneDarkMat);
    base1.position.y = 0.13;
    base1.castShadow = true;
    base1.receiveShadow = true;
    addInkCreaseEdges(base1, 30);
    parent.add(base1);

    const base2 = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.22, 1.06), stoneMat);
    base2.position.y = 0.37;
    base2.castShadow = true;
    addInkCreaseEdges(base2, 30);
    parent.add(base2);

    // Tapered central pillar
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.46, 1.15, 4), stoneMat);
    pillar.rotation.y = Math.PI / 4;
    pillar.position.y = 1.02;
    pillar.castShadow = true;
    addInkCreaseEdges(pillar, 28);
    parent.add(pillar);

    // Firebox stone ledge
    const ledge = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.22, 1.12), stoneDarkMat);
    ledge.position.y = 1.68;
    ledge.castShadow = true;
    addInkCreaseEdges(ledge, 30);
    parent.add(ledge);

    // Glowing amber paper firebox
    const firebox = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.78, 0.78), fireboxMat);
    firebox.position.y = 2.18;
    addInkCreaseEdges(firebox, 30);
    parent.add(firebox);

    // Overhanging stone pagoda roof cap (kasa)
    const cap = new THREE.Mesh(new THREE.ConeGeometry(1.08, 0.56, 4), stoneMat);
    cap.rotation.y = Math.PI / 4;
    cap.position.y = 2.82;
    cap.castShadow = true;
    addInvertedHullOutline(cap, 0.04, 'scale');
    addInkCreaseEdges(cap, 24);
    parent.add(cap);

    // Lotus bud finial (hoju)
    const finial = new THREE.OctahedronGeometry(0.22, 0);
    const finialMesh = new THREE.Mesh(finial, stoneDarkMat);
    finialMesh.position.y = 3.24;
    finialMesh.scale.set(0.9, 1.25, 0.9);
    addInvertedHullOutline(finialMesh, 0.035, 'normal');
    parent.add(finialMesh);
  }
}
