import * as THREE from 'three';
import { ARENA_CONFIG } from '../data/arena';

export type UpdateCallback = (dt: number, elapsed: number, inHitstop: boolean) => void;

export class Engine {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  private readonly container: HTMLElement;
  private readonly onResizeCallbacks: Array<(width: number, height: number) => void> = [];

  private rafId: number | null = null;
  private lastTimestamp = 0;
  private elapsed = 0;
  private hitstopRemaining = 0;
  private updateFn: UpdateCallback | null = null;
  private renderCamera: THREE.Camera | null = null;

  constructor(container: HTMLElement) {
    this.container = container;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(ARENA_CONFIG.palette.nightBg);
    this.scene.fog = new THREE.FogExp2(ARENA_CONFIG.palette.fogColor, 0.0078);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;

    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    window.addEventListener('resize', this.handleResize);
  }

  public get domElement(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  public get width(): number {
    return this.container.clientWidth || window.innerWidth;
  }

  public get height(): number {
    return this.container.clientHeight || window.innerHeight;
  }

  public onResize(cb: (width: number, height: number) => void): void {
    this.onResizeCallbacks.push(cb);
  }

  public triggerHitstop(durationSec: number): void {
    this.hitstopRemaining = Math.max(this.hitstopRemaining, durationSec);
  }

  public start(camera: THREE.Camera, updateFn: UpdateCallback): void {
    this.renderCamera = camera;
    this.updateFn = updateFn;
    this.lastTimestamp = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  public stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public dispose(): void {
    this.stop();
    window.removeEventListener('resize', this.handleResize);
    this.renderer.dispose();
  }

  private readonly handleResize = (): void => {
    const w = this.width;
    const h = this.height;
    this.renderer.setSize(w, h);
    for (const cb of this.onResizeCallbacks) {
      cb(w, h);
    }
  };

  private readonly loop = (timestamp: number): void => {
    const rawDt = Math.min((timestamp - this.lastTimestamp) / 1000, 0.05);
    this.lastTimestamp = timestamp;
    this.elapsed += rawDt;

    let inHitstop = false;
    let simDt = rawDt;

    if (this.hitstopRemaining > 0) {
      this.hitstopRemaining = Math.max(0, this.hitstopRemaining - rawDt);
      inHitstop = true;
      simDt = 0;
    }

    if (this.updateFn) {
      this.updateFn(simDt, this.elapsed, inHitstop);
    }

    if (this.renderCamera) {
      this.renderer.render(this.scene, this.renderCamera);
    }

    this.rafId = requestAnimationFrame(this.loop);
  };
}
