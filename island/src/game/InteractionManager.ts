import * as THREE from 'three';
import type { Player } from './Player';
import type { InputManager } from './InputManager';
import type { SoundEffects } from './SoundEffects';
import type { Collectibles } from './Collectibles';
import type { BoatController } from './BoatController';

export class InteractionManager {
  private player: Player;
  private input: InputManager;
  private sfx: SoundEffects;
  private collectibles: Collectibles;
  private scene: THREE.Scene;

  // Outpost Lantern interaction
  private outpostPos: THREE.Vector3;
  private outpostLit = false;
  private outpostLight: THREE.PointLight | null = null;
  private outpostOrbMat: THREE.MeshStandardMaterial | null = null;

  // Lighthouse Beacon interaction
  public isBeaconLit = false;
  private lighthouseDoorPos: THREE.Vector3;
  private lanternPos = new THREE.Vector3(-5.54, 25.4, 32.93);
  private beaconLight: THREE.SpotLight | null = null;
  private lanternPointLight: THREE.PointLight | null = null;
  private beaconBeam: THREE.Mesh | null = null;
  private beaconGroup: THREE.Group | null = null;
  private beaconAngle = 0;

  // Rowboat interaction
  public isBoating = false;

  // Quest flags
  public questOutpostExplored = false;
  public questBeaconLit = false;
  public questBoatRidden = false;

  public currentPrompt: string | null = null;

  constructor(
    player: Player,
    input: InputManager,
    sfx: SoundEffects,
    collectibles: Collectibles,
    scene: THREE.Scene,
    sampleGroundY: (x: number, z: number) => number,
    public readonly boatController: BoatController
  ) {
    this.player = player;
    this.input = input;
    this.sfx = sfx;
    this.collectibles = collectibles;
    this.scene = scene;

    this.lighthouseDoorPos = new THREE.Vector3(-7.5, sampleGroundY(-7.5, 27.5), 27.5);
    this.outpostPos = new THREE.Vector3(6.5, sampleGroundY(6.5, -22.0), -22.0);

    this.setupOutpostLantern(scene);
    this.setupLighthouseBeacon(scene);
  }

  private setupOutpostLantern(scene: THREE.Scene): void {
    const group = new THREE.Group();
    group.position.copy(this.outpostPos);

    const postMat = new THREE.MeshStandardMaterial({ color: 0x4b3222, roughness: 0.85 });
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 2.1, 8), postMat);
    post.position.y = 1.05;
    post.castShadow = true;
    group.add(post);

    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.08, 0.08), postMat);
    arm.position.set(0.24, 2.0, 0);
    arm.castShadow = true;
    group.add(arm);

    this.outpostOrbMat = new THREE.MeshStandardMaterial({
      color: 0xffd166,
      emissive: 0xff9f1c,
      emissiveIntensity: 0.35,
      roughness: 0.25,
    });
    const lantern = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 1), this.outpostOrbMat);
    lantern.position.set(0.45, 1.8, 0);
    group.add(lantern);

    this.outpostLight = new THREE.PointLight(0xffb703, 0.8, 16, 1.4);
    this.outpostLight.position.set(0.45, 1.8, 0);
    group.add(this.outpostLight);

    scene.add(group);
  }

  private createBeamGradientTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 0, 0, 512);
    grad.addColorStop(0.0, 'rgba(255, 252, 235, 0.85)');
    grad.addColorStop(0.12, 'rgba(255, 248, 220, 0.65)');
    grad.addColorStop(0.4, 'rgba(255, 245, 205, 0.35)');
    grad.addColorStop(0.7, 'rgba(255, 240, 190, 0.12)');
    grad.addColorStop(0.92, 'rgba(255, 240, 190, 0.02)');
    grad.addColorStop(1.0, 'rgba(255, 240, 190, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 512);
    return new THREE.CanvasTexture(canvas);
  }

  private setupLighthouseBeacon(scene: THREE.Scene): void {
    const beaconGroup = new THREE.Group();
    beaconGroup.position.copy(this.lanternPos);

    this.beaconLight = new THREE.SpotLight(0xfffaed, 0, 320, Math.PI / 6.0, 0.45, 1.0);
    this.beaconLight.position.set(0, 0, 0);

    const beamLength = 260;
    const beamRadius = 18;
    const targetObj = new THREE.Object3D();
    targetObj.position.set(0, -10.0, beamLength * 0.75);
    beaconGroup.add(targetObj);
    this.beaconLight.target = targetObj;
    beaconGroup.add(this.beaconLight);

    this.lanternPointLight = new THREE.PointLight(0xffe8c0, 0, 26, 1.2);
    beaconGroup.add(this.lanternPointLight);

    const beamGeom = new THREE.ConeGeometry(beamRadius, beamLength, 32, 16, true);
    beamGeom.translate(0, -beamLength * 0.5, 0);
    beamGeom.rotateX(-Math.PI / 2);

    const beamMat = new THREE.MeshBasicMaterial({
      map: this.createBeamGradientTexture(),
      color: 0xfffae0,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    this.beaconBeam = new THREE.Mesh(beamGeom, beamMat);
    beaconGroup.add(this.beaconBeam);

    // Subtle ground beacon pad at lighthouse base so player finds the trigger easily
    const markerMat = new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.7,
      roughness: 0.3,
    });
    const marker = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, 0.25, 12), markerMat);
    marker.position.copy(this.lighthouseDoorPos).add(new THREE.Vector3(0, 0.14, 0));
    scene.add(marker);

    scene.add(beaconGroup);
    this.beaconGroup = beaconGroup;
  }

  public update(delta: number): void {
    if (this.isBeaconLit && this.beaconGroup) {
      this.beaconAngle += delta * 1.0;
      this.beaconGroup.rotation.y = this.beaconAngle;
    }

    this.evaluateInteractions();
  }

  private evaluateInteractions(): void {
    const playerPos = this.player.group.position;
    this.currentPrompt = null;
    let pendingAction: (() => void) | null = null;

    // 1. Crystal Pickup
    const crystal = this.collectibles.checkProximity(playerPos);
    if (crystal) {
      this.currentPrompt = `Press [E] to Collect ${crystal.name} Crystal`;
      pendingAction = () => this.collectibles.collect(crystal);
    }

    // 2. Outpost Lantern Interaction
    if (!this.currentPrompt) {
      if (playerPos.distanceTo(this.outpostPos) < 3.6) {
        this.currentPrompt = this.outpostLit
          ? 'Press [E] to Dim Outpost Lantern'
          : 'Press [E] to Light Outpost Lantern';
        pendingAction = () => this.toggleOutpost();
      }
    }

    // 3. Lighthouse Beacon Interaction
    if (!this.currentPrompt) {
      if (playerPos.distanceTo(this.lighthouseDoorPos) < 4.5) {
        this.currentPrompt = this.isBeaconLit
          ? 'Lighthouse Beacon is Active'
          : 'Press [E] to Ignite Lighthouse Beacon';
        if (!this.isBeaconLit) {
          pendingAction = () => this.igniteBeacon();
        }
      }
    }

    // 4. Rowboat Interaction
    if (!this.currentPrompt) {
      if (this.boatController.isSailing) {
        this.currentPrompt = '⛵ [W] Row • [S] Reverse • [A/D] Steer • [E] Dismount / Dock';
        pendingAction = () => this.toggleBoat();
      } else if (playerPos.distanceTo(this.boatController.position) < 5.0) {
        this.currentPrompt = 'Press [E] to Sail Rowboat';
        pendingAction = () => this.toggleBoat();
      }
    }

    if (this.input.consumeInteract() && pendingAction) {
      pendingAction();
    }
  }

  public toggleOutpost(): void {
    this.outpostLit = !this.outpostLit;
    if (this.outpostLit) {
      this.questOutpostExplored = true;
    }
    if (this.outpostLight) {
      this.outpostLight.intensity = this.outpostLit ? 8.0 : 0.8;
    }
    if (this.outpostOrbMat) {
      this.outpostOrbMat.emissiveIntensity = this.outpostLit ? 2.2 : 0.35;
    }
    this.sfx.playOutpost(this.outpostLit);
  }

  public igniteBeacon(): void {
    if (this.isBeaconLit) return;
    this.isBeaconLit = true;
    this.questBeaconLit = true;

    if (this.beaconLight) this.beaconLight.intensity = 28.0;
    if (this.lanternPointLight) this.lanternPointLight.intensity = 12.0;
    if (this.beaconBeam && this.beaconBeam.material instanceof THREE.MeshBasicMaterial) {
      this.beaconBeam.material.opacity = 0.42;
    }
    this.sfx.playBeacon();
  }

  public toggleBoat(): void {
    if (this.boatController.isSailing) {
      this.boatController.dismount(this.scene);
      this.isBoating = false;
    } else {
      this.boatController.mount(this.player);
      this.isBoating = true;
      this.questBoatRidden = true;
    }
  }
}
