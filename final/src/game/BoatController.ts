import * as THREE from 'three';
import type { Player } from './Player';
import type { InputManager } from './InputManager';
import type { SoundEffects } from './SoundEffects';

interface WakeParticle {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
  initialScale: number;
  targetScale: number;
}

export class BoatController {
  public readonly group: THREE.Group;
  public boatMesh: THREE.Object3D | null = null;
  public isSailing = false;
  private oarL: THREE.Object3D | null = null;
  private oarR: THREE.Object3D | null = null;

  // Sailing Physics & Kinematics
  public speed = 0;
  private readonly maxForwardSpeed = 8.8;
  private readonly sprintForwardSpeed = 13.5;
  private readonly maxReverseSpeed = 3.2;
  private readonly acceleration = 6.0;
  private readonly waterFriction = 2.4;
  private readonly turnSpeed = 1.45;

  // Transform states
  public heading = 0; // Yaw angle (radians)
  private pitch = 0;   // Bow rise/dip
  private roll = 0;    // Port/starboard banking
  private baseWaterY = 0.46;

  // References
  private player: Player | null = null;
  private readonly sfx: SoundEffects;
  private walkableObjects: THREE.Object3D[] = [];
  private raycaster = new THREE.Raycaster();
  private rayDown = new THREE.Vector3(0, -1, 0);

  // Audio cadence
  private rowAudioTimer = 0;
  private readonly rowAudioInterval = 1.15;

  // Wake & Water ripples
  private wakeGroup = new THREE.Group();
  private wakeParticles: WakeParticle[] = [];
  private wakeDropTimer = 0;
  private rippleMaterial: THREE.MeshBasicMaterial;
  private rippleGeometry: THREE.RingGeometry;

  // Docking reference position (default dock berth)
  public readonly dockPosition = new THREE.Vector3(33.2, 0.46, 5.0);
  public readonly dockGangwayPosition = new THREE.Vector3(29.0, 1.25, 5.0);

  constructor(scene: THREE.Scene, sfx: SoundEffects) {
    this.sfx = sfx;
    this.group = new THREE.Group();
    this.group.name = 'Boat_Entity';
    this.group.position.copy(this.dockPosition);
    scene.add(this.group);

    // Initial heading: Facing eastward into the open sea (+X in Three.js, away from the dock)
    this.heading = -Math.PI * 0.5;
    this.group.rotation.y = this.heading;

    // Setup wake particle pool
    this.rippleGeometry = new THREE.RingGeometry(0.2, 0.65, 24);
    this.rippleGeometry.rotateX(-Math.PI / 2);

    this.rippleMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    scene.add(this.wakeGroup);
  }

  public setBoatMesh(mesh: THREE.Object3D): void {
    this.boatMesh = mesh;

    // Reset local mesh transforms so it pivots cleanly around center of mass
    this.boatMesh.position.set(0, 0, 0);
    // Align boat hull along local -Z (standard Three.js forward)
    this.boatMesh.rotation.set(0, Math.PI * 0.5, 0);
    this.group.add(this.boatMesh);

    // Cache oar references
    this.oarL = this.boatMesh.getObjectByName('Oar.L') || this.boatMesh.getObjectByName('Oar_L') || null;
    this.oarR = this.boatMesh.getObjectByName('Oar.R') || this.boatMesh.getObjectByName('Oar_R') || null;

    this.group.position.copy(this.dockPosition);
    this.group.rotation.y = this.heading;
  }

  public setWalkableObjects(objects: THREE.Object3D[]): void {
    this.walkableObjects = objects;
  }

  public get position(): THREE.Vector3 {
    return this.group.position;
  }

  /**
   * Mounts the player onto the rowboat
   */
  public mount(player: Player): void {
    if (this.isSailing) return;
    this.isSailing = true;
    this.player = player;

    // Disable player foot physics & attach visual group to boat
    player.setInBoat(true);

    // Position character securely seated on the rowboat bench facing forward
    if (this.boatMesh) {
      this.boatMesh.add(player.group);
      player.group.position.set(-0.55, 0.08, 0.0);
      player.group.rotation.set(0, Math.PI * 0.5, 0);
    } else {
      this.group.add(player.group);
      player.group.position.set(0, 0.08, -0.55);
      player.group.rotation.set(0, 0, 0);
    }

    this.sfx.playBoatSplash();
  }

  /**
   * Dismounts the player from the rowboat onto safe ground or dock
   */
  public dismount(scene: THREE.Scene): void {
    if (!this.isSailing || !this.player) return;
    this.isSailing = false;
    const player = this.player;
    this.player = null;

    // Re-attach player back to root world scene
    scene.attach(player.group);

    // Determine dismount destination:
    // 1. If near dock, step onto wooden dock gangway
    const distToDock = this.group.position.distanceTo(this.dockPosition);
    if (distToDock < 6.5) {
      player.teleport(this.dockGangwayPosition);
    } else {
      // 2. Sample nearby shoreline or dismount immediately adjacent to boat
      const sideOffset = new THREE.Vector3(2.2, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.heading);
      const targetPos = this.group.position.clone().add(sideOffset);
      targetPos.y = Math.max(targetPos.y, -0.2);
      player.teleport(targetPos);
    }

    player.setInBoat(false);
    this.sfx.playBoatSplash();
  }

  /**
   * Exact water wave height matching Water.ts vertex shader
   */
  private getWaterHeight(x: number, z: number, time: number): number {
    const wave1 = Math.sin(x * 0.12 + time * 1.5) * Math.cos(z * 0.12 + time * 1.2) * 0.22;
    const wave2 = Math.sin(x * 0.28 - time * 1.8 + z * 0.15) * 0.12;
    const wave3 = Math.cos(x * 0.45 + z * 0.35 + time * 2.2) * 0.05;
    return wave1 + wave2 + wave3;
  }

  public update(delta: number, input: InputManager, elapsed: number): void {
    if (!this.boatMesh) return;

    if (this.isSailing) {
      // 1. Process Steering (A / D)
      let steerInput = 0;
      if (input.left) steerInput += 1;
      if (input.right) steerInput -= 1;

      // Steering authority: responsive when moving, gentle when stationary
      const effectiveTurnSpeed = (Math.abs(this.speed) > 0.2 ? this.turnSpeed : this.turnSpeed * 0.65);
      this.heading += steerInput * effectiveTurnSpeed * delta;

      // 2. Process Throttle & Propulsion (W / S)
      const topSpeed = input.sprint ? this.sprintForwardSpeed : this.maxForwardSpeed;
      if (input.forward) {
        this.speed = THREE.MathUtils.lerp(this.speed, topSpeed, this.acceleration * delta);

        // Periodic rowing stroke sound when powering forward
        this.rowAudioTimer += delta;
        if (this.rowAudioTimer > this.rowAudioInterval) {
          this.sfx.playBoatRow();
          this.rowAudioTimer = 0;
        }
      } else if (input.backward) {
        this.speed = THREE.MathUtils.lerp(this.speed, -this.maxReverseSpeed, (this.acceleration * 0.8) * delta);
        this.rowAudioTimer = 0;
      } else {
        // Natural water drag friction when coasting
        this.speed = THREE.MathUtils.lerp(this.speed, 0, this.waterFriction * delta);
        this.rowAudioTimer = 0;
      }

      // 3. Calculate candidate forward translation
      const moveDistance = this.speed * delta;
      const forwardDir = new THREE.Vector3(0, 0, -1).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.heading);
      const nextPos = this.group.position.clone().addScaledVector(forwardDir, moveDistance);

      // 4. Landmass Collision Prevention:
      // Raycast downward from candidate position to check for solid ground (beaches, cliffs, islands)
      let hitLand = false;
      if (this.walkableObjects.length > 0) {
        const rayStart = new THREE.Vector3(nextPos.x, 3.5, nextPos.z);
        this.raycaster.set(rayStart, this.rayDown);
        this.raycaster.far = 4.0;
        const hits = this.raycaster.intersectObjects(this.walkableObjects, true);

        // Ground point higher than water surface (0.42m) indicates solid landmass
        if (hits.length > 0 && hits[0].point.y > 0.42) {
          // Exclude dock zone so the boat can pull up flush to the dock berth
          const distToDock = nextPos.distanceTo(this.dockPosition);
          if (distToDock > 3.8) {
            hitLand = true;
          }
        }
      }

      if (!hitLand) {
        this.group.position.x = nextPos.x;
        this.group.position.z = nextPos.z;
      } else {
        // Gentle hull bump against shoreline: arrest forward momentum
        this.speed *= -0.25;
        this.sfx.playBoatSplash();
      }

      // 5. Dynamic Banking & Pitch from sailing velocity
      const targetRoll = -steerInput * Math.min(Math.abs(this.speed) / this.maxForwardSpeed, 1.0) * 0.12;
      this.roll = THREE.MathUtils.lerp(this.roll, targetRoll, 6.0 * delta);

      // Bow rises when accelerating forward, dips when reversing
      const targetPitch = (this.speed / this.maxForwardSpeed) * -0.06;
      this.pitch = THREE.MathUtils.lerp(this.pitch, targetPitch, 5.0 * delta);

      // 6. Water Wake generation
      if (Math.abs(this.speed) > 0.6) {
        this.wakeDropTimer += delta;
        const dropInterval = THREE.MathUtils.lerp(0.24, 0.08, Math.abs(this.speed) / this.maxForwardSpeed);
        if (this.wakeDropTimer >= dropInterval) {
          this.emitWakeParticle(elapsed);
          this.wakeDropTimer = 0;
        }
      }
    } else {
      // Idle coasting friction
      this.speed = THREE.MathUtils.lerp(this.speed, 0, 3.0 * delta);
      this.roll = THREE.MathUtils.lerp(this.roll, 0, 3.0 * delta);
      this.pitch = THREE.MathUtils.lerp(this.pitch, 0, 3.0 * delta);
    }

    // 7. Exact wave surface tracking & nautical buoyancy swells
    const boatX = this.group.position.x;
    const boatZ = this.group.position.z;
    const waveY = this.getWaterHeight(boatX, boatZ, elapsed);

    // Wave pitch & roll: sample water height 1.6m fore and aft
    const foreZ = boatZ - 1.6;
    const aftZ = boatZ + 1.6;
    const waveFore = this.getWaterHeight(boatX, foreZ, elapsed);
    const waveAft = this.getWaterHeight(boatX, aftZ, elapsed);
    const wavePitchSwell = (waveAft - waveFore) * 0.16;

    // Sample wave height port and starboard
    const portX = boatX - 1.0;
    const starX = boatX + 1.0;
    const wavePort = this.getWaterHeight(portX, boatZ, elapsed);
    const waveStar = this.getWaterHeight(starX, boatZ, elapsed);
    const waveRollSwell = (wavePort - waveStar) * 0.14;

    this.group.position.y = this.baseWaterY + waveY;
    this.group.rotation.set(
      this.pitch + wavePitchSwell,
      this.heading,
      this.roll + waveRollSwell,
      'YXZ'
    );

    // 8. Update Oars Animation
    if (this.isSailing && (input.forward || input.backward || input.left || input.right)) {
      const strokeSpeed = input.sprint ? 4.2 : 2.8;
      const strokePhase = elapsed * strokeSpeed;
      const pull = Math.sin(strokePhase);
      const dip = Math.cos(strokePhase);

      if (this.oarL) {
        this.oarL.rotation.set(0, 0.023 + dip * 0.055, -1.652 + pull * 0.126);
      }
      if (this.oarR) {
        this.oarR.rotation.set(0, 0.023 + dip * 0.055, 1.652 - pull * 0.126);
      }
    } else {
      if (this.oarL) {
        this.oarL.rotation.set(0, 0.0781, -1.526);
      }
      if (this.oarR) {
        this.oarR.rotation.set(0, 0.0781, 1.526);
      }
    }

    // 9. Update Wake Particles
    this.updateWakeParticles(delta);
  }

  private emitWakeParticle(elapsed: number): void {
    // Stern wake position: slightly behind the boat
    const sternOffset = new THREE.Vector3(0, 0, 1.8).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.heading);
    const wakePos = this.group.position.clone().add(sternOffset);
    wakePos.y = this.getWaterHeight(wakePos.x, wakePos.z, elapsed) + 0.02;

    const mesh = new THREE.Mesh(this.rippleGeometry, this.rippleMaterial.clone());
    mesh.position.copy(wakePos);
    mesh.rotation.y = Math.random() * Math.PI;

    const scale = 0.8 + Math.random() * 0.4;
    mesh.scale.set(scale, scale, scale);
    this.wakeGroup.add(mesh);

    this.wakeParticles.push({
      mesh,
      life: 0,
      maxLife: 2.2,
      initialScale: scale,
      targetScale: scale * 4.2,
    });
  }

  private updateWakeParticles(delta: number): void {
    for (let i = this.wakeParticles.length - 1; i >= 0; i--) {
      const p = this.wakeParticles[i];
      p.life += delta;
      const progress = p.life / p.maxLife;

      if (progress >= 1.0) {
        this.wakeGroup.remove(p.mesh);
        p.mesh.geometry.dispose();
        (p.mesh.material as THREE.Material).dispose();
        this.wakeParticles.splice(i, 1);
      } else {
        const currentScale = THREE.MathUtils.lerp(p.initialScale, p.targetScale, Math.pow(progress, 0.6));
        p.mesh.scale.set(currentScale, currentScale, currentScale);
        (p.mesh.material as THREE.MeshBasicMaterial).opacity = (1.0 - progress) * 0.55;
      }
    }
  }

  public destroy(): void {
    this.wakeParticles.forEach((p) => {
      this.wakeGroup.remove(p.mesh);
      p.mesh.geometry.dispose();
      (p.mesh.material as THREE.Material).dispose();
    });
    this.wakeParticles = [];
  }
}
