import {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import type { TouchAction, TouchInput } from "../../player/InputManager";

/** How far the stick travels from its centre, in pixels. */
const STICK_RADIUS = 52;
const STICK_DEAD_ZONE = 9;
/** Pushing past the rim sprints. */
const SPRINT_DISTANCE = STICK_RADIUS * 1.15;
/** Beyond this the stick follows the thumb, so turning back is instant. */
const STICK_LEASH = STICK_RADIUS * 1.4;

export interface TouchControlsProps {
  readonly getInput: () => TouchInput | null;
  readonly isAlive: boolean;
  readonly isLowAmmo: boolean;
  /** Whether there is a score to look at. */
  readonly hasScoreboard: boolean;
  readonly onScoreboard: (isOpen: boolean) => void;
  readonly onPause: () => void;
}

interface DragHandlers {
  readonly onStart?: (x: number, y: number, zone: HTMLElement) => void;
  /** Position, and movement since the last call. */
  readonly onMove?: (x: number, y: number, dx: number, dy: number) => void;
  readonly onEnd?: () => void;
}

/** Follows one finger from touch to release, ignoring any others. */
function useDrag({ onStart, onMove, onEnd }: DragHandlers) {
  const finger = useRef<{ id: number; x: number; y: number } | null>(null);
  const handleEnd = (event: PointerEvent) => {
    if (finger.current?.id === event.pointerId) {
      finger.current = null;
      onEnd?.();
    }
  };
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (finger.current) {
        return;
      }
      // Touches stay with the element they began on; a mouse has to be told.
      if (event.pointerType === "mouse") {
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      const { clientX: x, clientY: y } = event;
      finger.current = { id: event.pointerId, x, y };
      onStart?.(x, y, event.currentTarget);
    },
    onPointerMove: (event: PointerEvent) => {
      const last = finger.current;
      if (last?.id !== event.pointerId) {
        return;
      }
      const { clientX: x, clientY: y } = event;
      finger.current = { id: last.id, x, y };
      onMove?.(x, y, x - last.x, y - last.y);
    },
    onPointerUp: handleEnd,
    onPointerCancel: handleEnd,
    onLostPointerCapture: handleEnd,
  };
}

/** Joystick on the left, looking around on the right, buttons on top of it. */
export function TouchControls({
  getInput,
  isAlive,
  isLowAmmo,
  hasScoreboard,
  onScoreboard,
  onPause,
}: TouchControlsProps) {
  const [isAiming, setIsAiming] = useState(false);
  const [isCrouching, setIsCrouching] = useState(false);

  useEffect(() => {
    if (!isAlive) {
      setIsAiming(false);
      setIsCrouching(false);
    }
  }, [isAlive]);

  useEffect(() => {
    const input = getInput();
    if (isAiming) {
      input?.press("aim");
    } else {
      input?.release("aim");
    }
  }, [isAiming, getInput]);

  useEffect(() => {
    const input = getInput();
    if (isCrouching) {
      input?.press("crouch");
    } else {
      input?.release("crouch");
    }
  }, [isCrouching, getInput]);

  const look = (_x: number, _y: number, dx: number, dy: number) =>
    getInput()?.look(dx, dy);
  const lookDrag = useDrag({ onMove: look });
  const scoreDrag = useDrag({
    onStart: () => onScoreboard(true),
    onEnd: () => onScoreboard(false),
  });

  return (
    <>
      <Joystick
        getInput={getInput}
        canSprint={!isAiming}
        onSprint={() => setIsCrouching(false)}
      />
      <div className="touch-look" {...lookDrag} />

      <div className="touch-buttons">
        <button
          type="button"
          className="touch-button touch-pause"
          aria-label="Pause"
          // A click never comes while the other thumb is down.
          onPointerUp={onPause}
        >
          <Icon>
            <path d="M8 5v14M16 5v14" />
          </Icon>
        </button>
        {hasScoreboard && (
          <button
            type="button"
            className="touch-button touch-score"
            aria-label="Hold for the scoreboard"
            {...scoreDrag}
          >
            <Icon>
              <path d="M5 7h14M5 12h14M5 17h14" />
            </Icon>
          </button>
        )}
        {isAlive && (
          <>
            <HoldButton action="fire" label="Fire" getInput={getInput} onDrag={look}>
              <path d="M12 3c2.4 2.2 3.4 4.8 3.4 8v7H8.6v-7c0-3.2 1-5.8 3.4-8zM8.6 21h6.8" />
            </HoldButton>
            <ToggleButton
              name="aim"
              label="Aim"
              isOn={isAiming}
              onToggle={() => setIsAiming(!isAiming)}
              onDrag={look}
            >
              <circle cx="12" cy="12" r="6.5" />
              <path d="M12 2v5M12 17v5M2 12h5M17 12h5" />
            </ToggleButton>
            <HoldButton
              action="jump"
              label="Jump"
              getInput={getInput}
              onDrag={look}
              onPress={() => setIsCrouching(false)}
            >
              <path d="M5 12l7-7 7 7M5 19l7-7 7 7" />
            </HoldButton>
            <ToggleButton
              name="crouch"
              label="Crouch"
              isOn={isCrouching}
              onToggle={() => setIsCrouching(!isCrouching)}
              onDrag={look}
            >
              <path d="M5 5l7 7 7-7M5 19h14" />
            </ToggleButton>
            <HoldButton
              action="reload"
              label="Reload"
              getInput={getInput}
              isUrgent={isLowAmmo}
            >
              <path d="M19 12a7 7 0 1 1-2.2-5.1M19 3v5h-5" />
            </HoldButton>
          </>
        )}
      </div>
    </>
  );
}

function Joystick({
  getInput,
  canSprint,
  onSprint,
}: {
  readonly getInput: () => TouchInput | null;
  readonly canSprint: boolean;
  readonly onSprint: () => void;
}) {
  const baseRef = useRef<HTMLDivElement | null>(null);
  const knobRef = useRef<HTMLDivElement | null>(null);
  const centre = useRef({ x: 0, y: 0 });
  const wasSprinting = useRef(false);

  // Moves with the thumb many times a second, so it skips React.
  const show = (x: number, y: number, isSprinting: boolean) => {
    const base = baseRef.current;
    if (base) {
      base.style.left = `${centre.current.x}px`;
      base.style.top = `${centre.current.y}px`;
      base.style.bottom = "auto";
      base.classList.toggle("touch-stick-sprint", isSprinting);
    }
    if (knobRef.current) {
      knobRef.current.style.transform = `translate(${x}px, ${y}px)`;
    }
  };

  const drag = useDrag({
    onStart: (x, y) => {
      centre.current = { x, y };
      show(0, 0, false);
      baseRef.current?.classList.add("touch-stick-active");
    },
    onMove: (x, y) => {
      const origin = centre.current;
      const distance = Math.hypot(x - origin.x, y - origin.y);
      if (distance > STICK_LEASH) {
        const pull = 1 - STICK_LEASH / distance;
        origin.x += (x - origin.x) * pull;
        origin.y += (y - origin.y) * pull;
      }
      if (distance < STICK_DEAD_ZONE) {
        getInput()?.move(0, 0, false);
        show(x - origin.x, y - origin.y, false);
        return;
      }
      const strafe = (x - origin.x) / Math.min(distance, STICK_LEASH);
      const forward = (origin.y - y) / Math.min(distance, STICK_LEASH);
      const isSprinting =
        canSprint && distance > SPRINT_DISTANCE && forward > 0.5;
      if (isSprinting && !wasSprinting.current) {
        onSprint();
      }
      wasSprinting.current = isSprinting;
      getInput()?.move(clampUnit(strafe), clampUnit(forward), isSprinting);
      const reach = Math.min(distance, STICK_RADIUS);
      show(strafe * reach, -forward * reach, isSprinting);
    },
    onEnd: () => {
      wasSprinting.current = false;
      getInput()?.move(0, 0, false);
      show(0, 0, false);
      const base = baseRef.current;
      if (base) {
        base.classList.remove("touch-stick-active");
        base.removeAttribute("style");
      }
    },
  });

  return (
    <div className="touch-move" {...drag}>
      <div ref={baseRef} className="touch-stick">
        <div ref={knobRef} />
      </div>
    </div>
  );
}

function clampUnit(value: number): number {
  return Math.max(-1, Math.min(1, value));
}

/** Held for as long as the thumb is down, and turns the view when it slides. */
function HoldButton({
  action,
  label,
  getInput,
  onDrag,
  onPress,
  isUrgent = false,
  children,
}: {
  readonly action: TouchAction;
  readonly label: string;
  readonly getInput: () => TouchInput | null;
  readonly onDrag?: DragHandlers["onMove"];
  readonly onPress?: () => void;
  readonly isUrgent?: boolean;
  readonly children: ReactNode;
}) {
  // Dying removes the button under the thumb, which sends no release.
  useEffect(() => () => getInput()?.release(action), [action, getInput]);
  const drag = useDrag({
    onStart: () => {
      getInput()?.press(action);
      onPress?.();
    },
    onMove: onDrag,
    onEnd: () => getInput()?.release(action),
  });
  return (
    <button
      type="button"
      className={`touch-button touch-${action}${isUrgent ? " touch-urgent" : ""}`}
      aria-label={label}
      {...drag}
    >
      <Icon>{children}</Icon>
    </button>
  );
}

function ToggleButton({
  name,
  label,
  isOn,
  onToggle,
  onDrag,
  children,
}: {
  readonly name: "aim" | "crouch";
  readonly label: string;
  readonly isOn: boolean;
  readonly onToggle: () => void;
  readonly onDrag: DragHandlers["onMove"];
  readonly children: ReactNode;
}) {
  const drag = useDrag({ onStart: onToggle, onMove: onDrag });
  return (
    <button
      type="button"
      className={`touch-button touch-${name}`}
      aria-label={label}
      aria-pressed={isOn}
      {...drag}
    >
      <Icon>{children}</Icon>
    </button>
  );
}

function Icon({ children }: { readonly children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="square"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}
