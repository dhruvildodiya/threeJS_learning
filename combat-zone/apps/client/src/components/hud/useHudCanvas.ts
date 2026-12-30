import { useEffect, useRef, type RefObject } from "react";

/** Draws a round HUD element every frame, without waking React up. */
export function useHudCanvas(
  draw: (context: CanvasRenderingContext2D, size: number) => void
): RefObject<HTMLCanvasElement | null> {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawRef = useRef(draw);
  drawRef.current = draw;

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) {
      return;
    }
    let frame = 0;
    const update = () => {
      const size = canvas.clientWidth;
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      const pixels = Math.round(size * ratio);
      if (canvas.width !== pixels) {
        canvas.width = canvas.height = pixels;
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, size, size);
      drawRef.current(context, size);
      frame = requestAnimationFrame(update);
    };
    update();
    return () => cancelAnimationFrame(frame);
  }, []);

  return canvasRef;
}
