import * as THREE from 'three';
import type { InputManager } from './InputManager';
import type { SoundEffects } from './SoundEffects';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type RAPIER from '@dimforge/rapier3d-compat';

type AnimState = 'idle' | 'walk' | 'sprint' | 'jump' | 'kick' | 'sit_idle';

export class Player {
  public readonly group: THREE.Group;
  public velocity = new THREE.Vector3();
  public verticalVelocity = 0;
  public isGrounded = true;
  public speed = 0;
  public isImmobilized = false;

  private walkSpeed = 4.5;
  private sprintSpeed = 8.4;
  private jumpForce = 9.0;
  private gravity = 24.0;

  private timeSinceGrounded = 0;
  private jumpBufferTimer = 0;
  private readonly coyoteTime = 0.12;
  private readonly jumpBufferDuration = 0.15;

  private collider: RAPIER.Collider | null = null;
  private rigidBody: RAPIER.RigidBody | null = null;
  private characterController: RAPIER.KinematicCharacterController | null = null;
  public readonly capsuleHalfHeight = 0.62;
  public readonly capsuleRadius = 0.24;
  public readonly capsuleCenterOffset = 0.89;

  private physicsWorld: PhysicsWorld | null = null;
  public isKicking = false;
  private kickTimer = 0;
  private lastFootstepPhase = 0;
  private isInBoat = false;

  // Blender keyframed AnimationMixer & actions
  private mixer: THREE.AnimationMixer | null = null;
  private idleAction: THREE.AnimationAction | null = null;
  private walkAction: THREE.AnimationAction | null = null;
  private sprintAction: THREE.AnimationAction | null = null;
  private jumpAction: THREE.AnimationAction | null = null;
  private kickAction: THREE.AnimationAction | null = null;
  private sitIdleAction: THREE.AnimationAction | null = null;
  private currentAction: THREE.AnimationAction | null = null;
  private currentAnimState: AnimState = 'idle';

  private raycaster = new THREE.Raycaster();
  private rayDown = new THREE.Vector3(0, -1, 0);
  private walkableObjects: THREE.Object3D[] = [];

  constructor(
    characterRoot: THREE.Group,
    private readonly input: InputManager,
    private readonly sfx: SoundEffects,
    animations: THREE.AnimationClip[] = []
  ) {
    this.group = characterRoot;
    (this.raycaster as THREE.Raycaster & { firstHitOnly?: boolean }).firstHitOnly = true;
    this.setupAnimations(animations);
  }

  private setupAnimations(animations: THREE.AnimationClip[]): void {
    if (!animations || animations.length === 0) return;

    this.mixer = new THREE.AnimationMixer(this.group);
    const prefix = `${this.group.name}/`;

    for (const origClip of animations) {
      let clip = origClip;
      if (origClip.tracks.some((t) => t.name.startsWith(prefix))) {
        const tracks = origClip.tracks.map((t) => {
          if (!t.name.startsWith(prefix)) return t;
          const cloned = t.clone();
          cloned.name = cloned.name.substring(prefix.length);
          return cloned;
        });
        clip = new THREE.AnimationClip(origClip.name, origClip.duration, tracks);
      }

      const lower = clip.name.toLowerCase();
      const action = this.mixer.clipAction(clip);

      if (lower === 'idle') this.idleAction = action;
      else if (lower === 'walk') this.walkAction = action;
      else if (lower === 'sprint') this.sprintAction = action;
      else if (lower === 'jump') this.jumpAction = action;
      else if (lower === 'kick') this.kickAction = action;
      else if (lower.includes('sit')) this.sitIdleAction = action;
    }

    if (this.idleAction) {
      this.idleAction.play();
      this.currentAction = this.idleAction;
      this.currentAnimState = 'idle';
    }
  }

  public setupPhysics(physics: PhysicsWorld): void {
    this.physicsWorld = physics;
    const initialPos = this.group.position;

    const bodyDesc = physics.rapier.RigidBodyDesc.kinematicPositionBased()
      .setTranslation(initialPos.x, initialPos.y + this.capsuleCenterOffset, initialPos.z);
    this.rigidBody = physics.world.createRigidBody(bodyDesc);

    const colliderDesc = physics.rapier.ColliderDesc.capsule(this.capsuleHalfHeight, this.capsuleRadius);
    colliderDesc.setFriction(0.0);
    colliderDesc.setRestitution(0.0);
    this.collider = physics.world.createCollider(colliderDesc, this.rigidBody);

    const offset = 0.03;
    this.characterController = physics.world.createCharacterController(offset);
    this.characterController.enableAutostep(0.75, 0.22, true);
    this.characterController.enableSnapToGround(0.65);
    this.characterController.setMaxSlopeClimbAngle((58 * Math.PI) / 180);
    this.characterController.setMinSlopeSlideAngle((65 * Math.PI) / 180);
    this.characterController.setApplyImpulsesToDynamicBodies(true);
    this.characterController.setCharacterMass(75.0);
  }

  public setInBoat(inBoat: boolean): void {
    this.isImmobilized = inBoat;
    this.isInBoat = inBoat;
    if (this.collider) {
      this.collider.setEnabled(!inBoat);
    }

    if (inBoat) {
      const target = this.sitIdleAction || this.idleAction;
      if (target && target !== this.currentAction) {
        if (this.currentAction) this.currentAction.fadeOut(0.15);
        target.reset().setLoop(THREE.LoopRepeat, Infinity).fadeIn(0.15).play();
        this.currentAction = target;
        this.currentAnimState = 'sit_idle';
      }
    } else if (this.idleAction) {
      if (this.currentAction && this.currentAction !== this.idleAction) {
        this.currentAction.fadeOut(0.15);
      }
      this.idleAction.reset().setLoop(THREE.LoopRepeat, Infinity).fadeIn(0.15).play();
      this.currentAction = this.idleAction;
      this.currentAnimState = 'idle';
    }
  }

  public setWalkableObjects(objects: THREE.Object3D[]): void {
    this.walkableObjects = objects;
  }

  public teleport(pos: THREE.Vector3): void {
    this.group.position.copy(pos);
    if (this.rigidBody) {
      this.rigidBody.setTranslation(
        { x: pos.x, y: pos.y + this.capsuleCenterOffset, z: pos.z },
        true
      );
    }
    this.velocity.set(0, 0, 0);
    this.verticalVelocity = 0;
  }

  public update(delta: number, cameraAngleY: number): void {
    if (this.isImmobilized) {
      this.velocity.set(0, 0, 0);
      this.speed = 0;
      if (this.mixer) {
        this.mixer.update(delta);
      }
      return;
    }

    if (this.isGrounded) {
      this.timeSinceGrounded = 0;
    } else {
      this.timeSinceGrounded += delta;
    }

    if (this.input.jump) {
      this.jumpBufferTimer = this.jumpBufferDuration;
    } else if (this.jumpBufferTimer > 0) {
      this.jumpBufferTimer -= delta;
    }

    const isMoving = this.input.forward || this.input.backward || this.input.left || this.input.right;
    const targetMaxSpeed = this.input.sprint ? this.sprintSpeed : this.walkSpeed;

    const moveDir = new THREE.Vector3();
    if (this.input.forward) moveDir.z -= 1;
    if (this.input.backward) moveDir.z += 1;
    if (this.input.left) moveDir.x -= 1;
    if (this.input.right) moveDir.x += 1;

    if (moveDir.lengthSq() > 0) {
      moveDir.normalize();
      moveDir.applyAxisAngle(new THREE.Vector3(0, 1, 0), cameraAngleY);

      const accel = this.isGrounded ? 22.0 : 8.0;
      this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, moveDir.x * targetMaxSpeed, accel * delta);
      this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, moveDir.z * targetMaxSpeed, accel * delta);

      const targetRotation = Math.atan2(moveDir.x, moveDir.z);
      let diff = targetRotation - this.group.rotation.y;
      while (diff < -Math.PI) diff += Math.PI * 2;
      while (diff > Math.PI) diff -= Math.PI * 2;
      this.group.rotation.y += diff * 16.0 * delta;
    } else {
      const friction = this.isGrounded ? 18.0 : 3.0;
      this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, 0, friction * delta);
      this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, 0, friction * delta);
    }

    this.speed = Math.hypot(this.velocity.x, this.velocity.z);

    const canJump = this.isGrounded || this.timeSinceGrounded < this.coyoteTime;
    if (this.jumpBufferTimer > 0 && canJump && this.verticalVelocity <= 0.1) {
      this.verticalVelocity = this.jumpForce;
      this.isGrounded = false;
      this.timeSinceGrounded = this.coyoteTime;
      this.jumpBufferTimer = 0;
      this.sfx.playJump();
    }

    if (this.input.consumeKick() && !this.isKicking) {
      this.isKicking = true;
      this.kickTimer = 0.42;
      this.sfx.playKick();

      if (this.physicsWorld) {
        const kickDir = new THREE.Vector3(0, 0, 1).applyAxisAngle(
          new THREE.Vector3(0, 1, 0),
          this.group.rotation.y
        );
        this.physicsWorld.kickNearbyDynamicProps(this.group.position, kickDir, 1.6, 260);
      }
    }

    if (this.isKicking) {
      this.kickTimer -= delta;
      if (this.kickTimer <= 0) {
        this.isKicking = false;
      }
    }

    if (this.characterController && this.collider && this.rigidBody) {
      this.verticalVelocity -= this.gravity * delta;
      this.verticalVelocity = Math.max(this.verticalVelocity, -28.0);

      const desiredTranslation = {
        x: this.velocity.x * delta,
        y: this.verticalVelocity * delta,
        z: this.velocity.z * delta,
      };

      this.characterController.computeColliderMovement(this.collider, desiredTranslation);
      const computedMove = this.characterController.computedMovement();

      if (desiredTranslation.y > 0.001 && computedMove.y < desiredTranslation.y * 0.5) {
        this.verticalVelocity = Math.min(this.verticalVelocity, 0);
      }

      const wasGrounded = this.isGrounded;
      this.isGrounded = this.characterController.computedGrounded();

      if (this.isGrounded) {
        if (!wasGrounded && this.verticalVelocity < -3.0) {
          this.sfx.playLand();
        }
        if (this.verticalVelocity < 0) {
          this.verticalVelocity = -3.0;
        }
      }

      const currentTrans = this.rigidBody.translation();
      const moveX = this.isGrounded && !isMoving ? 0 : computedMove.x;
      const moveZ = this.isGrounded && !isMoving ? 0 : computedMove.z;
      const nextX = currentTrans.x + moveX;
      const nextY = Math.max(currentTrans.y + computedMove.y, this.capsuleCenterOffset - 0.35);
      const nextZ = currentTrans.z + moveZ;

      if (nextY <= this.capsuleCenterOffset - 0.33) {
        this.isGrounded = true;
        this.verticalVelocity = -3.0;
      }

      this.rigidBody.setNextKinematicTranslation({ x: nextX, y: nextY, z: nextZ });
      this.group.position.set(nextX, nextY - this.capsuleCenterOffset, nextZ);
    } else {
      this.verticalVelocity -= this.gravity * delta;
      this.group.position.x += this.velocity.x * delta;
      this.group.position.z += this.velocity.z * delta;
      this.group.position.y += this.verticalVelocity * delta;
      this.handleGroundCollision();
    }

    this.updateModelAnimations(delta, isMoving);
  }

  private updateModelAnimations(delta: number, isMoving: boolean): void {
    if (!this.mixer || this.isInBoat) return;

    let targetState: AnimState = 'idle';
    if (this.isKicking && this.kickAction) {
      targetState = 'kick';
    } else if (!this.isGrounded) {
      targetState = 'jump';
    } else if (isMoving) {
      targetState = this.input.sprint && this.sprintAction ? 'sprint' : 'walk';
    }

    if (this.currentAnimState !== targetState) {
      const prevAction = this.currentAction;
      let nextAction: THREE.AnimationAction | null = null;

      if (targetState === 'kick') nextAction = this.kickAction;
      else if (targetState === 'jump') nextAction = this.jumpAction;
      else if (targetState === 'sprint') nextAction = this.sprintAction || this.walkAction;
      else if (targetState === 'walk') nextAction = this.walkAction;
      else nextAction = this.idleAction;

      if (nextAction && nextAction !== prevAction) {
        let matchedTime = 0;
        if (
          prevAction &&
          ((prevAction === this.walkAction && nextAction === this.sprintAction) ||
            (prevAction === this.sprintAction && nextAction === this.walkAction))
        ) {
          const prevDur = prevAction.getClip().duration;
          const nextDur = nextAction.getClip().duration;
          if (prevDur > 0 && nextDur > 0) {
            matchedTime = ((prevAction.time % prevDur) / prevDur) * nextDur;
          }
        }

        nextAction.reset();
        if (matchedTime > 0) nextAction.time = matchedTime;

        if (targetState === 'jump' || targetState === 'kick') {
          nextAction.setLoop(THREE.LoopOnce, 1);
          nextAction.clampWhenFinished = true;
          nextAction.fadeIn(0.1);
        } else {
          nextAction.setLoop(THREE.LoopRepeat, Infinity);
          nextAction.fadeIn(0.16);
        }

        if (prevAction) {
          prevAction.fadeOut(0.16);
        }
        nextAction.play();
        this.currentAction = nextAction;
      }

      this.currentAnimState = targetState;
    }

    if (this.currentAnimState === 'walk' && this.walkAction) {
      this.walkAction.timeScale = THREE.MathUtils.clamp(this.speed / this.walkSpeed, 0.6, 1.8);
    } else if (this.currentAnimState === 'sprint' && this.sprintAction) {
      this.sprintAction.timeScale = THREE.MathUtils.clamp(this.speed / this.sprintSpeed, 0.6, 1.8);
    }

    // Footstep audio triggers synchronized with walk/sprint cycle
    const activeMove =
      this.currentAnimState === 'sprint'
        ? this.sprintAction
        : this.currentAnimState === 'walk'
          ? this.walkAction
          : null;

    if (activeMove) {
      const dur = activeMove.getClip().duration;
      if (dur > 0) {
        const phase = (activeMove.time % dur) / dur < 0.5 ? 1 : 2;
        if (phase !== this.lastFootstepPhase) {
          this.sfx.playFootstep(this.group.position.y < 2.0 ? 'wood' : 'grass');
          this.lastFootstepPhase = phase;
        }
      }
    } else {
      this.lastFootstepPhase = 0;
    }

    this.mixer.update(delta);
  }

  private handleGroundCollision(): void {
    if (this.walkableObjects.length === 0) return;

    const rayOrigin = new THREE.Vector3(
      this.group.position.x,
      this.group.position.y + 1.2,
      this.group.position.z
    );
    this.raycaster.set(rayOrigin, this.rayDown);
    this.raycaster.far = 4.0;
    const hits = this.raycaster.intersectObjects(this.walkableObjects, true);

    if (hits.length > 0) {
      const groundY = hits[0].point.y;
      if (this.group.position.y <= groundY + 0.88) {
        if (!this.isGrounded && this.verticalVelocity < -2.0) {
          this.sfx.playLand();
        }
        this.group.position.y = THREE.MathUtils.lerp(this.group.position.y, groundY, 0.45);
        this.verticalVelocity = 0;
        this.isGrounded = true;
      } else {
        this.isGrounded = false;
      }
    } else if (this.group.position.y <= -0.35) {
      this.group.position.y = -0.35;
      this.verticalVelocity = -3.0;
      this.isGrounded = true;
    } else {
      this.isGrounded = false;
    }
  }
}
