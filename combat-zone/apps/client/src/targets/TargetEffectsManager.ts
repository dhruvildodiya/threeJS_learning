import * as THREE from "three";

interface FloatingDamagePopup {
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  texture: THREE.CanvasTexture;
  remainingSeconds: number;
  lifetimeSeconds: number;
}

interface DestructionBurst {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  remainingSeconds: number;
  lifetimeSeconds: number;
}

const POPUP_LIFETIME_SECONDS = 0.85;
const BURST_LIFETIME_SECONDS = 0.45;

export class TargetEffectsManager {
  private readonly scene: THREE.Scene;
  private readonly burstGeometry: THREE.BufferGeometry;
  private readonly popups: FloatingDamagePopup[] = [];
  private readonly bursts: DestructionBurst[] = [];
  private isDisposed = false;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.burstGeometry = new THREE.RingGeometry(0.3, 0.55, 20);
  }

  spawnDamagePopup(
    worldPosition: THREE.Vector3,
    damageAmount: number,
    isFatal: boolean
  ): void {
    if (this.isDisposed) {
      return;
    }

    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = 64;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.font = "bold 40px Inter, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineWidth = 5;
      ctx.strokeStyle = "rgba(2, 6, 23, 0.9)";
      const text = `-${Math.round(damageAmount)}`;
      ctx.strokeText(text, 64, 32);
      ctx.fillStyle = isFatal ? "#f97316" : "#fde047";
      ctx.fillText(text, 64, 32);
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;

    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });

    const sprite = new THREE.Sprite(material);
    sprite.position.set(
      worldPosition.x + (Math.random() - 0.5) * 0.25,
      worldPosition.y + 0.95,
      worldPosition.z + (Math.random() - 0.5) * 0.25
    );
    sprite.scale.set(1.1, 0.55, 1);
    sprite.renderOrder = 10;
    this.scene.add(sprite);

    this.popups.push({
      sprite,
      material,
      texture,
      remainingSeconds: POPUP_LIFETIME_SECONDS,
      lifetimeSeconds: POPUP_LIFETIME_SECONDS,
    });
  }

  spawnDestructionBurst(worldPosition: THREE.Vector3): void {
    if (this.isDisposed) {
      return;
    }

    const material = new THREE.MeshBasicMaterial({
      color: 0xf97316,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const mesh = new THREE.Mesh(this.burstGeometry, material);
    mesh.position.copy(worldPosition);
    mesh.rotation.x = -Math.PI / 2;
    mesh.scale.setScalar(0.5);
    this.scene.add(mesh);

    this.bursts.push({
      mesh,
      material,
      remainingSeconds: BURST_LIFETIME_SECONDS,
      lifetimeSeconds: BURST_LIFETIME_SECONDS,
    });
  }

  update(deltaSeconds: number): void {
    if (this.isDisposed) {
      return;
    }

    for (let i = this.popups.length - 1; i >= 0; i--) {
      const popup = this.popups[i];
      popup.remainingSeconds -= deltaSeconds;
      if (popup.remainingSeconds <= 0) {
        this.disposePopup(popup);
        this.popups.splice(i, 1);
      } else {
        popup.sprite.position.y += deltaSeconds * 0.95;
        popup.material.opacity = Math.min(
          1,
          popup.remainingSeconds / (popup.lifetimeSeconds * 0.5)
        );
      }
    }

    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const burst = this.bursts[i];
      burst.remainingSeconds -= deltaSeconds;
      if (burst.remainingSeconds <= 0) {
        this.disposeBurst(burst);
        this.bursts.splice(i, 1);
      } else {
        const progress = 1 - burst.remainingSeconds / burst.lifetimeSeconds;
        burst.mesh.scale.setScalar(0.5 + progress * 2.8);
        burst.material.opacity = 1 - progress;
      }
    }
  }

  dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    for (const popup of this.popups) {
      this.disposePopup(popup);
    }
    for (const burst of this.bursts) {
      this.disposeBurst(burst);
    }
    this.popups.length = 0;
    this.bursts.length = 0;
    this.burstGeometry.dispose();
  }

  private disposePopup(popup: FloatingDamagePopup): void {
    this.scene.remove(popup.sprite);
    popup.material.dispose();
    popup.texture.dispose();
  }

  private disposeBurst(burst: DestructionBurst): void {
    this.scene.remove(burst.mesh);
    burst.material.dispose();
  }
}
