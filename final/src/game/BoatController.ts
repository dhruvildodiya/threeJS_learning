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
  private animations: THREE.AnimationClip[] = [];
  private oarMixer: THREE.AnimationMixer | null = null;
  private oarActions: {
    forward: THREE.AnimationAction[];
    backward: THREE.AnimationAction[];
    turnLeft: THREE.AnimationAction[];
    turnRight: THREE.AnimationAction[];
  } = { forward: [], backward: [], turnLeft: [], turnRight: [] };
  private currentOarState: 'forward' | 'backward' | 'turnLeft' | 'turnRight' | 'idle' = 'idle';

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
  private baseWaterY = 0.48;

  // References
  private player: Player | null = null;
  private readonly sfx: SoundEffects;
  private walkableObjects: THREE.Object3D[] = [];
  private obstacleObjects: THREE.Object3D[] = [];
  private downRaycaster = new THREE.Raycaster();
  private horizRaycaster = new THREE.Raycaster();
  private rayDownVec = new THREE.Vector3(0, -1, 0);
  private tempForward = new THREE.Vector3();
  private tempRight = new THREE.Vector3();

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
  public readonly dockPosition = new THREE.Vector3(33.2, 0.48, 5.0);
  public readonly dockGangwayPosition = new THREE.Vector3(29.0, 1.25, 5.0);

  constructor(scene: THREE.Scene, sfx: SoundEffects, animations: THREE.AnimationClip[] = []) {
    this.sfx = sfx;
    this.animations = animations;
    (this.horizRaycaster as THREE.Raycaster & { firstHitOnly?: boolean }).firstHitOnly = true;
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

    // Initialize keyframed oar animations if clips are present in glTF
    if (this.animations && this.animations.length > 0) {
      this.oarMixer = new THREE.AnimationMixer(this.boatMesh);
      this.animations.forEach((clip) => {
        const lower = clip.name.toLowerCase();
        if (lower.includes('oar')) {
          const action = this.oarMixer!.clipAction(clip);
          action.setLoop(THREE.LoopRepeat, Infinity);
          if (lower.includes('forward')) {
            this.oarActions.forward.push(action);
          } else if (lower.includes('backward') || lower.includes('back')) {
            this.oarActions.backward.push(action);
          } else if (lower.includes('left') || lower.includes('turnleft')) {
            this.oarActions.turnLeft.push(action);
          } else if (lower.includes('right') || lower.includes('turnright')) {
            this.oarActions.turnRight.push(action);
          } else if (lower === 'row_oar.l' || lower === 'row_oar.r') {
            if (this.oarActions.forward.length < 2) {
              this.oarActions.forward.push(action);
            }
          }
        }
      });
      console.log(`[BoatController] Initialized oar animations:`, {
        forward: this.oarActions.forward.length,
        backward: this.oarActions.backward.length,
        turnLeft: this.oarActions.turnLeft.length,
        turnRight: this.oarActions.turnRight.length,
      });
    }

    this.group.position.copy(this.dockPosition);
    this.group.rotation.y = this.heading;
  }

  public setWalkableObjects(objects: THREE.Object3D[]): void {
    this.walkableObjects = objects;
    if (this.obstacleObjects.length === 0) {
      this.obstacleObjects = objects;
    }
  }

  public setObstacleObjects(objects: THREE.Object3D[]): void {
    this.obstacleObjects = objects;
  }

  /**
   * Tests whether a boat at candidate world position and heading intersects any solid obstacle
   * (island shorelines, sea cliffs, boulders, bridge pillars, dock structures).
   * @param moveSign +1 when moving forward (checks bow), -1 when reversing (checks stern), 0 for full hull
   */
  public isColliding(testPos: THREE.Vector3, testHeading: number, moveSign = 0): boolean {
    const obstacles = this.obstacleObjects.length > 0 ? this.obstacleObjects : this.walkableObjects;
    if (obstacles.length === 0) return false;

    const forwardDir = this.tempForward.set(0, 0, -1).applyAxisAngle(new THREE.Vector3(0, 1, 0), testHeading);
    const rightDir = this.tempRight.set(1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), testHeading);

    // 1. Directional footprint test matching the leading half of the hull so the boat can never get trapped
    const samplePoints: THREE.Vector3[] = [];
    if (moveSign >= 0) {
      samplePoints.push(
        testPos.clone().addScaledVector(forwardDir, 1.70),
        testPos.clone().addScaledVector(forwardDir, 1.10).addScaledVector(rightDir, -0.48),
        testPos.clone().addScaledVector(forwardDir, 1.10).addScaledVector(rightDir, 0.48)
      );
    }
    if (moveSign <= 0) {
      samplePoints.push(
        testPos.clone().addScaledVector(forwardDir, -1.70),
        testPos.clone().addScaledVector(forwardDir, -1.10).addScaledVector(rightDir, -0.48),
        testPos.clone().addScaledVector(forwardDir, -1.10).addScaledVector(rightDir, 0.48)
      );
    }
    if (moveSign === 0) {
      samplePoints.push(
        testPos.clone().addScaledVector(rightDir, -0.70),
        testPos.clone().addScaledVector(rightDir, 0.70),
        testPos.clone()
      );
    }

    this.downRaycaster.far = 60.0;
    for (let i = 0; i < samplePoints.length; i++) {
      const pt = samplePoints[i];
      const rayStart = new THREE.Vector3(pt.x, 40.0, pt.z);
      this.downRaycaster.set(rayStart, this.rayDownVec);
      const hits = this.downRaycaster.intersectObjects(obstacles, true);

      if (hits.length > 0) {
        for (let h = 0; h < hits.length; h++) {
          const hit = hits[h];
          // Ignore self (boat hull, oars, seated player)
          let cur: THREE.Object3D | null = hit.object;
          let isSelf = false;
          while (cur) {
            if (cur === this.group || cur === this.boatMesh) {
              isSelf = true;
              break;
            }
            cur = cur.parent;
          }
          if (isSelf) continue;

          const hitY = hit.point.y;
          const isBridge = hit.object.name.includes('Bridge');
          if (isBridge) {
            if (hitY >= -0.2 && hitY <= 3.5) {
              return true;
            }
          } else {
            // Only block on actual emerged landmass / rocks / docks (above shallow beach edge)
            if (hitY > 0.22) {
              return true;
            }
          }
        }
      }
    }

    // 2. Directional horizontal proximity raycasts at water level (y = 0.48)
    const waterLevel = 0.48;
    const centerWaterPos = new THREE.Vector3(testPos.x, waterLevel, testPos.z);
    const horizRays: { dir: THREE.Vector3; dist: number }[] = [];

    if (moveSign >= 0) {
      horizRays.push(
        { dir: forwardDir, dist: 1.75 },
        { dir: forwardDir.clone().addScaledVector(rightDir, 0.35).normalize(), dist: 1.40 },
        { dir: forwardDir.clone().addScaledVector(rightDir, -0.35).normalize(), dist: 1.40 }
      );
    }
    if (moveSign <= 0) {
      horizRays.push(
        { dir: forwardDir.clone().negate(), dist: 1.75 },
        { dir: forwardDir.clone().negate().addScaledVector(rightDir, 0.35).normalize(), dist: 1.40 },
        { dir: forwardDir.clone().negate().addScaledVector(rightDir, -0.35).normalize(), dist: 1.40 }
      );
    }
    if (moveSign === 0) {
      horizRays.push(
        { dir: rightDir, dist: 0.74 },
        { dir: rightDir.clone().negate(), dist: 0.74 }
      );
    }

    for (let i = 0; i < horizRays.length; i++) {
      const r = horizRays[i];
      this.horizRaycaster.set(centerWaterPos, r.dir);
      this.horizRaycaster.far = r.dist;
      const hits = this.horizRaycaster.intersectObjects(obstacles, true);
      for (let h = 0; h < hits.length; h++) {
        const hit = hits[h];
        if (hit.distance >= r.dist) continue;
        let cur: THREE.Object3D | null = hit.object;
        let isSelf = false;
        while (cur) {
          if (cur === this.group || cur === this.boatMesh) {
            isSelf = true;
            break;
          }
          cur = cur.parent;
        }
        if (!isSelf) {
          return true;
        }
      }
    }

    return false;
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

  public update(delta: number, input: InputManager, elapsed: number): void {
    if (!this.boatMesh) return;

    if (this.isSailing) {
      // 1. Process Steering (A / D)
      let steerInput = 0;
      if (input.left) steerInput += 1;
      if (input.right) steerInput -= 1;

      // Steering authority: responsive when moving, gentle when stationary
      const effectiveTurnSpeed = (Math.abs(this.speed) > 0.2 ? this.turnSpeed : this.turnSpeed * 0.65);
      const steerDelta = steerInput * effectiveTurnSpeed * delta;
      const candidateHeading = this.heading + steerDelta;

      // Only block steering rotation if current heading is clear and new heading would clip into an obstacle
      if (
        !this.isColliding(this.group.position, candidateHeading) ||
        this.isColliding(this.group.position, this.heading)
      ) {
        this.heading = candidateHeading;
      }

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

      // 3. Movement with Directional Collision Prevention & Smooth Wall-Sliding
      const moveDistance = this.speed * delta;
      if (Math.abs(moveDistance) > 0.0001) {
        const moveSign = moveDistance >= 0 ? 1 : -1;
        const forwardDir = new THREE.Vector3(0, 0, -1).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.heading);
        const moveVec = forwardDir.clone().multiplyScalar(moveDistance);
        const candidatePos = this.group.position.clone().add(moveVec);

        if (!this.isColliding(candidatePos, this.heading, moveSign)) {
          this.group.position.x = candidatePos.x;
          this.group.position.z = candidatePos.z;
        } else {
          // Attempt wall-slide along X axis if clear
          const slideXPos = new THREE.Vector3(candidatePos.x, this.group.position.y, this.group.position.z);
          const canSlideX = Math.abs(moveVec.x) > 0.001 && !this.isColliding(slideXPos, this.heading, moveSign);

          // Attempt wall-slide along Z axis if clear
          const slideZPos = new THREE.Vector3(this.group.position.x, this.group.position.y, candidatePos.z);
          const canSlideZ = Math.abs(moveVec.z) > 0.001 && !this.isColliding(slideZPos, this.heading, moveSign);

          if (canSlideX && !canSlideZ) {
            this.group.position.x = slideXPos.x;
            this.speed *= 0.96;
          } else if (canSlideZ && !canSlideX) {
            this.group.position.z = slideZPos.z;
            this.speed *= 0.96;
          } else if (canSlideX && canSlideZ) {
            this.group.position.x = slideXPos.x;
            this.group.position.z = slideZPos.z;
          } else {
            // Direct hull impact against rock / cliff / structure
            if (Math.abs(this.speed) > 0.6) {
              this.sfx.playBoatSplash();
            }
            this.speed = 0;
          }
        }
      }

      // 5. Dynamic Banking & Pitch from sailing velocity
      const targetRoll = -steerInput * Math.min(Math.abs(this.speed) / this.maxForwardSpeed, 1.0) * 0.045;
      this.roll = THREE.MathUtils.lerp(this.roll, targetRoll, 4.0 * delta);

      // Bow rises when accelerating forward, dips when reversing
      const targetPitch = (this.speed / this.maxForwardSpeed) * -0.025;
      this.pitch = THREE.MathUtils.lerp(this.pitch, targetPitch, 4.0 * delta);

      // 6. Water Wake generation
      if (Math.abs(this.speed) > 0.6) {
        this.wakeDropTimer += delta;
        const dropInterval = THREE.MathUtils.lerp(0.24, 0.08, Math.abs(this.speed) / this.maxForwardSpeed);
        if (this.wakeDropTimer >= dropInterval) {
          this.emitWakeParticle();
          this.wakeDropTimer = 0;
        }
      }
    } else {
      // Idle coasting friction
      this.speed = THREE.MathUtils.lerp(this.speed, 0, 3.0 * delta);
      this.roll = THREE.MathUtils.lerp(this.roll, 0, 3.0 * delta);
      this.pitch = THREE.MathUtils.lerp(this.pitch, 0, 3.0 * delta);
    }

    // 7. Gentle nautical buoyancy swells (calibrated so water never floods the hull)
    const boatX = this.group.position.x;
    const boatZ = this.group.position.z;
    const gentleHeave = Math.sin(elapsed * 1.5 + boatX * 0.05 + boatZ * 0.05) * 0.015;
    const gentlePitch = Math.sin(elapsed * 1.2 + boatZ * 0.06) * 0.012;
    const gentleRoll = Math.cos(elapsed * 1.0 + boatX * 0.06) * 0.014;

    this.group.position.y = this.baseWaterY + gentleHeave;
    this.group.rotation.set(
      this.pitch + gentlePitch,
      this.heading,
      this.roll + gentleRoll,
      'YXZ'
    );

    // 8. Update Oars Animation
    if (this.oarMixer && (this.oarActions.forward.length > 0 || this.oarActions.backward.length > 0)) {
      let targetOarState: 'forward' | 'backward' | 'turnLeft' | 'turnRight' | 'idle' = 'idle';
      if (this.isSailing) {
        if (input.forward) {
          targetOarState = 'forward';
        } else if (input.backward) {
          targetOarState = 'backward';
        } else if (input.left) {
          targetOarState = 'turnLeft';
        } else if (input.right) {
          targetOarState = 'turnRight';
        }
      }

      if (this.currentOarState !== targetOarState) {
        // Fade out previous state actions
        if (this.currentOarState !== 'idle') {
          this.oarActions[this.currentOarState].forEach((a) => a.fadeOut(0.2));
        }

        // Fade in new target actions
        if (targetOarState !== 'idle') {
          const nextActions = this.oarActions[targetOarState].length > 0
            ? this.oarActions[targetOarState]
            : this.oarActions.forward;

          nextActions.forEach((a) => {
            a.reset();
            a.setEffectiveTimeScale(input.sprint ? 1.4 : 1.0);
            a.fadeIn(0.2);
            a.play();
          });
        }

        this.currentOarState = targetOarState;
      }

      if (this.currentOarState !== 'idle') {
        const timeScale = input.sprint ? 1.4 : 1.0;
        this.oarActions[this.currentOarState].forEach((a) => {
          a.timeScale = timeScale;
        });
      }

      this.oarMixer.update(delta);
    } else {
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
    }

    // 9. Update Wake Particles
    this.updateWakeParticles(delta);
  }

  private emitWakeParticle(): void {
    // Stern wake position: slightly behind the boat
    const sternOffset = new THREE.Vector3(0, 0, 1.8).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.heading);
    const wakePos = this.group.position.clone().add(sternOffset);
    wakePos.y = -0.04; // Just above oceanMesh at y = -0.05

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
