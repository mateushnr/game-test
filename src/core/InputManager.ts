import * as THREE from 'three';

const INPUT_BUFFER_WINDOW_SEC = 0.14;

export class InputManager {
  private readonly domElement: HTMLElement;
  private readonly keysDown = new Set<string>();
  private readonly mouseNdc = new THREE.Vector2(0, 0);
  private readonly raycaster = new THREE.Raycaster();
  private readonly groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  public readonly aimWorldPoint = new THREE.Vector3(0, 0, -1);
  public hasAimPoint = false;
  public isLeftMouseDown = false;
  public isRightMouseDown = false;

  private combatEnabled = false;

  private attackBuffer = 0;
  private skillBuffer = 0;
  private npBuffer = 0;
  private dashBuffer = 0;
  private parryBuffer = 0;

  constructor(domElement: HTMLElement) {
    this.domElement = domElement;

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    domElement.addEventListener('pointermove', this.handlePointerMove);
    domElement.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointerup', this.handlePointerUp);
    domElement.addEventListener('contextmenu', this.handleContextMenu);
  }

  public setCombatEnabled(enabled: boolean): void {
    if (this.combatEnabled === enabled) return;
    this.combatEnabled = enabled;
    this.clearActionBuffers();
    if (!enabled) {
      this.isLeftMouseDown = false;
      this.isRightMouseDown = false;
    }
  }

  public resetAll(): void {
    this.keysDown.clear();
    this.isLeftMouseDown = false;
    this.isRightMouseDown = false;
    this.clearActionBuffers();
  }

  public update(dt: number, camera: THREE.Camera): void {
    if (this.attackBuffer > 0) this.attackBuffer = Math.max(0, this.attackBuffer - dt);
    if (this.skillBuffer > 0) this.skillBuffer = Math.max(0, this.skillBuffer - dt);
    if (this.npBuffer > 0) this.npBuffer = Math.max(0, this.npBuffer - dt);
    if (this.dashBuffer > 0) this.dashBuffer = Math.max(0, this.dashBuffer - dt);
    if (this.parryBuffer > 0) this.parryBuffer = Math.max(0, this.parryBuffer - dt);

    // Raycast mouse cursor onto arena ground plane (Y = 0), with horizon-safe fallback for lower 3rd-person pitch
    this.raycaster.setFromCamera(this.mouseNdc, camera);
    const ray = this.raycaster.ray;
    const hit = ray.direction.y < -0.025 ? ray.intersectPlane(this.groundPlane, this.aimWorldPoint) : null;

    if (hit !== null && this.aimWorldPoint.distanceToSquared(ray.origin) <= 75 * 75) {
      this.hasAimPoint = true;
    } else {
      // Cursor aimed near or above the mountain horizon: project forward horizontally onto Y = 0
      const horizLen = Math.hypot(ray.direction.x, ray.direction.z);
      if (horizLen > 1e-4) {
        const projDist = 36;
        this.aimWorldPoint.set(
          ray.origin.x + (ray.direction.x / horizLen) * projDist,
          0,
          ray.origin.z + (ray.direction.z / horizLen) * projDist
        );
        this.hasAimPoint = true;
      } else {
        this.hasAimPoint = false;
      }
    }
  }

  public clearActionBuffers(): void {
    this.attackBuffer = 0;
    this.skillBuffer = 0;
    this.npBuffer = 0;
    this.dashBuffer = 0;
    this.parryBuffer = 0;
  }

  /**
   * Returns raw 2D movement axes from WASD: x = right (+1) / left (-1), y = forward (+1) / back (-1).
   */
  public getMoveAxes(out = new THREE.Vector2()): THREE.Vector2 {
    if (!this.combatEnabled) {
      return out.set(0, 0);
    }
    let x = 0;
    let y = 0;
    if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) x += 1;
    if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) x -= 1;
    if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) y += 1;
    if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) y -= 1;
    out.set(x, y);
    if (out.lengthSq() > 1) out.normalize();
    return out;
  }

  public consumeAttack(): boolean {
    if (this.attackBuffer > 0) {
      this.attackBuffer = 0;
      return true;
    }
    return false;
  }

  public consumeSkill(): boolean {
    if (this.skillBuffer > 0) {
      this.skillBuffer = 0;
      return true;
    }
    return false;
  }

  public consumeNp(): boolean {
    if (this.npBuffer > 0) {
      this.npBuffer = 0;
      return true;
    }
    return false;
  }

  public consumeDash(): boolean {
    if (this.dashBuffer > 0) {
      this.dashBuffer = 0;
      return true;
    }
    return false;
  }

  public consumeParry(): boolean {
    if (this.parryBuffer > 0) {
      this.parryBuffer = 0;
      return true;
    }
    return false;
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.domElement.removeEventListener('pointermove', this.handlePointerMove);
    this.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointerup', this.handlePointerUp);
    this.domElement.removeEventListener('contextmenu', this.handleContextMenu);
  }

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    if (this.combatEnabled && (e.code === 'Space' || e.code === 'Tab')) {
      e.preventDefault();
    }

    const wasDown = this.keysDown.has(e.code);
    this.keysDown.add(e.code);

    if (!wasDown && this.combatEnabled) {
      if (e.code === 'Space') {
        this.dashBuffer = INPUT_BUFFER_WINDOW_SEC;
      } else if (e.code === 'KeyQ' || e.code === 'KeyE') {
        this.skillBuffer = INPUT_BUFFER_WINDOW_SEC;
      } else if (e.code === 'KeyR') {
        this.npBuffer = INPUT_BUFFER_WINDOW_SEC;
      }
    }
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    this.keysDown.delete(e.code);
  };

  private readonly handleBlur = (): void => {
    this.keysDown.clear();
    this.isLeftMouseDown = false;
    this.isRightMouseDown = false;
    this.clearActionBuffers();
  };

  private readonly handlePointerMove = (e: PointerEvent): void => {
    const rect = this.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.mouseNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.mouseNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  };

  private readonly handlePointerDown = (e: PointerEvent): void => {
    this.handlePointerMove(e);
    if (!this.combatEnabled) return;
    if (e.button === 0) {
      this.isLeftMouseDown = true;
      this.attackBuffer = INPUT_BUFFER_WINDOW_SEC;
    } else if (e.button === 2) {
      this.isRightMouseDown = true;
      this.parryBuffer = INPUT_BUFFER_WINDOW_SEC;
    }
  };

  private readonly handlePointerUp = (e: PointerEvent): void => {
    if (e.button === 0) {
      this.isLeftMouseDown = false;
    } else if (e.button === 2) {
      this.isRightMouseDown = false;
    }
  };

  private readonly handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };
}
