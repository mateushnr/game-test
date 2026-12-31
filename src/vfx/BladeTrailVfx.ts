import * as THREE from 'three';
import { WeaponBladeElement } from '../data/duelistModels';

export interface BladeAnchorPair {
  id: string;
  hand: 'right' | 'left';
  element: WeaponBladeElement;
  base: THREE.Object3D;
  tip: THREE.Object3D;
}

export interface BladeTrailUpdateContext {
  /** Which hand(s) are actively emitting a blade trail this frame ('none' = fade out cleanly) */
  activeHands: 'none' | 'right' | 'left' | 'both';
  /** Subtle intensity multiplier (0.0 .. 1.35; 1.0 = normal combo, 1.25 = skill/NP) */
  intensity: number;
  /** Optional subtle particle emission rate boost (1.0 = normal) */
  particleScale?: number;
}

interface TrailSample {
  base: THREE.Vector3;
  tip: THREE.Vector3;
  age: number;
  maxLife: number;
}

interface BladeRibbonState {
  anchor: BladeAnchorPair;
  samples: TrailSample[];
  mesh: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  material: THREE.ShaderMaterial;
  positions: Float32Array;
  uvs: Float32Array;
  lastTipPos: THREE.Vector3;
  hasLastTip: boolean;
  particleAccum: number;
  intensitySmooth: number;
}

interface BladeParticle {
  kind: 'petal' | 'wind_wisp' | 'ember' | 'droplet';
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rotSpeed: THREE.Vector3;
  age: number;
  maxLife: number;
  baseScale: number;
  baseOpacity: number;
  phase: number;
}

const MAX_SAMPLES = 18;
const SUBDIVISIONS = 3;
const MAX_RIBBON_COLS = (MAX_SAMPLES - 1) * SUBDIVISIONS + 1;
const MAX_RIBBON_VERTS = MAX_RIBBON_COLS * 2;
const MAX_RIBBON_INDICES = (MAX_RIBBON_COLS - 1) * 6;
const MAX_ACTIVE_PARTICLES = 44;

const TRAIL_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * Subtle, character-themed procedural sword ribbon shader:
 * - uUv.x: 0.0 at fresh cutting blade -> 1.0 at fading tail
 * - uUv.y: 0.0 at inner blade edge -> 1.0 at sharp outer blade tip
 * - uElement: 0 = Sasaki Wind, 1 = Musashi Fire, 2 = Musashi Water
 */
const TRAIL_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uElement;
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
    float age = clamp(vUv.x, 0.0, 1.0);
    float across = clamp(vUv.y, 0.0, 1.0);

    // Taper width smoothly as trail ages so the wake narrows into an ink brush tip
    float taperStart = age * 0.62;
    float localV = smoothstep(taperStart, 1.0, across);

    // Soft lead-in right behind the physical blade and graceful long tail dissolution
    float headFade = smoothstep(0.0, 0.06, age);
    float tailFade = pow(1.0 - age, 1.55);
    float outerEdge = smoothstep(1.0, 0.90, across);
    float razorHighlight = smoothstep(0.76, 0.97, across) * (1.0 - age * 0.72);

    vec3 col = mix(uSecondaryColor, uPrimaryColor, smoothstep(0.05, 0.78, localV));
    float alpha = localV * headFade * tailFade * outerEdge;

    if (uElement < 0.5) {
      // --- SASAKI KOJIROU: Airy moonlit wind slipstreams ---
      float wispA = sin(across * 22.0 - age * 9.0 + uTime * 7.5) * 0.5 + 0.5;
      float wispB = sin(across * 38.0 + age * 14.0 - uTime * 5.0) * 0.5 + 0.5;
      float streamMask = mix(0.42, 1.0, smoothstep(0.28, 0.88, wispA * 0.65 + wispB * 0.35));
      float airNoise = noise(vec2(age * 6.5 - uTime * 2.2, across * 5.0));
      alpha *= streamMask * (0.72 + airNoise * 0.38);
      col = mix(col, uCoreColor, razorHighlight * 0.88 + wispB * 0.14 * (1.0 - age));
    } else if (uElement < 1.5) {
      // --- MIYAMOTO MUSASHI (Right Katana): Licking flame-ink wisps ---
      float n1 = noise(vec2(age * 8.0 - uTime * 6.5, across * 5.5));
      float n2 = noise(vec2(age * 16.0 - uTime * 11.0, across * 11.0));
      float flameEdge = smoothstep(taperStart + (n1 * 0.28 + n2 * 0.14) * (0.4 + age * 0.7), 0.95, across);
      alpha = flameEdge * headFade * tailFade * outerEdge;
      float heat = smoothstep(0.35, 0.96, across) * (1.0 - age * 0.65) + n2 * 0.18;
      col = mix(uSecondaryColor, uPrimaryColor, clamp(heat, 0.0, 1.0));
      col = mix(col, uCoreColor, clamp(razorHighlight * 0.92 + smoothstep(0.75, 1.0, n2) * 0.22 * (1.0 - age), 0.0, 1.0));
    } else {
      // --- MIYAMOTO MUSASHI (Left Katana): Flowing ukiyo-e water ribbon ---
      float ripple = sin(age * 18.0 - uTime * 9.0 + across * 7.0) * 0.5 + 0.5;
      float nWater = noise(vec2(age * 7.0 - uTime * 4.5, across * 8.0 + ripple * 0.6));
      float waveMask = mix(0.55, 1.0, smoothstep(0.2, 0.85, ripple * 0.55 + nWater * 0.45));
      alpha *= waveMask;
      float foam = smoothstep(0.66, 0.96, across + (nWater - 0.5) * 0.22) * (1.0 - age * 0.55);
      col = mix(uSecondaryColor, uPrimaryColor, smoothstep(0.05, 0.72, localV));
      col = mix(col, uCoreColor, clamp(razorHighlight * 0.78 + foam * 0.55, 0.0, 1.0));
    }

    float finalAlpha = clamp(alpha * uOpacity, 0.0, 0.76);
    if (finalAlpha < 0.008) discard;
    gl_FragColor = vec4(col, finalAlpha);
  }
`;

/**
 * Real-time 3D sword trail & subtle elemental micro-particle emitter attached to each weapon's
 * physical blade anchors (base -> tip):
 * - Sasaki Kojirou (Monohoshizao): whisper-light moonlit wind currents & drifting sakura petals
 * - Miyamoto Musashi (Right Katana): subtle crimson-gold flame-ink ribbon & rising embers
 * - Miyamoto Musashi (Left Katana): translucent cerulean water ripple ribbon & delicate aqua droplets
 */
export class BladeTrailVfx {
  private readonly scene: THREE.Scene;
  private readonly root = new THREE.Group();
  private readonly ribbons: BladeRibbonState[] = [];
  private readonly particles: BladeParticle[] = [];

  // Shared lightweight particle geometries (disposed on teardown)
  private readonly petalGeo: THREE.ShapeGeometry;
  private readonly windWispGeo: THREE.PlaneGeometry;
  private readonly emberGeo: THREE.OctahedronGeometry;
  private readonly dropletGeo: THREE.OctahedronGeometry;

  private elapsed = 0;

  // Scratch vectors for zero-GC spline sampling
  private readonly tmpBase = new THREE.Vector3();
  private readonly tmpTip = new THREE.Vector3();
  private readonly tmpInner = new THREE.Vector3();
  private readonly tmpVel = new THREE.Vector3();
  private readonly tmpMid = new THREE.Vector3();
  private readonly tmpInterpBase = new THREE.Vector3();
  private readonly tmpInterpTip = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.root.name = 'BladeTrailVfxRoot';
    this.scene.add(this.root);

    // Stylized sakura petal silhouette matching SakuraPetals.ts
    const petalShape = new THREE.Shape();
    petalShape.moveTo(0, 0.068);
    petalShape.quadraticCurveTo(0.048, 0.022, 0.03, -0.052);
    petalShape.lineTo(0, -0.034);
    petalShape.lineTo(-0.03, -0.052);
    petalShape.quadraticCurveTo(-0.048, 0.022, 0, 0.068);
    this.petalGeo = new THREE.ShapeGeometry(petalShape);

    this.windWispGeo = new THREE.PlaneGeometry(0.032, 0.34);
    this.emberGeo = new THREE.OctahedronGeometry(0.032, 0);
    this.dropletGeo = new THREE.OctahedronGeometry(0.034, 0);
  }

  public setAnchors(anchors: readonly BladeAnchorPair[]): void {
    this.disposeRibbons();

    for (const anchor of anchors) {
      const palette = this.getElementPalette(anchor.element);
      const positions = new Float32Array(MAX_RIBBON_VERTS * 3);
      const uvs = new Float32Array(MAX_RIBBON_VERTS * 2);
      const indices = new Uint16Array(MAX_RIBBON_INDICES);

      for (let i = 0; i < MAX_RIBBON_COLS - 1; i++) {
        const v = i * 2;
        const idx = i * 6;
        indices[idx] = v;
        indices[idx + 1] = v + 1;
        indices[idx + 2] = v + 2;
        indices[idx + 3] = v + 1;
        indices[idx + 4] = v + 3;
        indices[idx + 5] = v + 2;
      }

      const geometry = new THREE.BufferGeometry();
      const posAttr = new THREE.BufferAttribute(positions, 3);
      posAttr.setUsage(THREE.DynamicDrawUsage);
      const uvAttr = new THREE.BufferAttribute(uvs, 2);
      uvAttr.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute('position', posAttr);
      geometry.setAttribute('uv', uvAttr);
      geometry.setIndex(new THREE.BufferAttribute(indices, 1));
      geometry.setDrawRange(0, 0);

      const material = new THREE.ShaderMaterial({
        vertexShader: TRAIL_VERTEX_SHADER,
        fragmentShader: TRAIL_FRAGMENT_SHADER,
        uniforms: {
          uTime: { value: 0 },
          uElement: { value: palette.elementId },
          uOpacity: { value: palette.baseOpacity },
          uPrimaryColor: { value: new THREE.Color(palette.primary) },
          uSecondaryColor: { value: new THREE.Color(palette.secondary) },
          uCoreColor: { value: new THREE.Color(palette.core) },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });

      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      mesh.renderOrder = 6;
      mesh.visible = false;
      this.root.add(mesh);

      this.ribbons.push({
        anchor,
        samples: [],
        mesh,
        geometry,
        material,
        positions,
        uvs,
        lastTipPos: new THREE.Vector3(),
        hasLastTip: false,
        particleAccum: 0,
        intensitySmooth: 0,
      });
    }
  }

  public clear(): void {
    for (const r of this.ribbons) {
      r.samples.length = 0;
      r.hasLastTip = false;
      r.particleAccum = 0;
      r.intensitySmooth = 0;
      r.mesh.visible = false;
      r.geometry.setDrawRange(0, 0);
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      this.root.remove(p.mesh);
      p.material.dispose();
    }
    this.particles.length = 0;
  }

  public update(dt: number, ctx: BladeTrailUpdateContext): void {
    if (dt <= 0) return;
    const stepDt = Math.min(0.05, dt);
    this.elapsed += stepDt;

    for (let i = 0; i < this.ribbons.length; i++) {
      this.updateRibbon(this.ribbons[i], stepDt, ctx);
    }
    this.updateParticles(stepDt);
  }

  public dispose(): void {
    this.clear();
    this.disposeRibbons();
    this.petalGeo.dispose();
    this.windWispGeo.dispose();
    this.emberGeo.dispose();
    this.dropletGeo.dispose();
    this.scene.remove(this.root);
  }

  private disposeRibbons(): void {
    for (const r of this.ribbons) {
      this.root.remove(r.mesh);
      r.geometry.dispose();
      r.material.dispose();
    }
    this.ribbons.length = 0;
  }

  private updateRibbon(r: BladeRibbonState, dt: number, ctx: BladeTrailUpdateContext): void {
    const { anchor } = r;
    const isHandSelected =
      ctx.activeHands === 'both' ||
      (ctx.activeHands === 'right' && anchor.hand === 'right') ||
      (ctx.activeHands === 'left' && anchor.hand === 'left');
    const emitting = isHandSelected && ctx.intensity > 0.05;

    // Age existing samples and prune expired tail
    for (let i = r.samples.length - 1; i >= 0; i--) {
      r.samples[i].age += dt;
      if (r.samples[i].age >= r.samples[i].maxLife) {
        r.samples.splice(i, 1);
      }
    }

    anchor.base.getWorldPosition(this.tmpBase);
    anchor.tip.getWorldPosition(this.tmpTip);

    // Guard against sudden teleports / duel resets
    if (r.hasLastTip && this.tmpTip.distanceToSquared(r.lastTipPos) > 4.5) {
      r.samples.length = 0;
      r.hasLastTip = false;
    }

    const tipSpeed = r.hasLastTip ? this.tmpTip.distanceTo(r.lastTipPos) / Math.max(0.001, dt) : 0;
    if (r.hasLastTip) {
      this.tmpVel.subVectors(this.tmpTip, r.lastTipPos).divideScalar(Math.max(0.001, dt));
    } else {
      this.tmpVel.set(0, 0, 0);
    }

    const palette = this.getElementPalette(anchor.element);

    if (emitting) {
      // Only cover the sleek outer portion of the blade so the ribbon feels light & razor-focused
      this.tmpInner.lerpVectors(this.tmpBase, this.tmpTip, palette.innerRatio);

      const needSample =
        r.samples.length === 0 ||
        r.samples[0].tip.distanceToSquared(this.tmpTip) > 0.0012 ||
        r.samples[0].age >= 0.016;

      if (needSample) {
        r.samples.unshift({
          base: this.tmpInner.clone(),
          tip: this.tmpTip.clone(),
          age: 0,
          maxLife: palette.trailLifeSec,
        });
        if (r.samples.length > MAX_SAMPLES) {
          r.samples.pop();
        }
      } else if (r.samples.length > 0) {
        // Keep the leading edge locked flush to the physical blade every frame
        r.samples[0].base.copy(this.tmpInner);
        r.samples[0].tip.copy(this.tmpTip);
        r.samples[0].age = 0;
      }

      // Emit subtle elemental micro-particles proportional to actual blade swing speed
      if (tipSpeed > 2.4 && this.particles.length < MAX_ACTIVE_PARTICLES) {
        const rate = palette.particlesPerSec * (ctx.particleScale ?? 1.0) * Math.min(1.5, tipSpeed / 9.5);
        r.particleAccum += rate * dt;
        while (r.particleAccum >= 1 && this.particles.length < MAX_ACTIVE_PARTICLES) {
          r.particleAccum -= 1;
          this.spawnBladeParticle(anchor.element, this.tmpInner, this.tmpTip, this.tmpVel);
        }
      }
    } else {
      r.particleAccum = 0;
    }

    r.lastTipPos.copy(this.tmpTip);
    r.hasLastTip = true;

    const targetIntensity = emitting ? ctx.intensity : 0;
    const lerpK = 1 - Math.exp(-(emitting ? 22 : 10) * dt);
    r.intensitySmooth = THREE.MathUtils.lerp(r.intensitySmooth, targetIntensity, lerpK);

    if (r.samples.length < 2) {
      r.mesh.visible = false;
      r.geometry.setDrawRange(0, 0);
      return;
    }

    // Subdivide smoothly with Catmull-Rom interpolation so fast swings form silky arcs
    let col = 0;
    const count = r.samples.length;
    const maxLife = palette.trailLifeSec;

    for (let i = 0; i < count - 1; i++) {
      const s0 = r.samples[Math.max(0, i - 1)];
      const s1 = r.samples[i];
      const s2 = r.samples[i + 1];
      const s3 = r.samples[Math.min(count - 1, i + 2)];

      const steps = i === count - 2 ? SUBDIVISIONS : SUBDIVISIONS - 1;
      for (let sub = 0; sub <= steps; sub++) {
        if (col >= MAX_RIBBON_COLS) break;
        const t = sub / SUBDIVISIONS;
        this.catmullRomVec3(s0.base, s1.base, s2.base, s3.base, t, this.tmpInterpBase);
        this.catmullRomVec3(s0.tip, s1.tip, s2.tip, s3.tip, t, this.tmpInterpTip);

        const age = THREE.MathUtils.lerp(s1.age, s2.age, t);
        const u = THREE.MathUtils.clamp(age / maxLife, 0, 1);

        const vOffset = col * 6;
        r.positions[vOffset] = this.tmpInterpBase.x;
        r.positions[vOffset + 1] = this.tmpInterpBase.y;
        r.positions[vOffset + 2] = this.tmpInterpBase.z;
        r.positions[vOffset + 3] = this.tmpInterpTip.x;
        r.positions[vOffset + 4] = this.tmpInterpTip.y;
        r.positions[vOffset + 5] = this.tmpInterpTip.z;

        const uvOffset = col * 4;
        r.uvs[uvOffset] = u;
        r.uvs[uvOffset + 1] = 0;
        r.uvs[uvOffset + 2] = u;
        r.uvs[uvOffset + 3] = 1;

        col++;
      }
    }

    if (col < 2) {
      r.mesh.visible = false;
      r.geometry.setDrawRange(0, 0);
      return;
    }

    (r.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (r.geometry.attributes.uv as THREE.BufferAttribute).needsUpdate = true;
    r.geometry.setDrawRange(0, (col - 1) * 6);

    r.material.uniforms.uTime.value = this.elapsed;
    // Keep opacity gentle even at peak intensity so the trail enhances without obscuring the animation
    const opacityMul = Math.max(0.35, Math.min(1.2, r.intensitySmooth));
    r.material.uniforms.uOpacity.value = palette.baseOpacity * opacityMul;
    r.mesh.visible = true;
  }

  private spawnBladeParticle(
    element: WeaponBladeElement,
    innerPos: THREE.Vector3,
    tipPos: THREE.Vector3,
    tipVel: THREE.Vector3
  ): void {
    const along = 0.45 + Math.random() * 0.55;
    this.tmpMid.lerpVectors(innerPos, tipPos, along);
    const pos = this.tmpMid.clone();
    pos.x += (Math.random() - 0.5) * 0.08;
    pos.y = Math.max(0.12, pos.y + (Math.random() - 0.5) * 0.06);
    pos.z += (Math.random() - 0.5) * 0.08;

    const vel = tipVel.clone();
    const speed = vel.length();
    if (speed > 5.0) {
      vel.multiplyScalar(5.0 / speed);
    }

    if (element === 'wind') {
      // Sasaki Kojirou: ~65% delicate drifting sakura petals, ~35% thin silver wind wisps
      const isPetal = Math.random() < 0.65;
      if (isPetal) {
        const colors = [0xffc4db, 0xffdde9, 0xf3a3c4, 0xede6ff];
        const mat = new THREE.MeshBasicMaterial({
          color: colors[Math.floor(Math.random() * colors.length)],
          transparent: true,
          opacity: 0.78,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const mesh = new THREE.Mesh(this.petalGeo, mat);
        mesh.position.copy(pos);
        mesh.rotation.set(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28);
        const baseScale = 0.96 + Math.random() * 0.62;
        mesh.scale.setScalar(baseScale);
        mesh.renderOrder = 7;
        this.root.add(mesh);

        vel.multiplyScalar(0.32 + Math.random() * 0.22);
        vel.x += (Math.random() - 0.5) * 0.7;
        vel.y = 0.25 + Math.random() * 0.45;
        vel.z += (Math.random() - 0.5) * 0.7;

        this.particles.push({
          kind: 'petal',
          mesh,
          material: mat,
          pos,
          vel,
          rotSpeed: new THREE.Vector3(
            (Math.random() - 0.5) * 6.5,
            (Math.random() - 0.5) * 5.8,
            (Math.random() - 0.5) * 6.0
          ),
          age: 0,
          maxLife: 0.58 + Math.random() * 0.36,
          baseScale,
          baseOpacity: 0.84,
          phase: Math.random() * Math.PI * 2,
        });
      } else {
        const mat = new THREE.MeshBasicMaterial({
          color: Math.random() < 0.6 ? 0xeef2ff : 0xc4b5fd,
          transparent: true,
          opacity: 0.46,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const mesh = new THREE.Mesh(this.windWispGeo, mat);
        mesh.position.copy(pos);
        if (vel.lengthSq() > 0.01) {
          mesh.quaternion.setFromUnitVectors(this.tmpUp, vel.clone().normalize());
        }
        const baseScale = 0.75 + Math.random() * 0.55;
        mesh.scale.set(0.85, baseScale, 1);
        mesh.renderOrder = 7;
        this.root.add(mesh);

        vel.multiplyScalar(0.42);
        this.particles.push({
          kind: 'wind_wisp',
          mesh,
          material: mat,
          pos,
          vel,
          rotSpeed: new THREE.Vector3(0, 0, 0),
          age: 0,
          maxLife: 0.2 + Math.random() * 0.1,
          baseScale,
          baseOpacity: 0.46,
          phase: Math.random() * Math.PI * 2,
        });
      }
      return;
    }

    if (element === 'fire') {
      // Musashi Right Katana: subtle floating glowing embers & flame flecks
      const colors = [0xffe48f, 0xff7b3a, 0xff4b3e, 0xffb347];
      const mat = new THREE.MeshBasicMaterial({
        color: colors[Math.floor(Math.random() * colors.length)],
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.emberGeo, mat);
      mesh.position.copy(pos);
      const baseScale = 0.65 + Math.random() * 0.65;
      mesh.scale.set(baseScale * 0.75, baseScale * 1.45, baseScale * 0.75);
      mesh.renderOrder = 7;
      this.root.add(mesh);

      vel.multiplyScalar(0.24 + Math.random() * 0.18);
      vel.x += (Math.random() - 0.5) * 0.65;
      vel.y = 0.65 + Math.random() * 0.85;
      vel.z += (Math.random() - 0.5) * 0.65;

      this.particles.push({
        kind: 'ember',
        mesh,
        material: mat,
        pos,
        vel,
        rotSpeed: new THREE.Vector3(5, 6, 4),
        age: 0,
        maxLife: 0.28 + Math.random() * 0.2,
        baseScale,
        baseOpacity: 0.82,
        phase: Math.random() * Math.PI * 2,
      });
      return;
    }

    // Musashi Left Katana (water): delicate translucent aqua droplets & spray mist
    const colors = [0xe8fbff, 0x7dd3fc, 0x38bdf8, 0xbae6fd];
    const mat = new THREE.MeshBasicMaterial({
      color: colors[Math.floor(Math.random() * colors.length)],
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.dropletGeo, mat);
    mesh.position.copy(pos);
    const baseScale = 0.6 + Math.random() * 0.65;
    mesh.scale.set(baseScale * 0.85, baseScale * 1.2, baseScale * 0.85);
    mesh.renderOrder = 7;
    this.root.add(mesh);

    vel.multiplyScalar(0.32 + Math.random() * 0.24);
    vel.x += (Math.random() - 0.5) * 0.85;
    vel.y = 0.3 + Math.random() * 0.6;
    vel.z += (Math.random() - 0.5) * 0.85;

    this.particles.push({
      kind: 'droplet',
      mesh,
      material: mat,
      pos,
      vel,
      rotSpeed: new THREE.Vector3(3, 4, 3),
      age: 0,
      maxLife: 0.26 + Math.random() * 0.18,
      baseScale,
      baseOpacity: 0.72,
      phase: Math.random() * Math.PI * 2,
    });
  }

  private updateParticles(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      const t = Math.min(1, p.age / p.maxLife);

      if (p.kind === 'petal') {
        // Gentle arena breeze + fluttering descent
        const flutter = Math.sin(this.elapsed * 7.5 + p.phase) * 0.55;
        p.vel.x += (-0.55 + flutter * 0.4) * dt;
        p.vel.y = Math.max(-0.55, p.vel.y - 1.15 * dt);
        p.vel.z += (0.28 + Math.cos(this.elapsed * 6.2 + p.phase) * 0.35) * dt;
        p.vel.multiplyScalar(Math.exp(-1.8 * dt));
        p.pos.addScaledVector(p.vel, dt);
        if (p.pos.y < 0.05) p.pos.y = 0.05;
        p.mesh.position.copy(p.pos);
        p.mesh.rotation.x += p.rotSpeed.x * dt;
        p.mesh.rotation.y += p.rotSpeed.y * dt;
        p.mesh.rotation.z += p.rotSpeed.z * dt;
        const fade = t < 0.45 ? 1 : 1 - (t - 0.45) / 0.55;
        p.material.opacity = p.baseOpacity * fade;
      } else if (p.kind === 'wind_wisp') {
        p.pos.addScaledVector(p.vel, dt);
        p.mesh.position.copy(p.pos);
        p.mesh.scale.set(0.85 * (1 - t * 0.55), p.baseScale * (1 + t * 0.55), 1);
        p.material.opacity = p.baseOpacity * (1 - t);
      } else if (p.kind === 'ember') {
        const curl = Math.sin(this.elapsed * 12 + p.phase) * 0.9;
        p.vel.x += curl * dt;
        p.vel.y += 1.2 * dt; // warm upward buoyancy
        p.vel.multiplyScalar(Math.exp(-3.2 * dt));
        p.pos.addScaledVector(p.vel, dt);
        p.mesh.position.copy(p.pos);
        p.mesh.rotation.y += p.rotSpeed.y * dt;
        const s = p.baseScale * (1 - t * 0.72);
        p.mesh.scale.set(s * 0.75, s * 1.4, s * 0.75);
        p.material.opacity = p.baseOpacity * (1 - t * t);
      } else {
        // Water droplet: light parabolic spray
        p.vel.y -= 4.2 * dt;
        p.vel.multiplyScalar(Math.exp(-2.2 * dt));
        p.pos.addScaledVector(p.vel, dt);
        if (p.pos.y < 0.05) p.pos.y = 0.05;
        p.mesh.position.copy(p.pos);
        p.mesh.rotation.x += p.rotSpeed.x * dt;
        const s = p.baseScale * (1 - t * 0.6);
        p.mesh.scale.setScalar(s);
        p.material.opacity = p.baseOpacity * (1 - t);
      }

      if (p.age >= p.maxLife) {
        this.root.remove(p.mesh);
        p.material.dispose();
        this.particles.splice(i, 1);
      }
    }
  }

  private getElementPalette(element: WeaponBladeElement): {
    elementId: number;
    primary: number;
    secondary: number;
    core: number;
    baseOpacity: number;
    innerRatio: number;
    trailLifeSec: number;
    particlesPerSec: number;
  } {
    if (element === 'fire') {
      return {
        elementId: 1.0,
        primary: 0xff5a36,
        secondary: 0x8f1922,
        core: 0xffe48f,
        baseOpacity: 0.58,
        innerRatio: 0.30,
        trailLifeSec: 0.23,
        particlesPerSec: 34,
      };
    }
    if (element === 'water') {
      return {
        elementId: 2.0,
        primary: 0x38bdf8,
        secondary: 0x1d4ed8,
        core: 0xe8fbff,
        baseOpacity: 0.56,
        innerRatio: 0.30,
        trailLifeSec: 0.24,
        particlesPerSec: 36,
      };
    }
    // Sasaki Kojirou: subtle wind + sakura petals
    return {
      elementId: 0.0,
      primary: 0xb4a7f8,
      secondary: 0x6f5fd6,
      core: 0xf4f7ff,
      baseOpacity: 0.54,
      innerRatio: 0.40,
      trailLifeSec: 0.27,
      particlesPerSec: 44,
    };
  }

  private catmullRomVec3(
    p0: THREE.Vector3,
    p1: THREE.Vector3,
    p2: THREE.Vector3,
    p3: THREE.Vector3,
    t: number,
    out: THREE.Vector3
  ): void {
    const t2 = t * t;
    const t3 = t2 * t;
    out.set(
      0.5 *
        (2 * p1.x +
          (-p0.x + p2.x) * t +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
      0.5 *
        (2 * p1.y +
          (-p0.y + p2.y) * t +
          (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
          (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
      0.5 *
        (2 * p1.z +
          (-p0.z + p2.z) * t +
          (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 +
          (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3)
    );
  }
}
