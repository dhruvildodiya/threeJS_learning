import { useRef, type PointerEvent } from "react";

export interface DragHandlers {
  readonly onStart?: (x: number, y: number, zone: HTMLElement) => void;
  /** Position, and movement since the last call. */
  readonly onMove?: (x: number, y: number, dx: number, dy: number) => void;
  readonly onEnd?: () => void;
}

/** Follows one finger from touch to release, ignoring any others. */
export function useDrag({ onStart, onMove, onEnd }: DragHandlers) {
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
