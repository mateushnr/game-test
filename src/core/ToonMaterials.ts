import * as THREE from 'three';
import { ARENA_CONFIG } from '../data/arena';

let sharedToonGradient: THREE.DataTexture | null = null;
let sharedInkOutlineMat: THREE.MeshBasicMaterial | null = null;
let sharedInkLineMat: THREE.LineBasicMaterial | null = null;

/**
 * 3-step hard cel-shading ramp for MeshToonMaterial (Bold Graphic Ink Cartoon).
 */
export function getToonGradientMap(): THREE.DataTexture {
  if (sharedToonGradient) return sharedToonGradient;

  // 4-step high-contrast ramp: deep ink shadow, cool mid-shadow, midtone, bright highlight
  const tones = new Uint8Array([
    72, 72, 86, 255,
    146, 146, 160, 255,
    220, 220, 226, 255,
    255, 255, 255, 255,
  ]);
  const tex = new THREE.DataTexture(tones, 4, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;

  sharedToonGradient = tex;
  return tex;
}

export function getInkOutlineMaterial(): THREE.MeshBasicMaterial {
  if (!sharedInkOutlineMat) {
    sharedInkOutlineMat = new THREE.MeshBasicMaterial({
      color: ARENA_CONFIG.palette.inkOutline,
      side: THREE.BackSide,
    });
  }
  return sharedInkOutlineMat;
}

export function getInkLineMaterial(): THREE.LineBasicMaterial {
  if (!sharedInkLineMat) {
    sharedInkLineMat = new THREE.LineBasicMaterial({
      color: ARENA_CONFIG.palette.inkOutline,
      transparent: true,
      opacity: 0.92,
    });
  }
  return sharedInkLineMat;
}

export interface ToonMaterialOptions {
  color: number;
  map?: THREE.Texture;
  emissive?: number;
  emissiveIntensity?: number;
  transparent?: boolean;
  opacity?: number;
  side?: THREE.Side;
}

export function createToonMaterial(opts: ToonMaterialOptions): THREE.MeshToonMaterial {
  const params: THREE.MeshToonMaterialParameters = {
    color: opts.color,
    gradientMap: getToonGradientMap(),
    emissive: opts.emissive ?? 0x000000,
    emissiveIntensity: opts.emissiveIntensity ?? 0,
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1,
    side: opts.side ?? THREE.FrontSide,
  };
  if (opts.map) {
    params.map = opts.map;
  }
  return new THREE.MeshToonMaterial(params);
}

/**
 * Adds a Bold Graphic inverted-hull ink outline child mesh.
 * Uses subtle uniform expansion or vertex-normal shader extrusion for curved meshes.
 */
export function addInvertedHullOutline(
  mesh: THREE.Mesh,
  thickness = 0.045,
  mode: 'normal' | 'scale' = 'normal'
): THREE.Mesh {
  if (mode === 'scale') {
    const outline = new THREE.Mesh(mesh.geometry, getInkOutlineMaterial());
    outline.scale.setScalar(1 + thickness);
    outline.renderOrder = -1;
    mesh.add(outline);
    return outline;
  }

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uThickness: { value: thickness },
      uColor: { value: new THREE.Color(ARENA_CONFIG.palette.inkOutline) },
    },
    vertexShader: /* glsl */ `
      uniform float uThickness;
      void main() {
        vec3 extruded = position + normal * uThickness;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(extruded, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      void main() {
        gl_FragColor = vec4(uColor, 1.0);
      }
    `,
    side: THREE.BackSide,
  });

  const outline = new THREE.Mesh(mesh.geometry, mat);
  mesh.add(outline);
  return outline;
}

/**
 * Adds crisp architectural comic ink crease lines on angular geometry (stone blocks, temple, lanterns).
 */
export function addInkCreaseEdges(mesh: THREE.Mesh, thresholdAngle = 28): THREE.LineSegments {
  const edges = new THREE.EdgesGeometry(mesh.geometry, thresholdAngle);
  const lines = new THREE.LineSegments(edges, getInkLineMaterial());
  lines.scale.setScalar(1.003);
  mesh.add(lines);
  return lines;
}

/**
 * Converts a loaded GLB PBR material (MeshStandardMaterial / MeshBasicMaterial) into our
 * 4-step Bold Graphic Ink Cartoon MeshToonMaterial while preserving its albedo texture map.
 */
export function convertMaterialToToon(
  srcMat: THREE.Material,
  opts?: {
    tintColor?: number;
    emissive?: number;
    emissiveIntensity?: number;
    vertexColors?: boolean;
    side?: THREE.Side;
    fog?: boolean;
    anisotropy?: number;
  }
): THREE.MeshToonMaterial {
  const std = srcMat as THREE.MeshStandardMaterial;
  const hasMap = Boolean(std.map);
  const useVertexColors = opts?.vertexColors ?? Boolean(std.vertexColors);
  const baseColor = opts?.tintColor !== undefined
    ? new THREE.Color(opts.tintColor)
    : hasMap || useVertexColors
      ? new THREE.Color(0xffffff)
      : std.color
        ? std.color.clone()
        : new THREE.Color(0xffffff);

  const toonMat = new THREE.MeshToonMaterial({
    color: baseColor,
    map: std.map ?? null,
    vertexColors: useVertexColors,
    gradientMap: getToonGradientMap(),
    emissive: new THREE.Color(opts?.emissive ?? 0x000000),
    emissiveIntensity: opts?.emissiveIntensity ?? 0,
    side: opts?.side ?? std.side ?? THREE.FrontSide,
    transparent: std.transparent ?? false,
    opacity: std.opacity ?? 1,
    alphaTest: std.alphaTest ?? 0,
    fog: opts?.fog ?? true,
  });

  if (toonMat.map) {
    toonMat.map.colorSpace = THREE.SRGBColorSpace;
    if (opts?.anisotropy !== undefined) {
      toonMat.map.anisotropy = opts.anisotropy;
    }
    toonMat.map.needsUpdate = true;
  }

  return toonMat;
}

/**
 * Creates a bone-skinned BackSide ink outline material compatible with THREE.SkinnedMesh.
 * Uses Three.js r174 MeshBasicMaterial skinning pipeline and extrudes along skinned normals.
 */
export function createSkinnedInkOutlineMaterial(thickness = 0.013): THREE.MeshBasicMaterial {
  const mat = new THREE.MeshBasicMaterial({
    color: ARENA_CONFIG.palette.inkOutline,
    side: THREE.BackSide,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uOutlineThickness = { value: thickness };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nuniform float uOutlineThickness;`
      )
      .replace(
        '#include <skinning_vertex>',
        `#include <skinning_vertex>
        #ifdef USE_SKINNING
          vec3 _inkN = length( objectNormal ) > 0.0001 ? normalize( objectNormal ) : vec3( 0.0, 1.0, 0.0 );
          transformed += _inkN * uOutlineThickness;
        #else
          transformed += normalize( normal ) * uOutlineThickness;
        #endif`
      );
  };
  mat.customProgramCacheKey = () => `bold_ink_skinned_outline_${thickness.toFixed(4)}`;

  return mat;
}

/**
 * Adds a live bone-deforming Bold Graphic inverted-hull ink outline sibling to a SkinnedMesh.
 */
export function addSkinnedInvertedHullOutline(
  skinnedMesh: THREE.SkinnedMesh,
  thickness = 0.013
): THREE.SkinnedMesh {
  const outlineMat = createSkinnedInkOutlineMaterial(thickness);
  const outline = new THREE.SkinnedMesh(skinnedMesh.geometry, outlineMat);
  outline.name = `${skinnedMesh.name}_InkOutline`;
  outline.position.copy(skinnedMesh.position);
  outline.quaternion.copy(skinnedMesh.quaternion);
  outline.scale.copy(skinnedMesh.scale);
  outline.bind(skinnedMesh.skeleton, skinnedMesh.bindMatrix);
  outline.castShadow = false;
  outline.receiveShadow = false;
  outline.frustumCulled = false;
  outline.renderOrder = -1;

  if (skinnedMesh.parent) {
    skinnedMesh.parent.add(outline);
  }
  return outline;
}

/**
 * Generates a high-contrast Bold Graphic concentric stone courtyard floor texture
 * closely inspired by docs/art-references/arena/arena_ganryu_bold_graphic.jpg.
 */
export function createCourtyardStoneTexture(): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const cx = size / 2;
  const cy = size / 2;
  const maxR = size * 0.495;

  // Deterministic pseudo-random for crisp repeatable comic stone tones
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // Fill background with deep ink slate
  ctx.fillStyle = '#141722';
  ctx.fillRect(0, 0, size, size);

  const stonePalette = ['#8b93a8', '#7e869c', '#737c91', '#949cb0', '#697288', '#838ba0'];

  // Concentric rings matching the concept art: center medallion + 4 radial rings + outer curb band
  const ringRadii = [0, 0.17, 0.35, 0.56, 0.78, 0.94, 1.0];
  const segmentCounts = [1, 8, 12, 16, 20, 28];

  // Draw center stone circle
  ctx.beginPath();
  ctx.arc(cx, cy, ringRadii[1] * maxR, 0, Math.PI * 2);
  ctx.fillStyle = '#9199ad';
  ctx.fill();

  // Draw radial stone slabs per ring
  for (let r = 1; r < ringRadii.length - 1; r++) {
    const innerR = ringRadii[r] * maxR;
    const outerR = ringRadii[r + 1] * maxR;
    const count = segmentCounts[r];
    const angleOffset = (r % 2) * (Math.PI / count) + 0.12 * r;

    for (let i = 0; i < count; i++) {
      const a0 = angleOffset + (i / count) * Math.PI * 2;
      const a1 = angleOffset + ((i + 1) / count) * Math.PI * 2;
      const jitter0 = (rand() - 0.5) * 0.015;
      const jitter1 = (rand() - 0.5) * 0.015;

      ctx.beginPath();
      ctx.arc(cx, cy, outerR, a0 + jitter0, a1 + jitter1);
      ctx.arc(cx, cy, innerR, a1 + jitter1, a0 + jitter0, true);
      ctx.closePath();

      const tone = stonePalette[Math.floor(rand() * stonePalette.length)];
      ctx.fillStyle = tone;
      ctx.fill();

      // Subtle top-left bevel highlight block for hand-inked comic depth
      if (rand() > 0.45) {
        ctx.save();
        ctx.clip();
        ctx.strokeStyle = 'rgba(225, 234, 255, 0.18)';
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.arc(cx - 3, cy - 3, outerR - 4, a0, a1);
        ctx.stroke();
        ctx.restore();
      }

      // Bold black comic grout outline
      ctx.strokeStyle = '#12141f';
      ctx.lineWidth = r === ringRadii.length - 2 ? 7 : 5.5;
      ctx.stroke();

      // Occasional bold ink fracture crack inside slab
      if (rand() > 0.68 && r >= 2) {
        const midA = (a0 + a1) * 0.5 + (rand() - 0.5) * 0.08;
        const midR = innerR + (outerR - innerR) * (0.25 + rand() * 0.5);
        const endR = midR + (outerR - innerR) * 0.3;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(midA) * innerR, cy + Math.sin(midA) * innerR);
        ctx.lineTo(cx + Math.cos(midA + 0.03) * midR, cy + Math.sin(midA + 0.03) * midR);
        ctx.lineTo(cx + Math.cos(midA - 0.02) * endR, cy + Math.sin(midA - 0.02) * endR);
        ctx.strokeStyle = '#171a26';
        ctx.lineWidth = 2.6;
        ctx.stroke();
      }
    }
  }

  // Bold ink cracks inside center medallion
  ctx.strokeStyle = '#141722';
  ctx.lineWidth = 5.5;
  ctx.beginPath();
  ctx.arc(cx, cy, ringRadii[1] * maxR, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cx - 58, cy - 18);
  ctx.lineTo(cx - 8, cy + 4);
  ctx.lineTo(cx + 42, cy - 12);
  ctx.stroke();

  // Accent double decorative ring near middle (like concept art)
  ctx.strokeStyle = '#10121b';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(cx, cy, ringRadii[2] * maxR, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, ringRadii[4] * maxR, 0, Math.PI * 2);
  ctx.stroke();

  // Subtle moss tufts in outer ring seams
  for (let i = 0; i < 18; i++) {
    const a = rand() * Math.PI * 2;
    const dist = (0.76 + rand() * 0.18) * maxR;
    const mx = cx + Math.cos(a) * dist;
    const my = cy + Math.sin(a) * dist;
    ctx.fillStyle = rand() > 0.5 ? '#4c6d59' : '#3d5848';
    ctx.beginPath();
    ctx.ellipse(mx, my, 9 + rand() * 10, 4 + rand() * 5, rand() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#141722';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Scattered fallen pink sakura petals painted lightly onto the stone
  for (let i = 0; i < 24; i++) {
    const a = rand() * Math.PI * 2;
    const dist = (0.14 + rand() * 0.78) * maxR;
    const px = cx + Math.cos(a) * dist;
    const py = cy + Math.sin(a) * dist;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(rand() * Math.PI * 2);
    ctx.fillStyle = rand() > 0.4 ? '#f5a3c0' : '#ffbfd6';
    ctx.beginPath();
    ctx.ellipse(0, 0, 6.5, 3.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#241827';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Stylized mossy grass & earthy courtyard collar surrounding the stone circle.
 */
export function createOuterGroundTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  let seed = 4242;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  ctx.fillStyle = '#425b4f';
  ctx.fillRect(0, 0, size, size);

  // Earthy patches & comic grass blobs
  for (let i = 0; i < 120; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rx = 14 + rand() * 34;
    const ry = 10 + rand() * 24;
    ctx.fillStyle = rand() > 0.65 ? '#5b5245' : rand() > 0.5 ? '#374e44' : '#4e6c5c';
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rand() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }

  // Hand-inked comic grass strokes
  ctx.strokeStyle = '#18221e';
  ctx.lineWidth = 2;
  for (let i = 0; i < 160; i++) {
    const x = rand() * size;
    const y = rand() * size;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - 3, y - 9);
    ctx.moveTo(x + 3, y);
    ctx.lineTo(x + 5, y - 8);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  return tex;
}

/**
 * Traditional Japanese Shoji lattice texture for temple walls and glowing lantern windows.
 */
export function createShojiTexture(glowing = false): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  if (glowing) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 12, size / 2, size / 2, size * 0.65);
    grad.addColorStop(0, '#fff4c2');
    grad.addColorStop(0.55, '#ffbe55');
    grad.addColorStop(1, '#d97324');
    ctx.fillStyle = grad;
  } else {
    ctx.fillStyle = '#ddd0b9';
  }
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = glowing ? '#4a2b14' : '#261a16';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, size - 10, size - 10);

  ctx.lineWidth = 6;
  const divs = 4;
  for (let i = 1; i < divs; i++) {
    const p = (i / divs) * size;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
