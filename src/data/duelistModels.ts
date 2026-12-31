import { DuelistId } from './duelistTypes';

export type WeaponBladeElement = 'fire' | 'water' | 'wind';

export interface WeaponAttachmentConfig {
  /** Relative path under game/public/ (e.g. 'assets/models/monohoshizao.glb') */
  modelPath: string;
  /** Which hand wields this weapon (drives active-hand blade trails & glows) */
  hand: 'right' | 'left';
  /** Elemental visual theme for sword trails & micro-particles */
  element: WeaponBladeElement;
  /** Target skeleton bone name(s) to search in priority order */
  boneNames: readonly string[];
  /** Local position offset from bone head in meters */
  position: readonly [number, number, number];
  /** Local Euler rotation [x, y, z] in degrees (XYZ order) */
  rotationDeg: readonly [number, number, number];
  /** Uniform scale multiplier (1.0 when exported to true 1:1 meters) */
  scale: number;
  /** Emissive edge glow tint for attacks / Noble Phantasm */
  edgeTint: number;
  /** Inverted-hull ink outline thickness in meters */
  outlineThickness: number;
}

export interface DuelistModelConfig {
  /** Relative path under game/public/ (e.g. 'assets/models/kojirou.glb') */
  characterModelPath: string;
  /** Uniform scale multiplier (1.0 when exported to exact GDD height) */
  scale: number;
  /** Optional Y rotation offset in degrees if source model needs facing fix */
  facingOffsetDeg: number;
  /** Inverted-hull ink outline thickness for the character SkinnedMesh (meters) */
  outlineThickness: number;
  /** Weapons attached to hand bones (RightHand / LeftHand) */
  weapons: readonly WeaponAttachmentConfig[];
}

/**
 * 3D GLB model & weapon attachment manifest per duelist (Stage 6).
 * Duelists with `null` gracefully render using the procedural Bold Graphic greybox rig
 * until their Blender-processed `.glb` assets are placed in `game/public/assets/models/`.
 */
export const DUELIST_MODEL_CONFIGS: Record<DuelistId, DuelistModelConfig | null> = {
  kojirou: {
    characterModelPath: 'assets/models/kojirou.glb',
    scale: 1.0,
    facingOffsetDeg: 0,
    outlineThickness: 0.013,
    weapons: [
      {
        modelPath: 'assets/models/monohoshizao.glb',
        hand: 'right',
        element: 'wind',
        boneNames: ['mixamorig:RightHand', 'mixamorigRightHand', 'RightHand'],
        position: [0.015, 0.085, 0.0],
        rotationDeg: [10, 180, -35],
        scale: 1.0,
        edgeTint: 0xa78bfa,
        outlineThickness: 0.0045,
      },
    ],
  },
  musashi: {
    characterModelPath: 'assets/models/musashi.glb',
    scale: 1.0,
    facingOffsetDeg: 0,
    outlineThickness: 0.012,
    weapons: [
      {
        modelPath: 'assets/models/musashi_katana_fire.glb',
        hand: 'right',
        element: 'fire',
        boneNames: ['mixamorig:RightHandThumb2', 'mixamorigRightHandThumb2', 'RightHandThumb2'],
        position: [0.0, 0.045, 0.0],
        rotationDeg: [90, 0, 0],
        scale: 1.0,
        edgeTint: 0xff5a36,
        outlineThickness: 0.0038,
      },
      {
        modelPath: 'assets/models/musashi_katana_water.glb',
        hand: 'left',
        element: 'water',
        boneNames: ['mixamorig:LeftHandThumb2', 'mixamorigLeftHandThumb2', 'LeftHandThumb2'],
        position: [0.0, 0.045, 0.0],
        rotationDeg: [90, 0, 0],
        scale: 1.0,
        edgeTint: 0x38bdf8,
        outlineThickness: 0.0038,
      },
    ],
  },
};
