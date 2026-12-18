import * as THREE from 'three';
import type { SoundEffects } from './SoundEffects';

export interface CrystalData {
  id: number;
  name: string;
  position: THREE.Vector3;
  mesh: THREE.Mesh;
  light: THREE.PointLight;
  isCollected: boolean;
}

export class Collectibles {
  public crystals: CrystalData[] = [];
  public collectedCount = 0;
  public totalCount = 8;

  private scene: THREE.Scene;
  private sfx: SoundEffects;

  constructor(
    scene: THREE.Scene,
    sfx: SoundEffects,
    sampleGroundY: (x: number, z: number) => number
  ) {
    this.scene = scene;
    this.sfx = sfx;
    this.createCrystals(sampleGroundY);
  }

  private createCrystals(sampleGroundY: (x: number, z: number) => number): void {
    const spots: { name: string; x: number; z: number }[] = [
      { name: 'Lighthouse Overlook', x: -7.5, z: 27.5 },
      { name: "Keeper's Outpost", x: 6.5, z: -22.0 },
      { name: 'Suspension Bridge', x: -16.0, z: 0.0 },
      { name: 'Ancient Ruins Arch', x: -26.0, z: -12.0 },
      { name: 'Waterfall Basin', x: -19.0, z: -20.0 },
      { name: 'Sandy Cove Beach', x: 12.0, z: 14.0 },
      { name: 'Northern Cliff', x: -16.0, z: -22.0 },
      { name: 'Southern Overlook', x: 0.0, z: 28.0 },
    ];

    const geom = new THREE.OctahedronGeometry(0.42, 0);
    const colors = [
      0x38bdf8,
      0x818cf8,
      0x34d399,
      0xf472b6,
      0xfbbf24,
      0x10b981,
      0xa855f7,
      0xf97316,
    ];

    spots.forEach((spot, idx) => {
      const groundY = sampleGroundY(spot.x, spot.z);
      const pos = new THREE.Vector3(spot.x, groundY + 1.15, spot.z);
      const color = colors[idx % colors.length];

      const mat = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.7,
        roughness: 0.12,
        metalness: 0.2,
      });

      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.copy(pos);
      mesh.castShadow = true;

      const light = new THREE.PointLight(color, 1.8, 7.0, 1.2);
      light.position.copy(pos);

      this.scene.add(mesh);
      this.scene.add(light);

      this.crystals.push({
        id: idx + 1,
        name: spot.name,
        position: pos,
        mesh,
        light,
        isCollected: false,
      });
    });
  }

  public update(elapsed: number): void {
    this.crystals.forEach((c) => {
      if (c.isCollected) return;
      const bob = Math.sin(elapsed * 2.5 + c.id) * 0.14;
      c.mesh.position.y = c.position.y + bob;
      c.mesh.rotation.y = elapsed * 1.8 + c.id;
      c.mesh.rotation.z = Math.sin(elapsed * 1.2) * 0.2;

      const pulse = 1.0 + Math.sin(elapsed * 3.5 + c.id) * 0.35;
      c.light.intensity = pulse * 1.6;
    });
  }

  public checkProximity(playerPos: THREE.Vector3): CrystalData | null {
    for (const c of this.crystals) {
      if (!c.isCollected) {
        if (playerPos.distanceTo(c.mesh.position) < 2.2) {
          return c;
        }
      }
    }
    return null;
  }

  public collect(crystal: CrystalData): void {
    if (crystal.isCollected) return;

    crystal.isCollected = true;
    this.collectedCount++;
    this.sfx.playCrystal();

    crystal.mesh.scale.set(0.001, 0.001, 0.001);
    crystal.light.intensity = 0;
    this.scene.remove(crystal.mesh);
    this.scene.remove(crystal.light);
  }
}
