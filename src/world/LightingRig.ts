import * as THREE from 'three';
import { ARENA_CONFIG } from '../data/arena';

export class LightingRig {
  public readonly group = new THREE.Group();
  public readonly moonLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly rimLight: THREE.DirectionalLight;

  constructor(scene: THREE.Scene) {
    this.group.name = 'LightingRig';

    const { palette } = ARENA_CONFIG;

    // Cool nocturnal sky + dark slate ground bounce
    this.hemiLight = new THREE.HemisphereLight(palette.hemiSky, palette.hemiGround, 0.95);
    this.hemiLight.position.set(0, 24, 0);
    this.group.add(this.hemiLight);

    // Primary moonlight from upper-left/west-north, creating crisp bold-graphic shadows
    this.moonLight = new THREE.DirectionalLight(palette.moonLight, 1.65);
    this.moonLight.position.set(-14, 26, 10);
    this.moonLight.castShadow = true;
    this.moonLight.shadow.mapSize.set(2048, 2048);
    this.moonLight.shadow.camera.near = 4;
    this.moonLight.shadow.camera.far = 78;
    const frustum = 25;
    this.moonLight.shadow.camera.left = -frustum;
    this.moonLight.shadow.camera.right = frustum;
    this.moonLight.shadow.camera.top = frustum;
    this.moonLight.shadow.camera.bottom = -frustum;
    this.moonLight.shadow.bias = -0.0005;
    this.moonLight.shadow.normalBias = 0.04;
    this.group.add(this.moonLight);

    // Subtle cool violet rim light from rear-east to separate silhouettes from the dark night void
    this.rimLight = new THREE.DirectionalLight(0x7c8fe8, 0.5);
    this.rimLight.position.set(16, 12, -16);
    this.group.add(this.rimLight);

    scene.add(this.group);
  }
}
