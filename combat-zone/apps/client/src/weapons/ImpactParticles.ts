import type { WeaponId } from "@combat-zone/game-config";
import * as THREE from "three";

const SPARK_POOL_SIZE = 220;
const DUST_POOL_SIZE = 28;
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);

export interface ImpactStyle {
  readonly color: number;
  readonly sparks: number;
  readonly size: number;
}

export const IMPACT_STYLES: Readonly<Record<WeaponId, ImpactStyle>> = {
  pulse_rifle: { color: 0x7ddcff, sparks: 9, size: 1 },
  plasma_shotgun: { color: 0xff8a3d, sparks: 5, size: 0.85 },
  rail_sniper: { color: 0xf0a0ff, sparks: 26, size: 2.1 },
  arc_pistol: { color: 0x8dffb0, sparks: 8, size: 0.9 },
  vortex_smg: { color: 0xffe07a, sparks: 7, size: 0.8 },
  heavy_rifle: { color: 0xffa05c, sparks: 13, size: 1.35 },
};

/** Enemy hits read differently from wall hits; headshots are gold. */
export const BODY_HIT_STYLE: ImpactStyle = { color: 0xff4d4d, sparks: 14, size: 1 };
export const HEADSHOT_STYLE: ImpactStyle = { color: 0xffd23d, sparks: 22, size: 1.3 };

interface Spark {
  life: number;
  maxLife: number;
  size: number;
  readonly position: THREE.Vector3;
  readonly velocity: THREE.Vector3;
}

interface Dust {
  readonly sprite: THREE.Sprite;
  readonly material: THREE.SpriteMaterial;
  readonly velocity: THREE.Vector3;
  life: number;
  maxLife: number;
  size: number;
}

export function createSoftTexture(
  stops: readonly (readonly [number, string])[]
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    for (const [at, color] of stops) {
      gradient.addColorStop(at, color);
    }
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 64, 64);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class ImpactParticles {
  private readonly scene: THREE.Scene;
  private readonly sparkMesh: THREE.InstancedMesh;
  private readonly dustTexture: THREE.CanvasTexture;
  private readonly sparks: Spark[] = [];
  private readonly dust: Dust[] = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly quaternion = new THREE.Quaternion();
  private readonly direction = new THREE.Vector3();
  private readonly scale = new THREE.Vector3();
  private readonly color = new THREE.Color();
  private nextSpark = 0;
  private nextDust = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.sparkMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
      }),
      SPARK_POOL_SIZE
    );
    this.sparkMesh.name = "ImpactSparks";
    this.sparkMesh.frustumCulled = false;
    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      this.sparkMesh.setMatrixAt(i, HIDDEN);
      this.sparkMesh.setColorAt(i, this.color.setHex(0xffffff));
      this.sparks.push({
        life: 0,
        maxLife: 1,
        size: 1,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
      });
    }
    scene.add(this.sparkMesh);

    this.dustTexture = createSoftTexture([
      [0, "rgba(255,255,255,0.75)"],
      [0.5, "rgba(255,255,255,0.28)"],
      [1, "rgba(255,255,255,0)"],
    ]);
    for (let i = 0; i < DUST_POOL_SIZE; i++) {
      const material = new THREE.SpriteMaterial({
        map: this.dustTexture,
        color: 0xa7b2c4,
        transparent: true,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      scene.add(sprite);
      this.dust.push({
        sprite,
        material,
        velocity: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        size: 1,
      });
    }
  }

  burst(
    point: { x: number; y: number; z: number },
    normal: { x: number; y: number; z: number },
    style: ImpactStyle,
    withDust = true
  ): void {
    for (let i = 0; i < style.sparks; i++) {
      const index = this.nextSpark;
      this.nextSpark = (index + 1) % SPARK_POOL_SIZE;
      const spark = this.sparks[index];
      const speed = (1.5 + Math.random() * 4.5) * Math.sqrt(style.size);
      spark.velocity
        .set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5)
        .normalize()
        .multiplyScalar(0.8)
        .add(this.direction.set(normal.x, normal.y, normal.z))
        .multiplyScalar(speed);
      spark.position.set(
        point.x + normal.x * 0.02,
        point.y + normal.y * 0.02,
        point.z + normal.z * 0.02
      );
      spark.maxLife = 0.18 + Math.random() * 0.32;
      spark.life = spark.maxLife;
      spark.size = style.size;
      // A few white-hot ones among the weapon colour.
      this.color.setHex(Math.random() < 0.3 ? 0xffffff : style.color);
      this.sparkMesh.setColorAt(index, this.color);
    }
    if (this.sparkMesh.instanceColor) {
      this.sparkMesh.instanceColor.needsUpdate = true;
    }

    if (withDust) {
      const dust = this.dust[this.nextDust];
      this.nextDust = (this.nextDust + 1) % DUST_POOL_SIZE;
      dust.maxLife = 0.55 + Math.random() * 0.3;
      dust.life = dust.maxLife;
      dust.size = 0.22 * style.size;
      dust.velocity
        .set(normal.x, normal.y + 0.25, normal.z)
        .multiplyScalar(0.55 + Math.random() * 0.4);
      dust.sprite.position.set(
        point.x + normal.x * 0.08,
        point.y + normal.y * 0.08,
        point.z + normal.z * 0.08
      );
      dust.material.rotation = Math.random() * Math.PI * 2;
      dust.sprite.visible = true;
    }
  }

  update(deltaSeconds: number): void {
    let changed = false;
    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      const spark = this.sparks[i];
      if (spark.life <= 0) {
        continue;
      }
      changed = true;
      spark.life -= deltaSeconds;
      if (spark.life <= 0) {
        this.sparkMesh.setMatrixAt(i, HIDDEN);
        continue;
      }
      spark.velocity.y -= 9.8 * deltaSeconds;
      spark.position.addScaledVector(spark.velocity, deltaSeconds);
      const fade = spark.life / spark.maxLife;
      const speed = spark.velocity.length();
      this.direction.copy(spark.velocity).divideScalar(speed || 1);
      const width = 0.009 * Math.sqrt(spark.size) * fade;
      this.sparkMesh.setMatrixAt(
        i,
        this.matrix.compose(
          spark.position,
          this.quaternion.setFromUnitVectors(X_AXIS, this.direction),
          this.scale.set(0.02 + speed * 0.022 * fade, width, width)
        )
      );
    }
    if (changed) {
      this.sparkMesh.instanceMatrix.needsUpdate = true;
    }

    for (const dust of this.dust) {
      if (dust.life <= 0) {
        continue;
      }
      dust.life -= deltaSeconds;
      if (dust.life <= 0) {
        dust.sprite.visible = false;
        continue;
      }
      const age = 1 - dust.life / dust.maxLife;
      dust.sprite.position.addScaledVector(dust.velocity, deltaSeconds);
      dust.velocity.multiplyScalar(Math.max(0, 1 - deltaSeconds * 3));
      dust.sprite.scale.setScalar(dust.size * (0.6 + Math.sqrt(age) * 1.9));
      dust.material.opacity = 0.5 * (1 - age);
    }
  }

  clear(): void {
    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      this.sparks[i].life = 0;
      this.sparkMesh.setMatrixAt(i, HIDDEN);
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    for (const dust of this.dust) {
      dust.life = 0;
      dust.sprite.visible = false;
    }
  }

  dispose(): void {
    this.scene.remove(this.sparkMesh);
    this.sparkMesh.geometry.dispose();
    (this.sparkMesh.material as THREE.Material).dispose();
    this.sparkMesh.dispose();
    for (const dust of this.dust) {
      this.scene.remove(dust.sprite);
      dust.material.dispose();
    }
    this.dustTexture.dispose();
  }
}
