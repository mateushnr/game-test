import * as THREE from 'three';
import { HitboxSpec } from '../data/duelistProfiles';

export type SlashVfxTheme = 'wind' | 'fire' | 'water' | 'dual';

interface TransientSlash {
  group: THREE.Group;
  age: number;
  duration: number;
  onUpdate: (t: number, dt: number) => void;
}

interface SlashSpark {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  vel: THREE.Vector3;
  rotSpeed: THREE.Vector3;
  baseScale: number;
  baseOpacity: number;
  kind: 'petal' | 'ember' | 'droplet';
  phase: number;
}

const SLASH_ARC_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * Subtle directional air-wave slash shader:
 * - vUv.x: 0.0 -> 1.0 along the swing travel direction
 * - vUv.y: 0.0 (inner fade) -> 1.0 (outer cutting edge)
 * - uTheme: 0 = Sasaki Wind, 1 = Musashi Fire, 2 = Musashi Water
 */
const SLASH_ARC_FRAG = /* glsl */ `
  uniform float uProgress;
  uniform float uTheme;
  uniform float uOpacity;
  uniform vec3 uPrimaryColor;
  uniform vec3 uSecondaryColor;
  uniform vec3 uCoreColor;

  varying vec2 vUv;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    float u = clamp(vUv.x, 0.0, 1.0);
    float v = clamp(vUv.y, 0.0, 1.0);

    // Directional sweep wipe: leading edge zips along the arc, trailing tail dissolves gracefully behind
    float headPos = min(1.22, uProgress * 2.55);
    float tailPos = max(0.0, (uProgress - 0.14) * 1.28);
    float headMask = 1.0 - smoothstep(headPos - 0.24, headPos, u);
    float tailMask = smoothstep(tailPos - 0.34, tailPos + 0.06, u);
    float arcEnv = sin(u * 3.14159265);
    float sweep = headMask * tailMask * pow(max(0.0, arcEnv), 0.55);

    // Feather inner and outer edges so it reads as an airy brushstroke rather than a hard wedge
    float innerFeather = smoothstep(0.02, 0.68, v);
    float outerFeather = smoothstep(1.0, 0.90, v);
    float razorEdge = smoothstep(0.76, 0.96, v);

    float alpha = sweep * innerFeather * outerFeather;
    vec3 col = mix(uSecondaryColor, uPrimaryColor, smoothstep(0.08, 0.78, v));

    if (uTheme < 0.5) {
      // --- SASAKI KOJIROU: Delicate moonlit wind filaments ---
      float streakA = sin(v * 24.0 - u * 10.0 + uProgress * 8.0) * 0.5 + 0.5;
      float streakB = sin(v * 42.0 + u * 15.0) * 0.5 + 0.5;
      float airMask = mix(0.38, 1.0, smoothstep(0.30, 0.88, streakA * 0.65 + streakB * 0.35));
      alpha *= airMask;
      col = mix(col, uCoreColor, razorEdge * 0.90 + streakB * 0.16);
    } else if (uTheme < 1.5) {
      // --- MIYAMOTO MUSASHI (Fire Katana): Flickering flame-ink wisps ---
      float n = noise(vec2(u * 10.0 - uProgress * 5.0, v * 6.0));
      float n2 = noise(vec2(u * 20.0 - uProgress * 9.0, v * 12.0));
      float flameInner = smoothstep(0.10 + n * 0.34, 0.84, v);
      alpha = sweep * flameInner * outerFeather;
      col = mix(uSecondaryColor, uPrimaryColor, clamp(v * 0.9 + n * 0.25, 0.0, 1.0));
      col = mix(col, uCoreColor, clamp(razorEdge * 0.92 + smoothstep(0.68, 1.0, n2) * 0.28, 0.0, 1.0));
    } else {
      // --- MIYAMOTO MUSASHI (Water Katana): Flowing cerulean wave crest ---
      float wave = sin(u * 16.0 - uProgress * 9.0 + v * 6.5) * 0.5 + 0.5;
      float nW = noise(vec2(u * 9.0 - uProgress * 4.0, v * 7.5 + wave * 0.5));
      alpha *= mix(0.52, 1.0, smoothstep(0.22, 0.86, wave * 0.55 + nW * 0.45));
      float foam = smoothstep(0.68, 0.95, v + (nW - 0.5) * 0.22);
      col = mix(col, uCoreColor, clamp(razorEdge * 0.78 + foam * 0.52, 0.0, 1.0));
    }

    float fadeOut = 1.0 - smoothstep(0.58, 1.0, uProgress);
    float finalAlpha = clamp(alpha * uOpacity * fadeOut, 0.0, 0.68);
    if (finalAlpha < 0.008) discard;
    gl_FragColor = vec4(col, finalAlpha);
  }
`;

/**
 * Subtle, refined outer reach slash air-waves & elemental wake accents that harmonize with
 * the physical 3D blade trails (BladeTrailVfx) without turning attacks into bulky hitbox wedges:
 * - Sasaki Kojirou: whisper-light silver/lavender wind filaments + swept sakura petals
 * - Miyamoto Musashi: slender fire-ink wisps & embers (Right katana), flowing cerulean water
 *   brushstrokes & droplets (Left katana), or crossed Fire + Water arcs (Hit 3 / Fifth Form)
 */
export class SwordSlashVfx {
  private readonly scene: THREE.Scene;
  private readonly slashes: TransientSlash[] = [];

  // Shared lightweight particle geometries
  private readonly petalGeo: THREE.ShapeGeometry;
  private readonly emberGeo: THREE.OctahedronGeometry;
  private readonly dropletGeo: THREE.OctahedronGeometry;

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    const petalShape = new THREE.Shape();
    petalShape.moveTo(0, 0.064);
    petalShape.quadraticCurveTo(0.044, 0.02, 0.028, -0.048);
    petalShape.lineTo(0, -0.032);
    petalShape.lineTo(-0.028, -0.048);
    petalShape.quadraticCurveTo(-0.044, 0.02, 0, 0.064);
    this.petalGeo = new THREE.ShapeGeometry(petalShape);

    this.emberGeo = new THREE.OctahedronGeometry(0.03, 0);
    this.dropletGeo = new THREE.OctahedronGeometry(0.032, 0);
  }

  public spawnSlash(params: {
    origin: THREE.Vector3;
    facingAngle: number;
    hitbox: HitboxSpec;
    swingDir: -1 | 0 | 1;
    color: number;
    coreColor: number;
    theme?: SlashVfxTheme;
    isEcho?: boolean;
    height?: number;
  }): void {
    const y = params.height ?? 1.08;
    const isEcho = params.isEcho ?? false;
    const theme: SlashVfxTheme = params.theme ?? 'wind';

    if (params.hitbox.shape === 'rect') {
      this.spawnLinearThrust(
        params.origin,
        params.facingAngle,
        params.hitbox.range,
        params.hitbox.width,
        params.hitbox.forwardOffset ?? 0,
        theme === 'dual' ? 'wind' : theme,
        y,
        isEcho
      );
      return;
    }

    if (params.swingDir === 0 || theme === 'dual') {
      // Musashi Hit 3 & Fifth Form dual X-slash: subtle Fire (right) + Water (left) crossed arcs!
      this.spawnSubtleArcWave(
        params.origin,
        params.facingAngle,
        params.hitbox.range,
        params.hitbox.angleDeg,
        1,
        'fire',
        y + 0.06,
        isEcho,
        0.32
      );
      this.spawnSubtleArcWave(
        params.origin,
        params.facingAngle,
        params.hitbox.range * 0.95,
        params.hitbox.angleDeg,
        -1,
        'water',
        y - 0.05,
        isEcho,
        -0.32
      );
      return;
    }

    this.spawnSubtleArcWave(
      params.origin,
      params.facingAngle,
      params.hitbox.range,
      params.hitbox.angleDeg,
      params.swingDir,
      theme,
      y,
      isEcho,
      params.swingDir * 0.22
    );
  }

  /**
   * Builds a sleek, airy moonlit wind-crescent mesh with subtle sakura petals for Kojirou's Tsubame Kaze.
   */
  public createWindSlashMesh(
    width: number,
    color: number,
    coreColor: number
  ): THREE.Group {
    const group = new THREE.Group();

    // Subtle translucent outer wind body (much sleeker than a solid opaque boomerang)
    const outerGeo = this.createCrescentGeometry(width * 0.5, width * 0.16, Math.PI * 0.64, 18, 1);
    const windMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const windMesh = new THREE.Mesh(outerGeo, windMat);
    group.add(windMesh);

    // Secondary thinner slipstream ribbon trailing slightly behind
    const wakeGeo = this.createCrescentGeometry(width * 0.44, width * 0.075, Math.PI * 0.52, 14, 1);
    const wakeMat = new THREE.MeshBasicMaterial({
      color: 0xd8d2ff,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const wakeMesh = new THREE.Mesh(wakeGeo, wakeMat);
    wakeMesh.position.set(0, -0.015, -0.14);
    group.add(wakeMesh);

    // Razor silver-white leading cutting filament
    const coreGeo = this.createCrescentGeometry(width * 0.5, width * 0.055, Math.PI * 0.58, 16, 1);
    const coreMat = new THREE.MeshBasicMaterial({
      color: coreColor,
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    coreMesh.position.set(0, 0.018, 0.03);
    group.add(coreMesh);

    // 3 tiny sakura petals riding in the wind wave's slipstream
    const petalColors = [0xffc4db, 0xffdde9, 0xf3a3c4];
    for (let i = 0; i < 3; i++) {
      const pMat = new THREE.MeshBasicMaterial({
        color: petalColors[i],
        transparent: true,
        opacity: 0.8,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const petal = new THREE.Mesh(this.petalGeo.clone(), pMat);
      const offsetX = (i - 1) * width * 0.24;
      const offsetZ = -0.14 - Math.abs(i - 1) * 0.14;
      petal.position.set(offsetX, 0.04 + (i % 2) * 0.05, offsetZ);
      petal.rotation.set(0.5 + i * 0.7, i * 1.1, 0.4 * (i - 1));
      petal.scale.setScalar(0.82);
      group.add(petal);
    }

    group.rotation.z = 0.12;
    return group;
  }

  public disposeGroup(group: THREE.Group): void {
    const sharedGeos = new Set<THREE.BufferGeometry>([
      this.petalGeo,
      this.emberGeo,
      this.dropletGeo,
    ]);
    group.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        if (!sharedGeos.has(child.geometry)) {
          child.geometry.dispose();
        }
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => m.dispose());
        } else {
          child.material.dispose();
        }
      }
    });
  }

  public clearAll(): void {
    for (let i = this.slashes.length - 1; i >= 0; i--) {
      this.scene.remove(this.slashes[i].group);
      this.disposeGroup(this.slashes[i].group);
    }
    this.slashes.length = 0;
  }

  public update(dt: number): void {
    if (dt <= 0) return;
    for (let i = this.slashes.length - 1; i >= 0; i--) {
      const fx = this.slashes[i];
      fx.age += dt;
      const t = Math.min(1, fx.age / fx.duration);
      fx.onUpdate(t, dt);

      if (fx.age >= fx.duration) {
        this.scene.remove(fx.group);
        this.disposeGroup(fx.group);
        this.slashes.splice(i, 1);
      }
    }
  }

  private spawnSubtleArcWave(
    origin: THREE.Vector3,
    facingAngle: number,
    range: number,
    angleDeg: number,
    swingDir: -1 | 1,
    theme: 'wind' | 'fire' | 'water',
    y: number,
    isEcho: boolean,
    tiltZ: number
  ): void {
    const group = new THREE.Group();
    group.position.set(origin.x, y, origin.z);
    group.rotation.y = facingAngle;

    const pivot = new THREE.Group();
    pivot.rotation.z = tiltZ;
    group.add(pivot);

    const palette = this.getThemePalette(theme);
    // Keep visual radius subtly inside the hitbox edge and razor-thin so attacks never look like giant cones
    const arcRad = THREE.MathUtils.degToRad(angleDeg * 0.92);
    const outerR = range * (isEcho ? 0.94 : 0.91);
    const maxThickness = THREE.MathUtils.clamp(range * (isEcho ? 0.095 : 0.125), 0.24, 0.44);

    // Primary shader-driven brushstroke crescent
    const mainMat = new THREE.ShaderMaterial({
      vertexShader: SLASH_ARC_VERT,
      fragmentShader: SLASH_ARC_FRAG,
      uniforms: {
        uProgress: { value: 0 },
        uTheme: { value: palette.themeId },
        uOpacity: { value: isEcho ? palette.opacity * 0.68 : palette.opacity },
        uPrimaryColor: { value: new THREE.Color(palette.primary) },
        uSecondaryColor: { value: new THREE.Color(palette.secondary) },
        uCoreColor: { value: new THREE.Color(palette.core) },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mainMesh = new THREE.Mesh(
      this.createCrescentGeometry(outerR, maxThickness, arcRad, 26, swingDir),
      mainMat
    );
    mainMesh.renderOrder = 5;
    pivot.add(mainMesh);

    // Second ultra-thin whisper wind/elemental hairline offset slightly inward for layered elegance
    const secondaryMat = new THREE.ShaderMaterial({
      vertexShader: SLASH_ARC_VERT,
      fragmentShader: SLASH_ARC_FRAG,
      uniforms: {
        uProgress: { value: 0 },
        uTheme: { value: palette.themeId },
        uOpacity: { value: (isEcho ? 0.22 : 0.30) },
        uPrimaryColor: { value: new THREE.Color(palette.core) },
        uSecondaryColor: { value: new THREE.Color(palette.primary) },
        uCoreColor: { value: new THREE.Color(0xffffff) },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const secondaryMesh = new THREE.Mesh(
      this.createCrescentGeometry(outerR * 0.84, maxThickness * 0.38, arcRad * 0.82, 20, swingDir),
      secondaryMat
    );
    secondaryMesh.position.y = 0.03;
    secondaryMesh.renderOrder = 5;
    pivot.add(secondaryMesh);

    // Spawn a restrained handful of themed wake particles along the outer arc
    const sparks = this.spawnArcSparks(pivot, outerR * 0.94, arcRad, swingDir, theme, isEcho);

    const startSweep = -swingDir * 0.14;
    const endSweep = swingDir * 0.12;
    pivot.rotation.y = startSweep;

    this.scene.add(group);
    const duration = theme === 'wind' ? (isEcho ? 0.28 : 0.34) : isEcho ? 0.26 : 0.28;

    this.slashes.push({
      group,
      age: 0,
      duration,
      onUpdate: (t, dt) => {
        const ease = 1 - Math.pow(1 - t, 2.6);
        pivot.rotation.y = THREE.MathUtils.lerp(startSweep, endSweep, ease);
        const s = 0.95 + ease * 0.09;
        pivot.scale.set(s, 1, s);

        mainMat.uniforms.uProgress.value = t;
        secondaryMat.uniforms.uProgress.value = Math.min(1, t * 1.12);

        this.updateSparks(sparks, t, dt);
      },
    });
  }

  private spawnLinearThrust(
    origin: THREE.Vector3,
    facingAngle: number,
    range: number,
    width: number,
    offset: number,
    theme: 'wind' | 'fire' | 'water',
    y: number,
    isEcho: boolean
  ): void {
    const group = new THREE.Group();
    group.position.set(origin.x, y, origin.z);
    group.rotation.y = facingAngle;

    const palette = this.getThemePalette(theme);
    const visualRange = range * 0.94;
    const sleekWidth = width * 0.42;

    // Slender, airy wind-lance silhouette instead of a wide opaque diamond wedge
    const makeNeedleGeo = (w: number, len: number) => {
      const shape = new THREE.Shape();
      shape.moveTo(0, 0);
      shape.lineTo(w * 0.5, len * 0.16);
      shape.lineTo(w * 0.18, len * 0.62);
      shape.lineTo(0, len);
      shape.lineTo(-w * 0.18, len * 0.62);
      shape.lineTo(-w * 0.5, len * 0.16);
      shape.closePath();
      const geo = new THREE.ShapeGeometry(shape);
      geo.rotateX(Math.PI / 2);
      geo.translate(0, 0, offset);
      return geo;
    };

    const mainMat = new THREE.MeshBasicMaterial({
      color: palette.primary,
      transparent: true,
      opacity: isEcho ? 0.28 : 0.40,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mainMesh = new THREE.Mesh(makeNeedleGeo(sleekWidth, visualRange), mainMat);
    mainMesh.renderOrder = 5;
    group.add(mainMesh);

    // Crisp razor silver-white center wind filament
    const coreMat = new THREE.MeshBasicMaterial({
      color: palette.core,
      transparent: true,
      opacity: isEcho ? 0.45 : 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const coreMesh = new THREE.Mesh(makeNeedleGeo(sleekWidth * 0.34, visualRange * 0.98), coreMat);
    coreMesh.position.y = 0.02;
    coreMesh.renderOrder = 6;
    group.add(coreMesh);

    // Two subtle parallel slipstream wisps flanking the thrust axis
    const wispMat = new THREE.MeshBasicMaterial({
      color: palette.core,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const wisps: THREE.Mesh[] = [];
    for (const side of [-1, 1]) {
      const wisp = new THREE.Mesh(new THREE.PlaneGeometry(0.032, visualRange * 0.76), wispMat);
      wisp.rotation.x = Math.PI / 2;
      wisp.position.set(side * sleekWidth * 0.68, 0.015 * side, offset + visualRange * 0.46);
      wisp.renderOrder = 5;
      group.add(wisp);
      wisps.push(wisp);
    }

    // Swept sakura petals along Kojirou's wind thrust
    const sparks: SlashSpark[] = [];
    const sparkCount = isEcho ? 3 : 6;
    for (let i = 0; i < sparkCount; i++) {
      const along = offset + (0.25 + (i / sparkCount) * 0.7) * visualRange;
      const side = (i % 2 === 0 ? 1 : -1) * (0.12 + Math.random() * 0.28);
      const spark = this.createSparkMesh(
        theme,
        new THREE.Vector3(side, (Math.random() - 0.5) * 0.16, along),
        new THREE.Vector3(side * 1.4, 0.25 + Math.random() * 0.4, 2.2 + Math.random() * 1.6)
      );
      group.add(spark.mesh);
      sparks.push(spark);
    }

    this.scene.add(group);
    this.slashes.push({
      group,
      age: 0,
      duration: 0.34,
      onUpdate: (t, dt) => {
        const stretch = 0.52 + (1 - Math.pow(1 - Math.min(1, t * 2.8), 3)) * 0.52;
        const shrinkX = Math.max(0.18, 1 - t * 0.72);
        mainMesh.scale.set(shrinkX, 1, stretch);
        coreMesh.scale.set(shrinkX, 1, stretch);

        for (let i = 0; i < wisps.length; i++) {
          const dir = i === 0 ? -1 : 1;
          wisps[i].position.x = dir * (sleekWidth * 0.62 + t * 0.28);
          wisps[i].scale.set(1 - t * 0.5, stretch, 1);
        }

        const fade = t < 0.25 ? 1 : Math.max(0, 1 - (t - 0.25) / 0.75);
        mainMat.opacity = (isEcho ? 0.28 : 0.40) * fade;
        coreMat.opacity = (isEcho ? 0.45 : 0.72) * fade;
        wispMat.opacity = 0.34 * fade;
        this.updateSparks(sparks, t, dt);
      },
    });
  }

  private spawnArcSparks(
    parent: THREE.Group,
    radius: number,
    arcRad: number,
    swingDir: -1 | 1,
    theme: 'wind' | 'fire' | 'water',
    isEcho: boolean
  ): SlashSpark[] {
    const sparks: SlashSpark[] = [];
    const count = isEcho ? 3 : theme === 'wind' ? 7 : 5;
    const half = arcRad * 0.48;

    for (let i = 0; i < count; i++) {
      const frac = (i + 0.35 + Math.random() * 0.3) / count;
      const angle = -half + frac * arcRad;
      const r = radius * (0.86 + Math.random() * 0.18);
      const px = Math.sin(angle) * r;
      const pz = Math.cos(angle) * r;
      const py = (Math.random() - 0.5) * 0.18;

      // Tangential swing direction + slight outward drift
      const tanX = Math.cos(angle) * swingDir;
      const tanZ = -Math.sin(angle) * swingDir;
      const outX = Math.sin(angle);
      const outZ = Math.cos(angle);

      const vel = new THREE.Vector3(
        tanX * (1.4 + Math.random() * 1.1) + outX * (0.5 + Math.random() * 0.6),
        theme === 'fire' ? 0.7 + Math.random() * 0.8 : 0.25 + Math.random() * 0.55,
        tanZ * (1.4 + Math.random() * 1.1) + outZ * (0.5 + Math.random() * 0.6)
      );

      const spark = this.createSparkMesh(theme, new THREE.Vector3(px, py, pz), vel);
      parent.add(spark.mesh);
      sparks.push(spark);
    }

    return sparks;
  }

  private createSparkMesh(
    theme: 'wind' | 'fire' | 'water',
    pos: THREE.Vector3,
    vel: THREE.Vector3
  ): SlashSpark {
    if (theme === 'wind') {
      const palette = [0xffc4db, 0xffdde9, 0xf3a3c4, 0xeee8ff];
      const mat = new THREE.MeshBasicMaterial({
        color: palette[Math.floor(Math.random() * palette.length)],
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.petalGeo, mat);
      mesh.position.copy(pos);
      mesh.rotation.set(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28);
      const baseScale = 0.8 + Math.random() * 0.55;
      mesh.scale.setScalar(baseScale);
      mesh.renderOrder = 7;
      return {
        mesh,
        material: mat,
        vel,
        rotSpeed: new THREE.Vector3(
          (Math.random() - 0.5) * 7,
          (Math.random() - 0.5) * 6,
          (Math.random() - 0.5) * 7
        ),
        baseScale,
        baseOpacity: 0.78,
        kind: 'petal',
        phase: Math.random() * Math.PI * 2,
      };
    }

    if (theme === 'fire') {
      const palette = [0xffe48f, 0xff7b3a, 0xff4b3e];
      const mat = new THREE.MeshBasicMaterial({
        color: palette[Math.floor(Math.random() * palette.length)],
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.emberGeo, mat);
      mesh.position.copy(pos);
      const baseScale = 0.65 + Math.random() * 0.6;
      mesh.scale.set(baseScale * 0.7, baseScale * 1.45, baseScale * 0.7);
      mesh.renderOrder = 7;
      return {
        mesh,
        material: mat,
        vel,
        rotSpeed: new THREE.Vector3(4, 6, 4),
        baseScale,
        baseOpacity: 0.82,
        kind: 'ember',
        phase: Math.random() * Math.PI * 2,
      };
    }

    const palette = [0xe8fbff, 0x7dd3fc, 0x38bdf8];
    const mat = new THREE.MeshBasicMaterial({
      color: palette[Math.floor(Math.random() * palette.length)],
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.dropletGeo, mat);
    mesh.position.copy(pos);
    const baseScale = 0.62 + Math.random() * 0.58;
    mesh.scale.set(baseScale * 0.85, baseScale * 1.15, baseScale * 0.85);
    mesh.renderOrder = 7;
    return {
      mesh,
      material: mat,
      vel,
      rotSpeed: new THREE.Vector3(3, 4, 3),
      baseScale,
      baseOpacity: 0.72,
      kind: 'droplet',
      phase: Math.random() * Math.PI * 2,
    };
  }

  private updateSparks(sparks: SlashSpark[], t: number, dt: number): void {
    const fade = t < 0.4 ? 1 : Math.max(0, 1 - (t - 0.4) / 0.6);
    for (let i = 0; i < sparks.length; i++) {
      const s = sparks[i];
      if (s.kind === 'petal') {
        s.vel.y -= 0.95 * dt;
        s.vel.multiplyScalar(Math.exp(-2.2 * dt));
        s.mesh.position.addScaledVector(s.vel, dt);
        s.mesh.rotation.x += s.rotSpeed.x * dt;
        s.mesh.rotation.y += s.rotSpeed.y * dt;
        s.mesh.rotation.z += s.rotSpeed.z * dt;
        s.material.opacity = s.baseOpacity * fade;
      } else if (s.kind === 'ember') {
        s.vel.y += 1.4 * dt;
        s.vel.multiplyScalar(Math.exp(-3.4 * dt));
        s.mesh.position.addScaledVector(s.vel, dt);
        const sc = s.baseScale * (1 - t * 0.65);
        s.mesh.scale.set(sc * 0.7, sc * 1.45, sc * 0.7);
        s.material.opacity = s.baseOpacity * (1 - t * t);
      } else {
        s.vel.y -= 3.8 * dt;
        s.vel.multiplyScalar(Math.exp(-2.4 * dt));
        s.mesh.position.addScaledVector(s.vel, dt);
        s.mesh.scale.setScalar(s.baseScale * (1 - t * 0.55));
        s.material.opacity = s.baseOpacity * fade;
      }
    }
  }

  private getThemePalette(theme: 'wind' | 'fire' | 'water'): {
    themeId: number;
    primary: number;
    secondary: number;
    core: number;
    opacity: number;
  } {
    if (theme === 'fire') {
      return {
        themeId: 1.0,
        primary: 0xff5232,
        secondary: 0x7d141d,
        core: 0xffe48f,
        opacity: 0.48,
      };
    }
    if (theme === 'water') {
      return {
        themeId: 2.0,
        primary: 0x38bdf8,
        secondary: 0x1d4ed8,
        core: 0xe8fbff,
        opacity: 0.44,
      };
    }
    // Sasaki Kojirou: delicate moonlit silver-lavender breeze
    return {
      themeId: 0.0,
      primary: 0xb4a7f8,
      secondary: 0x6f5fd6,
      core: 0xf4f7ff,
      opacity: 0.40,
    };
  }

  /**
   * Builds a tapered crescent ribbon with directional UVs (u=0 -> u=1 along swingDir, v=0 inner -> v=1 outer).
   */
  private createCrescentGeometry(
    outerRadius: number,
    maxThickness: number,
    arcSpanRad: number,
    segments: number,
    swingDir: -1 | 1
  ): THREE.BufferGeometry {
    const half = arcSpanRad * 0.5;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i <= segments; i++) {
      const u = i / segments;
      // Order vertices along the true swing travel direction so shader wipe sweeps naturally
      const a = swingDir >= 0 ? -half + u * arcSpanRad : half - u * arcSpanRad;
      const sinA = Math.sin(a);
      const cosA = Math.cos(a);

      // Taper both ends smoothly into razor brushstroke tips
      const taper = Math.sin(u * Math.PI);
      const thickness = maxThickness * Math.pow(taper, 0.85);
      const rOut = outerRadius;
      const rIn = Math.max(0.2, outerRadius - thickness);

      positions.push(sinA * rIn, 0, cosA * rIn);
      positions.push(sinA * rOut, 0, cosA * rOut);

      uvs.push(u, 0);
      uvs.push(u, 1);

      if (i < segments) {
        const base = i * 2;
        indices.push(base, base + 1, base + 2);
        indices.push(base + 1, base + 3, base + 2);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }
}
