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
  public boatMesh: THREE.Group;
  public isSailing = false;
  private oarL: THREE.Object3D;
  private oarR: THREE.Object3D;

  public speed = 0;
  private readonly maxForwardSpeed = 9.0;
  private readonly sprintForwardSpeed = 14.0;
  private readonly maxReverseSpeed = 3.5;
  private readonly acceleration = 6.5;
  private readonly waterFriction = 2.4;
  private readonly turnSpeed = 1.55;

  public heading = 0;
  private pitch = 0;
  private roll = 0;
  private baseWaterY = 0.55;
  private rowCycle = 0;

  private player: Player | null = null;
  private readonly sfx: SoundEffects;
  private obstacleObjects: THREE.Object3D[] = [];
  private downRaycaster = new THREE.Raycaster();
  private horizRaycaster = new THREE.Raycaster();
  private rayDownVec = new THREE.Vector3(0, -1, 0);
  private tempForward = new THREE.Vector3();
  private tempRight = new THREE.Vector3();

  private rowAudioTimer = 0;
  private readonly rowAudioInterval = 1.05;

  private wakeGroup = new THREE.Group();
  private wakeParticles: WakeParticle[] = [];
  private wakeDropTimer = 0;
  private rippleMaterial: THREE.MeshBasicMaterial;
  private rippleGeometry: THREE.RingGeometry;

  public readonly dockPosition = new THREE.Vector3(16.0, 0.05, 4.0);
  public readonly dockGangwayPosition = new THREE.Vector3(12.0, 1.35, 14.0);

  constructor(scene: THREE.Scene, sfx: SoundEffects) {
    this.sfx = sfx;
    (this.horizRaycaster as THREE.Raycaster & { firstHitOnly?: boolean }).firstHitOnly = true;

    this.group = new THREE.Group();
    this.group.name = 'Boat_Entity';
    this.group.position.copy(this.dockPosition);
    this.heading = -Math.PI * 0.4;
    this.group.rotation.y = this.heading;
    scene.add(this.group);

    const { boat, oarL, oarR } = this.createProceduralRowboat();
    this.boatMesh = boat;
    this.oarL = oarL;
    this.oarR = oarR;
    this.group.add(this.boatMesh);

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

  private createProceduralRowboat(): {
    boat: THREE.Group;
    oarL: THREE.Object3D;
    oarR: THREE.Object3D;
  } {
    const boat = new THREE.Group();
    const hullMat = new THREE.MeshStandardMaterial({ color: 0x7c4a26, roughness: 0.78 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x4b2e17, roughness: 0.85 });
    const seatMat = new THREE.MeshStandardMaterial({ color: 0x9c663b, roughness: 0.75 });
    const oarMat = new THREE.MeshStandardMaterial({ color: 0xb88655, roughness: 0.72 });

    // Main hull body along -Z (forward)
    const hull = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.42, 3.1), hullMat);
    hull.position.set(0, 0.14, 0);
    hull.castShadow = true;
    hull.receiveShadow = true;
    boat.add(hull);

    // Tapered bow (-Z)
    const bow = new THREE.Mesh(new THREE.ConeGeometry(0.78, 1.0, 4), hullMat);
    bow.rotation.x = -Math.PI / 2;
    bow.rotation.z = Math.PI / 4;
    bow.scale.set(1.2, 1.0, 0.42);
    bow.position.set(0, 0.16, -1.95);
    bow.castShadow = true;
    boat.add(bow);

    // Side gunwales
    const sideL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.24, 3.1), trimMat);
    sideL.position.set(-0.66, 0.38, 0);
    sideL.castShadow = true;
    boat.add(sideL);
    const sideR = sideL.clone();
    sideR.position.x = 0.66;
    boat.add(sideR);

    // Thwart bench
    const bench = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.08, 0.45), seatMat);
    bench.position.set(0, 0.32, 0.1);
    bench.castShadow = true;
    boat.add(bench);

    // Oars
    const makeOar = (side: number): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.72, 0.46, -0.15);
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.85, 8), oarMat);
      shaft.rotation.z = side * (Math.PI / 2 - 0.28);
      shaft.position.set(side * 0.55, -0.14, 0);
      shaft.castShadow = true;
      pivot.add(shaft);

      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.03, 0.46), trimMat);
      blade.position.set(side * 1.35, -0.36, 0);
      blade.rotation.y = Math.PI / 2;
      blade.castShadow = true;
      pivot.add(blade);
      boat.add(pivot);
      return pivot;
    };

    const oarL = makeOar(-1);
    const oarR = makeOar(1);

    return { boat, oarL, oarR };
  }

  public setObstacleObjects(objects: THREE.Object3D[]): void {
    this.obstacleObjects = objects;
  }

  public get position(): THREE.Vector3 {
    return this.group.position;
  }

  public isColliding(testPos: THREE.Vector3, testHeading: number, moveSign = 0): boolean {
    if (this.obstacleObjects.length === 0) return false;

    const forwardDir = this.tempForward
      .set(0, 0, -1)
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), testHeading);
    const rightDir = this.tempRight
      .set(1, 0, 0)
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), testHeading);

    const samplePoints: THREE.Vector3[] = [];
    if (moveSign >= 0) {
      samplePoints.push(
        testPos.clone().addScaledVector(forwardDir, 1.9),
        testPos.clone().addScaledVector(forwardDir, 1.2).addScaledVector(rightDir, -0.55),
        testPos.clone().addScaledVector(forwardDir, 1.2).addScaledVector(rightDir, 0.55)
      );
    }
    if (moveSign <= 0) {
      samplePoints.push(
        testPos.clone().addScaledVector(forwardDir, -1.7),
        testPos.clone().addScaledVector(forwardDir, -1.1).addScaledVector(rightDir, -0.55),
        testPos.clone().addScaledVector(forwardDir, -1.1).addScaledVector(rightDir, 0.55)
      );
    }

    this.downRaycaster.far = 60.0;
    for (const pt of samplePoints) {
      this.downRaycaster.set(new THREE.Vector3(pt.x, 40.0, pt.z), this.rayDownVec);
      const hits = this.downRaycaster.intersectObjects(this.obstacleObjects, true);
      if (hits.length > 0 && hits[0].point.y > 0.15) {
        return true;
      }
    }

    const centerWaterPos = new THREE.Vector3(testPos.x, 0.35, testPos.z);
    const checkDir = moveSign >= 0 ? forwardDir : forwardDir.clone().negate();
    this.horizRaycaster.set(centerWaterPos, checkDir);
    this.horizRaycaster.far = 1.85;
    const hHits = this.horizRaycaster.intersectObjects(this.obstacleObjects, true);
    if (hHits.length > 0 && hHits[0].distance < 1.85) {
      return true;
    }

    return false;
  }

  public mount(player: Player): void {
    if (this.isSailing) return;
    this.isSailing = true;
    this.player = player;
    player.setInBoat(true);

    this.boatMesh.add(player.group);
    player.group.position.set(0, 0.34, 0.12);
    player.group.rotation.set(0, Math.PI, 0); // Face bow (-Z)
    this.sfx.playRowStroke();
  }

  public dismount(scene: THREE.Scene): void {
    if (!this.isSailing || !this.player) return;
    const player = this.player;
    this.isSailing = false;
    this.speed = 0;

    scene.attach(player.group);
    player.group.rotation.set(0, this.heading, 0);

    // Find safest shore exit point near boat or beach
    const candidates = [
      this.group.position.clone().add(new THREE.Vector3(-2.5, 2.0, 0)),
      this.group.position.clone().add(new THREE.Vector3(0, 2.0, 2.5)),
      this.dockGangwayPosition.clone().add(new THREE.Vector3(0, 1.0, 0)),
    ];

    let exitPos = this.dockGangwayPosition.clone();
    this.downRaycaster.far = 30.0;
    for (const c of candidates) {
      this.downRaycaster.set(new THREE.Vector3(c.x, 20.0, c.z), this.rayDownVec);
      const hits = this.downRaycaster.intersectObjects(this.obstacleObjects, true);
      if (hits.length > 0 && hits[0].point.y > 0.1) {
        exitPos = new THREE.Vector3(c.x, hits[0].point.y + 0.15, c.z);
        break;
      }
    }

    player.teleport(exitPos);
    player.setInBoat(false);
    this.player = null;
  }

  public update(delta: number, input: InputManager, elapsed: number): void {
    const bobY = Math.sin(elapsed * 2.0) * 0.05;
    const idleRoll = Math.sin(elapsed * 1.4) * 0.025;
    const idlePitch = Math.cos(elapsed * 1.6) * 0.015;

    if (this.isSailing) {
      let throttle = 0;
      if (input.forward) throttle += 1;
      if (input.backward) throttle -= 1;

      let steer = 0;
      if (input.left) steer += 1;
      if (input.right) steer -= 1;

      const maxFwd = input.sprint ? this.sprintForwardSpeed : this.maxForwardSpeed;
      if (throttle > 0) {
        this.speed = THREE.MathUtils.lerp(this.speed, maxFwd, this.acceleration * delta);
      } else if (throttle < 0) {
        this.speed = THREE.MathUtils.lerp(this.speed, -this.maxReverseSpeed, this.acceleration * delta);
      } else {
        this.speed = THREE.MathUtils.lerp(this.speed, 0, this.waterFriction * delta);
      }

      if (Math.abs(steer) > 0.01) {
        const nextHeading = this.heading + steer * this.turnSpeed * delta;
        if (!this.isColliding(this.group.position, nextHeading, 0)) {
          this.heading = nextHeading;
        }
      }

      if (Math.abs(this.speed) > 0.05) {
        const forwardVec = new THREE.Vector3(0, 0, -1).applyAxisAngle(
          new THREE.Vector3(0, 1, 0),
          this.heading
        );
        const stepPos = this.group.position.clone().addScaledVector(forwardVec, this.speed * delta);
        // Keep within ocean disk bounds (radius < 220)
        if (Math.hypot(stepPos.x, stepPos.z) < 220 && !this.isColliding(stepPos, this.heading, Math.sign(this.speed))) {
          this.group.position.x = stepPos.x;
          this.group.position.z = stepPos.z;
        } else {
          this.speed = 0;
        }
      }

      // Animate oars when rowing
      const isRowing = Math.abs(throttle) > 0 || Math.abs(steer) > 0;
      if (isRowing) {
        this.rowCycle += delta * (input.sprint ? 6.5 : 4.5);
        const swing = Math.sin(this.rowCycle) * 0.45;
        const dip = Math.cos(this.rowCycle) * 0.22;
        this.oarL.rotation.set(dip, -swing, 0);
        this.oarR.rotation.set(dip, swing, 0);

        this.rowAudioTimer += delta;
        if (this.rowAudioTimer >= this.rowAudioInterval) {
          this.rowAudioTimer = 0;
          this.sfx.playRowStroke();
        }
      } else {
        this.oarL.rotation.set(0, 0, 0);
        this.oarR.rotation.set(0, 0, 0);
      }

      this.pitch = THREE.MathUtils.lerp(this.pitch, (this.speed / this.maxForwardSpeed) * 0.06, 6 * delta);
      this.roll = THREE.MathUtils.lerp(this.roll, -steer * 0.09, 6 * delta);

      // Spawn water wake ripples
      if (Math.abs(this.speed) > 1.2) {
        this.wakeDropTimer += delta;
        if (this.wakeDropTimer > 0.16) {
          this.wakeDropTimer = 0;
          const stern = this.group.position
            .clone()
            .add(new THREE.Vector3(0, 0, 1.6).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.heading));
          stern.y = 0.02;
          const ring = new THREE.Mesh(this.rippleGeometry, this.rippleMaterial.clone());
          ring.position.copy(stern);
          this.wakeGroup.add(ring);
          this.wakeParticles.push({ mesh: ring, life: 0, maxLife: 1.4, initialScale: 0.6, targetScale: 2.8 });
        }
      }
    } else {
      this.pitch = THREE.MathUtils.lerp(this.pitch, 0, 4 * delta);
      this.roll = THREE.MathUtils.lerp(this.roll, 0, 4 * delta);
    }

    this.group.position.y = this.baseWaterY + bobY;
    this.group.rotation.set(this.pitch + idlePitch, this.heading, this.roll + idleRoll);

    // Update wake ripples
    for (let i = this.wakeParticles.length - 1; i >= 0; i--) {
      const wp = this.wakeParticles[i];
      wp.life += delta;
      const t = wp.life / wp.maxLife;
      if (t >= 1) {
        this.wakeGroup.remove(wp.mesh);
        (wp.mesh.material as THREE.Material).dispose();
        this.wakeParticles.splice(i, 1);
      } else {
        const s = THREE.MathUtils.lerp(wp.initialScale, wp.targetScale, t);
        wp.mesh.scale.set(s, 1, s);
        (wp.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.5;
      }
    }
  }
}
