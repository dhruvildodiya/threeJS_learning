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

/** Slot number, or a relative request resolved by the engine. */
export type WeaponSlotRequest = number | "next" | "previous" | "last";

/** Shift released sooner than this is a tap, which keeps sprint on. */
const SPRINT_TAP_MS = 250;

export class InputManager {
  private readonly canvas: HTMLCanvasElement;
  private readonly pressedKeys = new Set<string>();
  private mouseDeltaX = 0;
  private mouseDeltaY = 0;
  private requestedWeaponSlot: WeaponSlotRequest | null = null;
  private fireHeld = false;
  private fireJustPressed = false;
  private aimHeld = false;
  private reloadRequested = false;
  private pointerLocked = false;
  /** Remembers a Space tap too short for any physics step to see it held. */
  private jumpQueued = false;
  /**
   * Sprint started by tapping Shift; lasts until W is released. Many keyboards
   * cannot report Shift+W+Space together, which makes sprint-jumping impossible
   * if Shift has to be held.
   */
  private sprintLatched = false;
  private shiftDownAtMs = 0;
  private lastWheelAtMs = 0;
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
    this.canvas.addEventListener("wheel", this.handleWheel, { passive: false });
    window.addEventListener("mouseup", this.handleMouseUp);
  }

  isPointerLocked(): boolean {
    return this.pointerLocked;
  }

  requestPointerLock(): void {
    if (this.isDisposed || document.pointerLockElement === this.canvas) {
      return;
    }
    // Browsers refuse for about a second after Esc; the menu stays up to retry.
    Promise.resolve(this.canvas.requestPointerLock()).catch(() => undefined);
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
        this.sprintLatched ||
        this.pressedKeys.has("ShiftLeft") ||
        this.pressedKeys.has("ShiftRight"),
      crouch:
        // Not Ctrl: Ctrl+W (crouch-walking forward) closes the browser tab.
        this.pressedKeys.has("KeyC"),
      jump: this.jumpQueued || this.pressedKeys.has("Space"),
    };
  }

  /** Call once a physics step has used the movement input. */
  consumeJump(): void {
    this.jumpQueued = false;
  }

  consumeMouseDelta(): { x: number; y: number } {
    const delta = { x: this.mouseDeltaX, y: this.mouseDeltaY };
    this.mouseDeltaX = 0;
    this.mouseDeltaY = 0;
    return delta;
  }

  consumeWeaponSlotRequest(): WeaponSlotRequest | null {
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
    this.canvas.removeEventListener("wheel", this.handleWheel);
    window.removeEventListener("mouseup", this.handleMouseUp);
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (event.target instanceof HTMLInputElement) {
      return;
    }
    this.pressedKeys.add(event.code);
    if (this.pointerLocked && event.code === "Space") {
      event.preventDefault();
      if (!event.repeat) {
        this.jumpQueued = true;
      }
    }

    if (!event.repeat) {
      if (event.code === "ShiftLeft" || event.code === "ShiftRight") {
        this.shiftDownAtMs = event.timeStamp;
      } else if (event.code === "KeyC") {
        this.sprintLatched = false;
      } else if (event.code === "KeyR") {
        this.reloadRequested = true;
      } else if (event.code === "KeyQ") {
        this.requestedWeaponSlot = "last";
      } else {
        const digitMatch = /^Digit([1-9])$/.exec(event.code);
        if (digitMatch) {
          this.requestedWeaponSlot = Number(digitMatch[1]);
        }
      }
    }
  };

  private readonly handleKeyUp = (event: KeyboardEvent): void => {
    const wasPressed = this.pressedKeys.delete(event.code);
    if (event.code === "KeyW") {
      this.sprintLatched = false;
    } else if (
      wasPressed &&
      (event.code === "ShiftLeft" || event.code === "ShiftRight")
    ) {
      const isTap = event.timeStamp - this.shiftDownAtMs < SPRINT_TAP_MS;
      // Tap again to go back to walking; a long hold ends sprint on release.
      this.sprintLatched =
        isTap &&
        !this.sprintLatched &&
        this.pointerLocked &&
        this.pressedKeys.has("KeyW") &&
        !this.pressedKeys.has("KeyC");
    }
  };

  private readonly handleWindowBlur = (): void => {
    this.pressedKeys.clear();
    this.jumpQueued = false;
    this.sprintLatched = false;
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
      this.jumpQueued = false;
      this.sprintLatched = false;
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

  private readonly handleWheel = (event: WheelEvent): void => {
    if (!this.pointerLocked) {
      return;
    }
    event.preventDefault();
    // Trackpads and free-spinning wheels send many events per gesture.
    const now = performance.now();
    if (event.deltaY === 0 || now - this.lastWheelAtMs < 140) {
      return;
    }
    this.lastWheelAtMs = now;
    this.requestedWeaponSlot = event.deltaY > 0 ? "next" : "previous";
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
