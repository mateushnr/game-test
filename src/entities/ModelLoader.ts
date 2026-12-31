/// <reference types="vite/client" />
import * as THREE from 'three';
import { GLTF, GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { DuelistId } from '../data/duelistTypes';
import {
  DUELIST_MODEL_CONFIGS,
  DuelistModelConfig,
  WeaponAttachmentConfig,
} from '../data/duelistModels';

export interface LoadedWeaponInstance {
  config: WeaponAttachmentConfig;
  root: THREE.Object3D;
}

export interface LoadedDuelistBundle {
  duelistId: DuelistId;
  config: DuelistModelConfig;
  scene: THREE.Object3D;
  animations: THREE.AnimationClip[];
  weapons: LoadedWeaponInstance[];
}

const loader = new GLTFLoader();
const gltfCache = new Map<string, Promise<GLTF>>();

function resolveModelUrl(relativePath: string): string {
  const base = import.meta.env.BASE_URL || '/';
  return `${base.endsWith('/') ? base : `${base}/`}${relativePath}`;
}

function loadGltfCached(relativePath: string): Promise<GLTF> {
  const existing = gltfCache.get(relativePath);
  if (existing) return existing;

  const url = resolveModelUrl(relativePath);
  const promise = loader.loadAsync(url).catch((err) => {
    gltfCache.delete(relativePath);
    throw err;
  });
  gltfCache.set(relativePath, promise);
  return promise;
}

export const ARENA_MODEL_PATH = 'assets/models/arena.glb';

/**
 * Preloads the Blender-assembled arena.glb (courtyard, Shrine, Sakura, Lanterns, and surrounding mountains).
 */
export function preloadArenaModel(): void {
  void loadGltfCached(ARENA_MODEL_PATH).catch((err) => {
    console.warn(`[ModelLoader] Failed to preload ${ARENA_MODEL_PATH}:`, err);
  });
}

/**
 * Loads the cached Blender-assembled arena.glb scene.
 */
export async function loadArenaModel(): Promise<GLTF> {
  return loadGltfCached(ARENA_MODEL_PATH);
}

/**
 * Preloads all configured duelist & weapon GLB assets at startup so Title/Select/Duel
 * transitions display final 3D models immediately without stall.
 */
export function preloadDuelistModels(): void {
  preloadArenaModel();
  for (const cfg of Object.values(DUELIST_MODEL_CONFIGS)) {
    if (!cfg) continue;
    void loadGltfCached(cfg.characterModelPath).catch((err) => {
      console.warn(`[ModelLoader] Failed to preload ${cfg.characterModelPath}:`, err);
    });
    for (const weapon of cfg.weapons) {
      void loadGltfCached(weapon.modelPath).catch((err) => {
        console.warn(`[ModelLoader] Failed to preload ${weapon.modelPath}:`, err);
      });
    }
  }
}

/**
 * Loads and returns an isolated cloned character rig + weapon instances for a DuelistRig.
 * Shared geometries/textures remain cached in gltfCache and must NOT be disposed by callers.
 */
export async function loadDuelistModelBundle(
  duelistId: DuelistId
): Promise<LoadedDuelistBundle | null> {
  const config = DUELIST_MODEL_CONFIGS[duelistId];
  if (!config) return null;

  const [charGltf, ...weaponGltfs] = await Promise.all([
    loadGltfCached(config.characterModelPath),
    ...config.weapons.map((w) => loadGltfCached(w.modelPath)),
  ]);

  const clonedScene = SkeletonUtils.clone(charGltf.scene);
  const weapons: LoadedWeaponInstance[] = config.weapons.map((wCfg, idx) => ({
    config: wCfg,
    root: weaponGltfs[idx].scene.clone(true),
  }));

  return {
    duelistId,
    config,
    scene: clonedScene,
    animations: charGltf.animations,
    weapons,
  };
}
