import { useEffect, useRef, useState } from "react";
import type { TouchInput } from "../../player/InputManager";
import type { TouchButtonId, TouchLayout } from "../../touchLayout";
import { TouchButton } from "./TouchButton";
import { useDrag, type DragHandlers } from "./useDrag";

/** Distances from the centre of the stick, as a share of its radius. */
const STICK_DEAD_ZONE = 0.17;
/** Pushing past the rim sprints. */
const SPRINT_DISTANCE = 1.15;
/** Beyond this the stick follows the thumb, so turning back is instant. */
const STICK_LEASH = 1.4;
/** How much further up than the start of a sprint the lock sits. */
const LOCK_DISTANCE = 1.2;
/** Close enough to the lock to snap onto it. */
const LOCK_REACH = 0.4;
/** Any higher and the lock would leave the screen, in pixels. */
const LOCK_MIN_Y = 28;
/** With less room than this above the thumb, sprinting would lock by accident. */
const LOCK_MIN_DISTANCE = 0.8;

/** Peek buttons held longer than this let go with the thumb, in milliseconds. */
const PEEK_HOLD_MS = 300;

export interface TouchControlsProps {
  readonly getInput: () => TouchInput | null;
  readonly layout: TouchLayout;
  readonly isAlive: boolean;
  readonly isLowAmmo: boolean;
  /** Whether there is a score to look at. */
  readonly hasScoreboard: boolean;
  readonly onScoreboard: (isOpen: boolean) => void;
  readonly onPause: () => void;
}

/** Joystick on the left, looking around on the right, buttons on top of it. */
export function TouchControls({
  getInput,
  layout,
  isAlive,
  isLowAmmo,
  hasScoreboard,
  onScoreboard,
  onPause,
}: TouchControlsProps) {
  const [isAiming, setIsAiming] = useState(false);
  const [isCrouching, setIsCrouching] = useState(false);
  const [peek, setPeek] = useState<-1 | 0 | 1>(0);
  const peekedAt = useRef(0);

  useEffect(() => {
    if (!isAlive) {
      setIsAiming(false);
      setIsCrouching(false);
      setPeek(0);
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

  useEffect(() => {
    const input = getInput();
    input?.release("peekLeft");
    input?.release("peekRight");
    if (peek !== 0) {
      input?.press(peek < 0 ? "peekLeft" : "peekRight");
    }
  }, [peek, getInput]);

  const look = (_x: number, _y: number, dx: number, dy: number) =>
    getInput()?.look(dx, dy);
  const lookDrag = useDrag({ onMove: look });
  const lookAtSpeed =
    (speed: number): DragHandlers["onMove"] =>
    (_x, _y, dx, dy) =>
      getInput()?.look(dx * speed, dy * speed);
  const lookFromFire = lookAtSpeed(layout.dragSpeeds.fire);
  // With two fire buttons, letting go of one must not stop the other.
  const heldFire = useRef(new Set<TouchButtonId>());
  const pressFire = (id: TouchButtonId) => {
    heldFire.current.add(id);
    getInput()?.press("fire");
  };
  const releaseFire = (id: TouchButtonId) => {
    if (heldFire.current.delete(id) && heldFire.current.size === 0) {
      getInput()?.release("fire");
    }
  };
  const scoreDrag = useDrag({
    onStart: () => onScoreboard(true),
    onEnd: () => onScoreboard(false),
  });

  return (
    <>
      <Joystick
        getInput={getInput}
        isAlive={isAlive}
        canSprint={!isAiming}
        stopsSprint={isCrouching || peek !== 0}
        onSprint={() => {
          setIsCrouching(false);
          setPeek(0);
        }}
      />
      <div className="touch-look" {...lookDrag} />

      <div className="touch-buttons">
        {isAlive && (
          <>
            <HoldButton
              id="fire"
              layout={layout}
              onPress={() => pressFire("fire")}
              onRelease={() => releaseFire("fire")}
              onDrag={lookFromFire}
            />
            {layout.hasLeftFire && (
              <HoldButton
                id="fire-left"
                layout={layout}
                onPress={() => pressFire("fire-left")}
                onRelease={() => releaseFire("fire-left")}
                onDrag={lookFromFire}
              />
            )}
            <ToggleButton
              id="aim"
              layout={layout}
              isOn={isAiming}
              onPress={() => setIsAiming(layout.holdToAim || !isAiming)}
              onRelease={
                layout.holdToAim ? () => setIsAiming(false) : undefined
              }
              onDrag={lookAtSpeed(layout.dragSpeeds.aim)}
            />
            <HoldButton
              id="jump"
              layout={layout}
              onPress={() => {
                getInput()?.press("jump");
                setIsCrouching(false);
              }}
              onRelease={() => getInput()?.release("jump")}
              onDrag={look}
            />
            <ToggleButton
              id="crouch"
              layout={layout}
              isOn={isCrouching}
              onPress={() => setIsCrouching(!isCrouching)}
              onDrag={look}
            />
            {([-1, 1] as const).map((side) => (
              <ToggleButton
                key={side}
                id={side < 0 ? "peek-left" : "peek-right"}
                layout={layout}
                isOn={peek === side}
                onPress={() => {
                  peekedAt.current = performance.now();
                  setPeek(peek === side ? 0 : side);
                }}
                // A tap keeps leaning, so the thumb is free to shoot.
                onRelease={() => {
                  if (performance.now() - peekedAt.current > PEEK_HOLD_MS) {
                    setPeek(0);
                  }
                }}
                onDrag={look}
              />
            ))}
            <HoldButton
              id="reload"
              layout={layout}
              onPress={() => getInput()?.press("reload")}
              onRelease={() => getInput()?.release("reload")}
              isUrgent={isLowAmmo}
            />
          </>
        )}
        {hasScoreboard && (
          <TouchButton
            id="score"
            layout={layout}
            aria-label="Hold for the scoreboard"
            {...scoreDrag}
          />
        )}
        {/* Last, so no other button can cover it. */}
        <TouchButton
          id="pause"
          layout={layout}
          // A click never comes while the other thumb is down.
          onPointerUp={onPause}
        />
      </div>
    </>
  );
}

function Joystick({
  getInput,
  isAlive,
  canSprint,
  stopsSprint,
  onSprint,
}: {
  readonly getInput: () => TouchInput | null;
  readonly isAlive: boolean;
  readonly canSprint: boolean;
  /** Crouching and leaning end a locked sprint. */
  readonly stopsSprint: boolean;
  readonly onSprint: () => void;
}) {
  const baseRef = useRef<HTMLDivElement | null>(null);
  const knobRef = useRef<HTMLDivElement | null>(null);
  const lockRef = useRef<HTMLDivElement | null>(null);
  const centre = useRef({ x: 0, y: 0 });
  const radius = useRef(1);
  const wasSprinting = useRef(false);
  /** Where the lock is while a sprint could still be locked. */
  const lockY = useRef(0);
  const hasLock = useRef(false);
  const isOnLock = useRef(false);
  /** Keeps running forward with the thumb off the stick. */
  const [isLocked, setIsLocked] = useState(false);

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

  const showLock = (x: number, isSprinting: boolean, isOn: boolean) => {
    const lock = lockRef.current;
    if (lock) {
      lock.classList.toggle("touch-lock-visible", isSprinting);
      lock.classList.toggle("touch-lock-on", isOn);
      lock.style.left = `${x}px`;
      lock.style.top = `${lockY.current}px`;
    }
    if (isOn && !isOnLock.current) {
      navigator.vibrate?.(15);
    }
    isOnLock.current = isOn;
  };

  /** Back to its corner, pushed up if it stays locked. */
  const rest = (staysLocked: boolean) => {
    wasSprinting.current = false;
    show(0, staysLocked ? radius.current * -0.6 : 0, staysLocked);
    showLock(0, false, false);
    baseRef.current?.classList.remove("touch-stick-active");
    baseRef.current?.removeAttribute("style");
    setIsLocked(staysLocked);
  };

  useEffect(() => {
    if (!isLocked) {
      return;
    }
    // Aiming slows to a walk; the sprint is back when the scope closes.
    getInput()?.move(0, 1, canSprint);
  }, [isLocked, canSprint, getInput]);

  const unlock = useRef(() => {});
  useEffect(() => {
    unlock.current = () => {
      if (isLocked) {
        getInput()?.move(0, 0, false);
        rest(false);
      }
    };
  });
  useEffect(() => {
    if (!isAlive || stopsSprint) {
      unlock.current();
    }
  }, [isAlive, stopsSprint]);
  useEffect(() => {
    // The game lets go of every control then, so the stick must too.
    const handleBlur = () => unlock.current();
    window.addEventListener("blur", handleBlur);
    return () => window.removeEventListener("blur", handleBlur);
  }, []);
  // A locked sprint must not outlive the stick, as when the results come up.
  useEffect(() => () => getInput()?.move(0, 0, false), [getInput]);

  const drag = useDrag({
    onStart: (x, y) => {
      setIsLocked(false);
      getInput()?.move(0, 0, false);
      centre.current = { x, y };
      radius.current = (baseRef.current?.offsetWidth ?? 2) / 2;
      show(0, 0, false);
      baseRef.current?.classList.add("touch-stick-active");
    },
    onMove: (x, y) => {
      const origin = centre.current;
      const distance = Math.hypot(x - origin.x, y - origin.y);
      const leash = STICK_LEASH * radius.current;
      if (distance > leash) {
        const pull = 1 - leash / distance;
        origin.x += (x - origin.x) * pull;
        origin.y += (y - origin.y) * pull;
      }
      if (distance < STICK_DEAD_ZONE * radius.current) {
        getInput()?.move(0, 0, false);
        show(x - origin.x, y - origin.y, false);
        showLock(x, false, false);
        wasSprinting.current = false;
        return;
      }
      const strafe = (x - origin.x) / Math.min(distance, leash);
      const forward = (origin.y - y) / Math.min(distance, leash);
      const isSprinting =
        canSprint &&
        distance > SPRINT_DISTANCE * radius.current &&
        forward > 0.5;
      if (isSprinting && !wasSprinting.current) {
        lockY.current = Math.max(
          LOCK_MIN_Y,
          y - LOCK_DISTANCE * radius.current
        );
        hasLock.current =
          y - lockY.current >= LOCK_MIN_DISTANCE * radius.current;
        onSprint();
      }
      wasSprinting.current = isSprinting;
      getInput()?.move(clampUnit(strafe), clampUnit(forward), isSprinting);
      const reach = Math.min(distance, radius.current);
      show(strafe * reach, -forward * reach, isSprinting);
      showLock(
        x,
        isSprinting && hasLock.current,
        isSprinting &&
          hasLock.current &&
          y <= lockY.current + LOCK_REACH * radius.current
      );
    },
    onEnd: () => {
      const staysLocked = isOnLock.current && isAlive;
      if (!staysLocked) {
        getInput()?.move(0, 0, false);
      }
      rest(staysLocked);
    },
  });

  return (
    <div className="touch-move" {...drag}>
      <div
        ref={baseRef}
        className="touch-stick"
        role={isLocked ? "status" : undefined}
        aria-label={isLocked ? "Sprint locked" : undefined}
      >
        <div ref={knobRef}>{isLocked && <LockIcon />}</div>
      </div>
      <div ref={lockRef} className="touch-lock">
        <LockIcon />
      </div>
    </div>
  );
}

function LockIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="square"
      aria-hidden="true"
    >
      <path d="M5 11h14v9H5zM8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

function clampUnit(value: number): number {
  return Math.max(-1, Math.min(1, value));
}

/** Held for as long as the thumb is down, and turns the view when it slides. */
function HoldButton({
  id,
  layout,
  onPress,
  onRelease,
  onDrag,
  isUrgent = false,
}: {
  readonly id: TouchButtonId;
  readonly layout: TouchLayout;
  readonly onPress: () => void;
  readonly onRelease: () => void;
  readonly onDrag?: DragHandlers["onMove"];
  readonly isUrgent?: boolean;
}) {
  // Dying removes the button under the thumb, which sends no release.
  const release = useRef(onRelease);
  useEffect(() => {
    release.current = onRelease;
  });
  useEffect(() => () => release.current(), []);
  const drag = useDrag({
    onStart: onPress,
    onMove: onDrag,
    onEnd: onRelease,
  });
  return (
    <TouchButton
      id={id}
      layout={layout}
      className={isUrgent ? "touch-urgent" : ""}
      {...drag}
    />
  );
}

function ToggleButton({
  id,
  layout,
  isOn,
  onPress,
  onRelease,
  onDrag,
}: {
  readonly id: TouchButtonId;
  readonly layout: TouchLayout;
  readonly isOn: boolean;
  readonly onPress: () => void;
  readonly onRelease?: () => void;
  readonly onDrag: DragHandlers["onMove"];
}) {
  const drag = useDrag({
    onStart: onPress,
    onMove: onDrag,
    onEnd: onRelease,
  });
  return (
    <TouchButton id={id} layout={layout} aria-pressed={isOn} {...drag} />
  );
}
