import {
  codeOf,
  DEFAULT_BINDINGS,
  type Action,
  type KeyBindings,
} from "./keyBindings";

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

const WEAPON_ACTIONS = [
  "weapon1",
  "weapon2",
  "weapon3",
  "weapon4",
  "weapon5",
  "weapon6",
] as const satisfies readonly Action[];

/** Sprint released sooner than this is a tap, which keeps it on. */
const SPRINT_TAP_MS = 250;

export class InputManager {
  private readonly canvas: HTMLCanvasElement;
  private bindings = DEFAULT_BINDINGS;
  /** Keys and mouse buttons held down, as codes. */
  private readonly pressedKeys = new Set<string>();
  private mouseDeltaX = 0;
  private mouseDeltaY = 0;
  private requestedWeaponSlot: WeaponSlotRequest | null = null;
  private fireJustPressed = false;
  private reloadRequested = false;
  private pointerLocked = false;
  /** Remembers a Space tap too short for any physics step to see it held. */
  private jumpQueued = false;
  /**
   * Sprint started by a tap; lasts until forward is released. Many keyboards
   * cannot report Shift+W+Space together, which makes sprint-jumping impossible
   * if Shift has to be held.
   */
  private sprintLatched = false;
  private sprintDownAtMs = 0;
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

  setBindings(bindings: KeyBindings): void {
    this.bindings = bindings;
  }

  private isHeld(action: Action): boolean {
    return this.pressedKeys.has(this.bindings[action]);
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

    return {
      forward: Number(this.isHeld("forward")) - Number(this.isHeld("back")),
      strafe: Number(this.isHeld("right")) - Number(this.isHeld("left")),
      sprint: this.sprintLatched || this.isHeld("sprint"),
      crouch: this.isHeld("crouch"),
      jump: this.jumpQueued || this.isHeld("jump"),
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
      this.fireJustPressed = false;
      this.reloadRequested = false;
      return {
        fireHeld: false,
        fireJustPressed: false,
        aimHeld: false,
        reloadRequested: false,
      };
    }

    const state: WeaponInputState = {
      fireHeld: this.isHeld("fire"),
      fireJustPressed: this.fireJustPressed,
      aimHeld: this.isHeld("aim"),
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
    const code = codeOf(event);
    if (
      this.pointerLocked &&
      !event.ctrlKey &&
      !event.metaKey &&
      Object.values(this.bindings).includes(code)
    ) {
      // Space scrolls, Tab moves the focus, ' and / open a search bar.
      event.preventDefault();
    }
    if (!event.repeat) {
      this.press(code, event.timeStamp);
    }
  };

  private readonly handleKeyUp = (event: KeyboardEvent): void => {
    this.release(codeOf(event), event.timeStamp);
  };

  private press(code: string, timeStamp: number): void {
    this.pressedKeys.add(code);
    const { bindings } = this;
    if (code === bindings.jump) {
      this.jumpQueued = this.pointerLocked;
    } else if (code === bindings.sprint) {
      this.sprintDownAtMs = timeStamp;
    } else if (code === bindings.crouch) {
      this.sprintLatched = false;
    } else if (code === bindings.fire) {
      this.fireJustPressed = true;
    } else if (code === bindings.reload) {
      this.reloadRequested = true;
    } else if (code === bindings.lastWeapon) {
      this.requestedWeaponSlot = "last";
    } else {
      const slot = WEAPON_ACTIONS.findIndex((action) => code === bindings[action]);
      if (slot >= 0) {
        this.requestedWeaponSlot = slot + 1;
      }
    }
  }

  private release(code: string, timeStamp: number): void {
    const wasPressed = this.pressedKeys.delete(code);
    if (code === this.bindings.forward) {
      this.sprintLatched = false;
    } else if (wasPressed && code === this.bindings.sprint) {
      const isTap = timeStamp - this.sprintDownAtMs < SPRINT_TAP_MS;
      // Tap again to go back to walking; a long hold ends sprint on release.
      this.sprintLatched =
        isTap &&
        !this.sprintLatched &&
        this.pointerLocked &&
        this.isHeld("forward") &&
        !this.isHeld("crouch");
    }
  }

  private readonly handleWindowBlur = (): void => {
    this.pressedKeys.clear();
    this.jumpQueued = false;
    this.sprintLatched = false;
    this.fireJustPressed = false;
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
        this.fireJustPressed = false;
        this.reloadRequested = false;
    }
    this.onPointerLockChangeCallback?.(locked);
  };

  private readonly handleMouseDown = (event: MouseEvent): void => {
    if (!this.pointerLocked) {
      return;
    }
    // Thumb buttons would go back a page, the middle one starts scrolling.
    event.preventDefault();
    this.press(codeOf(event), event.timeStamp);
  };

  private readonly handleMouseUp = (event: MouseEvent): void => {
    if (this.pointerLocked) {
      event.preventDefault();
    }
    this.release(codeOf(event), event.timeStamp);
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
