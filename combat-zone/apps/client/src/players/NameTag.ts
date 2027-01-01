import * as THREE from "three";

const WIDTH = 256;
const HEIGHT = 80;
/** Of the height of the screen, at any distance. */
const SCREEN_HEIGHT = 0.09;
const ABOVE_HEAD = 2.15;

/** A name that shows through walls, so teammates always find each other. */
export class NameTag {
  readonly sprite: THREE.Sprite;
  private readonly texture: THREE.CanvasTexture;

  constructor(name: string, color: string) {
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const context = canvas.getContext("2d");
    if (context) {
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.font = "700 34px Inter, system-ui, sans-serif";
      context.lineJoin = "round";
      context.lineWidth = 7;
      context.strokeStyle = "rgba(4, 7, 15, 0.85)";
      context.fillStyle = color;
      context.strokeText(name, WIDTH / 2, 24, WIDTH - 12);
      context.fillText(name, WIDTH / 2, 24, WIDTH - 12);
      context.beginPath();
      context.moveTo(WIDTH / 2 - 13, 50);
      context.lineTo(WIDTH / 2 + 13, 50);
      context.lineTo(WIDTH / 2, 70);
      context.closePath();
      context.stroke();
      context.fill();
    }
    this.texture = new THREE.CanvasTexture(canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.texture,
        depthTest: false,
        depthWrite: false,
        fog: false,
        toneMapped: false,
        sizeAttenuation: false,
      })
    );
    this.sprite.name = "NameTag";
    this.sprite.renderOrder = 10;
    this.sprite.center.set(0.5, 0);
    this.sprite.position.y = ABOVE_HEAD;
    this.sprite.scale.set((SCREEN_HEIGHT * WIDTH) / HEIGHT, SCREEN_HEIGHT, 1);
  }

  dispose(): void {
    this.texture.dispose();
    this.sprite.material.dispose();
  }
}
