export interface MovementInputState {
  forward: number;
  strafe: number;
  sprint: boolean;
  crouch: boolean;
  jump: boolean;
}

export interface WeaponInputState {
  fireHeld: boolean;
  fireJustPressed: boolean;
  aimHeld: boolean;
  reloadRequested: boolean;
}

export class InputManager {
  private readonly canvas: HTMLCanvasElement;
  private readonly pressedKeys = new Set<string>();
  private mouseDeltaX = 0;
  private mouseDeltaY = 0;
  private requestedWeaponSlot: number | null = null;
  private fireHeld = false;
  private fireJustPressed = false;
  private aimHeld = false;
  private reloadRequested = false;
  private pointerLocked = false;
  private onPointerLockChangeCallback?: (locked: boolean) => void;
  private isDisposed = false;

  constructor(
    canvas: HTMLCanvasElement,
    onPointerLockChange?: (locked: boolean) => void
  ) {
    this.canvas = canvas;
    this.onPointerLockChangeCallback = onPointerLockChange;

    window.addEventListener("keydown", this.handleKeyDown);
    window.addEventListener("keyup", this.handleKeyUp);
    window.addEventListener("blur", this.handleWindowBlur);
    document.addEventListener("pointerlockchange", this.handlePointerLockChange);
    document.addEventListener("mousemove", this.handleMouseMove);
    this.canvas.addEventListener("mousedown", this.handleMouseDown);
    this.canvas.addEventListener("contextmenu", this.handleContextMenu);
    window.addEventListener("mouseup", this.handleMouseUp);
  }

  isPointerLocked(): boolean {
    return this.pointerLocked;
  }

  requestPointerLock(): void {
    if (this.isDisposed || document.pointerLockElement === this.canvas) {
      return;
    }
    void this.canvas.requestPointerLock();
  }

  exitPointerLock(): void {
    if (document.pointerLockElement === this.canvas) {
      document.exitPointerLock();
    }
  }

  getMovementInput(): MovementInputState {
    if (!this.pointerLocked) {
      return {
        forward: 0,
        strafe: 0,
        sprint: false,
        crouch: false,
        jump: false,
      };
    }

    const forward =
      (this.pressedKeys.has("KeyW") ? 1 : 0) -
      (this.pressedKeys.has("KeyS") ? 1 : 0);
    const strafe =
      (this.pressedKeys.has("KeyD") ? 1 : 0) -
      (this.pressedKeys.has("KeyA") ? 1 : 0);

    return {
      forward,
      strafe,
      sprint:
        this.pressedKeys.has("ShiftLeft") ||
        this.pressedKeys.has("ShiftRight"),
      crouch:
        this.pressedKeys.has("ControlLeft") ||
        this.pressedKeys.has("ControlRight"),
      jump: this.pressedKeys.has("Space"),
    };
  }

  consumeMouseDelta(): { x: number; y: number } {
    const delta = { x: this.mouseDeltaX, y: this.mouseDeltaY };
    this.mouseDeltaX = 0;
    this.mouseDeltaY = 0;
    return delta;
  }

  consumeWeaponSlotRequest(): number | null {
    const slot = this.requestedWeaponSlot;
    this.requestedWeaponSlot = null;
    return slot;
  }

  consumeWeaponInput(): WeaponInputState {
    if (!this.pointerLocked) {
      this.fireHeld = false;
      this.fireJustPressed = false;
      this.aimHeld = false;
      this.reloadRequested = false;
      return {
        fireHeld: false,
        fireJustPressed: false,
        aimHeld: false,
        reloadRequested: false,
      };
    }

    const state: WeaponInputState = {
      fireHeld: this.fireHeld,
      fireJustPressed: this.fireJustPressed,
      aimHeld: this.aimHeld,
      reloadRequested: this.reloadRequested,
    };
    this.fireJustPressed = false;
    this.reloadRequested = false;
    return state;
  }

  dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    this.exitPointerLock();
    this.pressedKeys.clear();

    window.removeEventListener("keydown", this.handleKeyDown);
    window.removeEventListener("keyup", this.handleKeyUp);
    window.removeEventListener("blur", this.handleWindowBlur);
    document.removeEventListener(
      "pointerlockchange",
      this.handlePointerLockChange
    );
    document.removeEventListener("mousemove", this.handleMouseMove);
    this.canvas.removeEventListener("mousedown", this.handleMouseDown);
    this.canvas.removeEventListener("contextmenu", this.handleContextMenu);
    window.removeEventListener("mouseup", this.handleMouseUp);
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (event.target instanceof HTMLInputElement) {
      return;
    }
    this.pressedKeys.add(event.code);

    if (!event.repeat) {
      if (event.code === "KeyR") {
        this.reloadRequested = true;
      } else {
        const digitMatch = /^Digit([1-9])$/.exec(event.code);
        if (digitMatch) {
          this.requestedWeaponSlot = Number(digitMatch[1]);
        }
      }
    }
  };

  private readonly handleKeyUp = (event: KeyboardEvent): void => {
    this.pressedKeys.delete(event.code);
  };

  private readonly handleWindowBlur = (): void => {
    this.pressedKeys.clear();
    this.fireHeld = false;
    this.fireJustPressed = false;
    this.aimHeld = false;
    this.reloadRequested = false;
  };

  private readonly handlePointerLockChange = (): void => {
    const locked = document.pointerLockElement === this.canvas;
    this.pointerLocked = locked;
    if (!locked) {
      this.pressedKeys.clear();
      this.mouseDeltaX = 0;
      this.mouseDeltaY = 0;
      this.fireHeld = false;
      this.fireJustPressed = false;
      this.aimHeld = false;
      this.reloadRequested = false;
    }
    this.onPointerLockChangeCallback?.(locked);
  };

  private readonly handleMouseDown = (event: MouseEvent): void => {
    if (!this.pointerLocked) {
      return;
    }
    if (event.button === 0) {
      this.fireHeld = true;
      this.fireJustPressed = true;
    } else if (event.button === 2) {
      this.aimHeld = true;
    }
  };

  private readonly handleMouseUp = (event: MouseEvent): void => {
    if (event.button === 0) {
      this.fireHeld = false;
    } else if (event.button === 2) {
      this.aimHeld = false;
    }
  };

  private readonly handleContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
  };

  private readonly handleMouseMove = (event: MouseEvent): void => {
    if (!this.pointerLocked) {
      return;
    }
    this.mouseDeltaX += event.movementX;
    this.mouseDeltaY += event.movementY;
  };
}
