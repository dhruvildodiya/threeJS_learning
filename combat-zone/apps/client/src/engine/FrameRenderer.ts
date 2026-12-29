import * as THREE from "three";
import { GlowPipeline } from "./GlowPipeline";
import type { GraphicsQuality } from "../settings";

const MAX_PIXEL_RATIO: Readonly<Record<GraphicsQuality, number>> = {
  low: 1,
  high: 1.5,
};

/** Keeps large or 4K windows within a 60 fps frame on an M1. */
const MAX_PIXELS = 2_600_000;

/** Low draws straight to the screen; High adds glow around the neon. */
export class FrameRenderer {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.Camera;
  private quality: GraphicsQuality = "high";
  private glow: GlowPipeline | null = null;
  private width = 1;
  private height = 1;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    const size = renderer.getSize(new THREE.Vector2());
    this.width = size.x;
    this.height = size.y;
  }

  setQuality(quality: GraphicsQuality): void {
    if (this.quality !== quality) {
      this.quality = quality;
      if (quality === "low") {
        this.glow?.dispose();
        this.glow = null;
      }
      this.setSize(this.width, this.height);
    }
  }

  setSize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    const pixelRatio = Math.min(
      window.devicePixelRatio,
      MAX_PIXEL_RATIO[this.quality],
      Math.sqrt(MAX_PIXELS / Math.max(1, width * height))
    );
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
    this.glow?.setSize(this.renderer);
  }

  render(): void {
    if (this.quality === "low") {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    if (!this.glow) {
      this.glow = new GlowPipeline();
      this.glow.setSize(this.renderer);
    }
    this.glow.render(this.renderer, this.scene, this.camera);
  }

  dispose(): void {
    this.glow?.dispose();
    this.glow = null;
  }
}
