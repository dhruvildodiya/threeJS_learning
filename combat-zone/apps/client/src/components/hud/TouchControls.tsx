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
        canSprint={!isAiming}
        onSprint={() => setIsCrouching(false)}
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
              onDrag={look}
            />
            {layout.hasLeftFire && (
              <HoldButton
                id="fire-left"
                layout={layout}
                onPress={() => pressFire("fire-left")}
                onRelease={() => releaseFire("fire-left")}
                onDrag={look}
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
              onDrag={look}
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
  const radius = useRef(1);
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
        return;
      }
      const strafe = (x - origin.x) / Math.min(distance, leash);
      const forward = (origin.y - y) / Math.min(distance, leash);
      const isSprinting =
        canSprint &&
        distance > SPRINT_DISTANCE * radius.current &&
        forward > 0.5;
      if (isSprinting && !wasSprinting.current) {
        onSprint();
      }
      wasSprinting.current = isSprinting;
      getInput()?.move(clampUnit(strafe), clampUnit(forward), isSprinting);
      const reach = Math.min(distance, radius.current);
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
