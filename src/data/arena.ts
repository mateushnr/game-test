export interface Vec3Tuple {
  x: number;
  y: number;
  z: number;
}

export interface PropAnchor {
  id: string;
  position: Vec3Tuple;
  rotationY: number;
  scale: number;
}

/**
 * Arena geometry, prop anchor points (designed for clean Stage 6 GLB replacement),
 * and Bold Graphic Ink Cartoon color palette matching docs/art-references/arena/.
 */
export const ARENA_CONFIG = {
  /** Playable circular stone courtyard diameter = 24m (radius = 12m) */
  diameter: 24,
  radius: 12,
  /** Inner stone curb rim thickness */
  curbWidth: 0.72,
  curbHeight: 0.16,
  /** Outer diorama square-ish island half-size */
  islandHalfSize: 16.4,
  islandDepth: 3.6,
  /**
   * Hybrid 3rd-person / elevated arena camera:
   * Closer to the duelists and lower pitch (~22 deg) so characters, blades, Shrine,
   * and surrounding fictional mountains read heroically while preserving crisp top-down spacing.
   */
  camera: {
    fov: 46,
    pitchDeg: 22,
    distance: 10.6,
    maxRivalPullback: 3.0,
    lookTargetY: 1.32,
    followSpeed: 8.0,
    cursorLookAheadMax: 1.15,
    cursorLookAheadFactor: 0.11,
    rivalBiasFactor: 0.24,
    rivalBiasMax: 2.3,
    near: 0.3,
    far: 320,
  },
  /** Modular prop anchors around the 24m courtyard (exact match with Blender arena.glb) */
  anchors: {
    temple: {
      id: 'temple_north',
      position: { x: 0, y: 0, z: -16.95 },
      rotationY: 0,
      scale: 1.0,
    } satisfies PropAnchor,
    sakura: {
      id: 'sakura_east',
      position: { x: 15.4, y: 0, z: -3.8 },
      rotationY: 0.28,
      scale: 1.0,
    } satisfies PropAnchor,
    monolith: {
      id: 'monolith_west',
      position: { x: -14.4, y: 0, z: -1.8 },
      rotationY: 0.35,
      scale: 1.0,
    } satisfies PropAnchor,
    lanterns: [
      { id: 'lantern_nw', position: { x: -9.7, y: 0, z: -9.7 }, rotationY: Math.PI * 0.25, scale: 1 },
      { id: 'lantern_ne', position: { x: 9.7, y: 0, z: -9.7 }, rotationY: -Math.PI * 0.25, scale: 1 },
      { id: 'lantern_sw', position: { x: -9.7, y: 0, z: 9.7 }, rotationY: Math.PI * 0.75, scale: 1 },
      { id: 'lantern_se', position: { x: 9.7, y: 0, z: 9.7 }, rotationY: -Math.PI * 0.75, scale: 1 },
    ] satisfies PropAnchor[],
  },
  /** Bold Graphic nocturnal moonlight + warm lantern palette */
  palette: {
    nightBg: 0x101423,
    fogColor: 0x111626,
    inkOutline: 0x0b0c12,
    moonLight: 0xa6c0ff,
    hemiSky: 0x5165a3,
    hemiGround: 0x1d2133,
    lanternLight: 0xff9b38,
    lanternGlow: 0xffd275,
    stoneBase: 0x7b8499,
    stoneDark: 0x4f576a,
    stoneCurb: 0x8b93a8,
    grassBase: 0x425b50,
    earthBase: 0x5f4e43,
    cliffRock: 0x3b3d4e,
    woodDark: 0x3a2621,
    woodMid: 0x6c4637,
    roofTile: 0x384359,
    shojiCream: 0xd9cdb8,
    sakuraBark: 0x47302a,
    sakuraPinkMain: 0xf497b8,
    sakuraPinkBright: 0xffc1d7,
    sakuraPinkShadow: 0xc25f8b,
  },
} as const;
