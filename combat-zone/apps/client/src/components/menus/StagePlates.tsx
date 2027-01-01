import { useEffect, useRef, type RefObject } from "react";
import type { EngineApi } from "../ArenaViewport";

export interface StagePlate {
  readonly key: string;
  readonly name: string;
  readonly note: string;
  /** Which team they are on, in a team match. */
  readonly side?: "Your team" | "Opponents";
  readonly isReady: boolean;
}

export interface StagePlatesProps {
  readonly plates: readonly StagePlate[];
  readonly engineApiRef: RefObject<EngineApi | null>;
}

/** Names over the characters, moved with the camera without React renders. */
export function StagePlates({ plates, engineApiRef }: StagePlatesProps) {
  const elementsRef = useRef(new Map<string, HTMLLIElement>());

  useEffect(() => {
    let frame = 0;
    const follow = () => {
      for (const label of engineApiRef.current?.getStageLabels() ?? []) {
        const element = elementsRef.current.get(label.key);
        if (element) {
          element.style.transform = `translate(${label.x}px, ${label.y}px) translate(-50%, -100%)`;
          element.style.visibility = "visible";
        }
      }
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [engineApiRef]);

  return (
    <ul className="stage-plates" aria-label="Players">
      {plates.map((plate) => (
        <li
          key={plate.key}
          ref={(element) => {
            if (element) {
              elementsRef.current.set(plate.key, element);
            } else {
              elementsRef.current.delete(plate.key);
            }
          }}
        >
          {plate.side && (
            <em className={plate.side === "Your team" ? "plate-own" : undefined}>
              {plate.side}
            </em>
          )}
          <strong>{plate.name}</strong>
          <span className={plate.isReady ? "plate-ready" : undefined}>
            {plate.note}
          </span>
        </li>
      ))}
    </ul>
  );
}
