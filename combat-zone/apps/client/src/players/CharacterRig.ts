import * as THREE from "three";
import { HELD_WEAPON_SCALE, type CharacterGrip } from "./characterGrips";

/** What a character is doing this frame. Model space: +Z ahead, +X left. */
export interface CharacterStance {
  /** Metres per second. */
  readonly forwardSpeed: number;
  readonly leftSpeed: number;
  readonly verticalSpeed: number;
  /** Radians up. */
  readonly pitch: number;
  readonly isGrounded: boolean;
  readonly isCrouching: boolean;
  /** Leaning: -1 fully left, 1 fully right. */
  readonly peek: number;
  readonly isAlive: boolean;
  /** 0 to 1 through a reload, or null. */
  readonly reloadProgress: number | null;
}

type LoopName = "Idle_Gun_Pointing" | "Run" | "Run_Back" | "Run_Left" | "Run_Right" | "Walk";

/** Metres covered by one whole cycle of the clip. */
const RUN_CYCLE_METERS = 3.3;
const WALK_CYCLE_METERS = 2.2;

/** Where in each clip the left foot swings when it does in "Run". */
const STEP_OFFSETS: Readonly<Record<LoopName, number>> = {
  Idle_Gun_Pointing: 0,
  Run: 0,
  Run_Back: 0.86,
  Run_Left: 0.49,
  Run_Right: 0,
  Walk: 0.58,
};

/** Ankles of a standing character. */
const FOOT_HEIGHT = 0.023;
const CROUCH_DROP = 0.45;
const CROUCH_LEAN = 0.5;
/** Metres the hips go along with a full lean; the feet stay where they are. */
const PEEK_HIPS = 0.2;
/** Radians the back bends sideways, standing and crouched. */
const PEEK_BEND = 0.78;
const PEEK_BEND_CROUCHED = 0.58;
/** Chest turned a little to the right, left shoulder ahead. */
const STANCE_YAW = -0.42;
/** Ankle to the palm of a closed hand. */
const PALM = 0.115;
/** From the middle of a hand to what it holds: a handle, or a surface. */
const HANDLE_DEPTH = 0.035;
const SURFACE_DEPTH = 0.026;
/** How far each finger joint closes, from the knuckle out. */
const FIST = [1.15, 1.2, 0.8] as const;
const TRIGGER = [0.35, 0.75, 0.5] as const;
const CUPPED = [0.75, 0.85, 0.5] as const;

/** A hand on the gun, relative to it. Fingers close towards the palm's side. */
function handOnGun(
  fingers: readonly [number, number, number],
  palm: readonly [number, number, number]
): THREE.Quaternion {
  const y = new THREE.Vector3(...fingers).normalize();
  const z = new THREE.Vector3(...palm).negate();
  z.addScaledVector(y, -z.dot(y)).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(y, z), y, z)
  );
}

// Model space: +x is the character's left, +y up, +z ahead.
const HAND_RIGHT = handOnGun([0.12, 0, 1], [1, -0.15, 0]);
const HAND_UNDER = handOnGun([-0.6, 0.1, 0.8], [-0.2, 1, 0]);
const HAND_SIDE = handOnGun([-0.25, 0, 1], [-1, 0, 0]);
/** Shorter hops, such as over a stair edge, keep the running legs. */
const AIRBORNE_DELAY = 0.07;

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

const FINGERS = ["Index", "Middle", "Ring", "Pinky", "Thumb"] as const;

function ease(current: number, target: number, speed: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-speed * dt));
}

function smooth(from: number, to: number, value: number): number {
  return THREE.MathUtils.smoothstep(value, from, to);
}

interface Limb {
  readonly upper: THREE.Object3D;
  readonly lower: THREE.Object3D;
  readonly upperLength: number;
  readonly lowerLength: number;
}

/**
 * Plays a character's clips and bends its body on top of them: the clips only
 * know how to stand, run and die. Legs reach for the feet, arms for the gun,
 * so crouching, jumping, aiming and reloading work with any of the clips.
 */
export class CharacterRig {
  private readonly model: THREE.Object3D;
  private readonly mixer: THREE.AnimationMixer;
  private readonly loops = new Map<LoopName, THREE.AnimationAction>();
  private readonly death: THREE.AnimationAction | null;
  private readonly weights = new Map<THREE.AnimationAction, number>();
  /** Holds the gun; +Z is where it points. */
  readonly gunMount = new THREE.Group();
  private readonly magazine: THREE.Mesh;

  private readonly root: THREE.Object3D;
  private readonly body: THREE.Object3D;
  private readonly spine: readonly THREE.Object3D[];
  private readonly head: THREE.Object3D;
  private readonly hips: THREE.Object3D;
  private readonly armL: Limb;
  private readonly armR: Limb;
  private readonly wristL: THREE.Object3D;
  private readonly wristR: THREE.Object3D;
  private readonly legL: Limb;
  private readonly legR: Limb;
  private readonly footL: THREE.Object3D;
  private readonly footR: THREE.Object3D;
  private readonly fingers: readonly {
    readonly bone: THREE.Object3D;
    readonly grip: THREE.Quaternion;
  }[];

  /** The mixer skips bones whose clip value did not change, so edits are undone. */
  private readonly touched: readonly THREE.Object3D[];
  private readonly clean: readonly {
    readonly position: THREE.Vector3;
    readonly quaternion: THREE.Quaternion;
  }[];

  /** Hand and head rotations while pointing a gun straight ahead. */
  private readonly restHead = new THREE.Quaternion();

  private grip: CharacterGrip | null = null;
  private phase = 0;
  private moving = 0;
  /** Direction of travel, as a smoothed unit vector. */
  private ahead = 1;
  private aside = 0;
  /** How far the hips turn into that direction. */
  private hipYaw = 0;
  private crouch = 0;
  private air = 0;
  private airTime = 0;
  private legsUp = 0;
  private landing = 0;
  private dead = 0;
  private wasAlive = true;
  private reload = 0;
  private lastReloadProgress = 0;
  private kick = 0;
  private flinch = 0;
  private readonly flinchAxis = new THREE.Vector3(1, 0, 0);
  private swap = 0;

  private readonly modelRotation = new THREE.Quaternion();
  private readonly gunRotation = new THREE.Quaternion();
  private readonly gunPosition = new THREE.Vector3();
  private readonly v1 = new THREE.Vector3();
  private readonly v2 = new THREE.Vector3();
  private readonly v3 = new THREE.Vector3();
  private readonly v4 = new THREE.Vector3();
  private readonly v5 = new THREE.Vector3();
  private readonly v6 = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private readonly pole = new THREE.Vector3();
  private readonly q1 = new THREE.Quaternion();
  private readonly q2 = new THREE.Quaternion();
  private readonly q3 = new THREE.Quaternion();
  private readonly q4 = new THREE.Quaternion();

  /** Null for a model without the expected skeleton. */
  static create(
    model: THREE.Object3D,
    clips: readonly THREE.AnimationClip[]
  ): CharacterRig | null {
    const isComplete =
      ["Root", "Body", "Hips", "Chest", "Head", "WristL", "WristR", "FootL", "FootR"].every(
        (name) => model.getObjectByName(name)
      ) && clips.some((clip) => clip.name === "Idle_Gun_Pointing");
    return isComplete ? new CharacterRig(model, clips) : null;
  }

  private constructor(
    model: THREE.Object3D,
    clips: readonly THREE.AnimationClip[]
  ) {
    this.model = model;
    this.mixer = new THREE.AnimationMixer(model);
    const bone = (name: string) => model.getObjectByName(name)!;

    const names: readonly LoopName[] = [
      "Idle_Gun_Pointing",
      "Run",
      "Run_Back",
      "Run_Left",
      "Run_Right",
      "Walk",
    ];
    for (const name of names) {
      const clip = clips.find((candidate) => candidate.name === name);
      if (clip) {
        const action = this.mixer.clipAction(clip).play();
        const isIdle = name === "Idle_Gun_Pointing";
        action.setEffectiveWeight(isIdle ? 1 : 0);
        // Legs move with the ground covered, not with time.
        action.setEffectiveTimeScale(isIdle ? 1 : 0);
        this.loops.set(name, action);
      }
    }
    const deathClip = clips.find((clip) => clip.name === "Death");
    this.death = deathClip ? this.mixer.clipAction(deathClip) : null;
    if (this.death) {
      this.death.setLoop(THREE.LoopOnce, 1);
      this.death.clampWhenFinished = true;
      this.death.setEffectiveWeight(0);
    }

    this.root = bone("Root");
    this.body = bone("Body");
    this.hips = bone("Hips");
    this.head = bone("Head");
    this.spine = [bone("Abdomen"), bone("Torso"), bone("Chest")];
    this.wristL = bone("WristL");
    this.wristR = bone("WristR");
    this.footL = bone("FootL");
    this.footR = bone("FootR");

    this.mixer.update(0);
    model.updateWorldMatrix(true, true);
    this.readModelRotation();
    this.armL = this.measure(bone("UpperArmL"), bone("LowerArmL"), this.wristL);
    this.armR = this.measure(bone("UpperArmR"), bone("LowerArmR"), this.wristR);
    // The feet hang off the root, not the shins, and sit where the shins end.
    this.legL = this.measure(bone("UpperLegL"), bone("LowerLegL"), this.footL);
    this.legR = this.measure(bone("UpperLegR"), bone("LowerLegR"), this.footR);

    this.readRotation(this.head, this.restHead);

    const bend = new THREE.Euler();
    this.fingers = FINGERS.flatMap((finger) =>
      [1, 2, 3, 4].flatMap((joint) => {
        const left = model.getObjectByName(`${finger}${joint}L`);
        const right = model.getObjectByName(`${finger}${joint}R`);
        if (!left || !right) {
          return [];
        }
        // The right hand of the aiming clip, with the fingers closed.
        const close = (joints: readonly number[] | null) => {
          bend.setFromQuaternion(right.quaternion);
          if (joints && joint > 1) {
            bend.x = -joints[joint - 2];
          }
          return new THREE.Quaternion().setFromEuler(bend);
        };
        const isThumb = finger === "Thumb";
        return [
          {
            bone: right,
            grip: close(isThumb ? null : finger === "Index" ? TRIGGER : FIST),
          },
          {
            bone: left,
            grip: this.mirror(close(isThumb ? null : CUPPED), new THREE.Quaternion()),
          },
        ];
      })
    );

    this.touched = [
      this.root,
      this.body,
      ...this.spine,
      this.head,
      ...[this.armL, this.armR, this.legL, this.legR].flatMap((limb) => [
        limb.upper,
        limb.lower,
      ]),
      this.wristL,
      this.wristR,
      this.footL,
      this.footR,
      ...this.fingers.map((finger) => finger.bone),
    ];
    this.clean = this.touched.map((touched) => ({
      position: touched.position.clone(),
      quaternion: touched.quaternion.clone(),
    }));

    this.gunMount.name = "HeldWeapon";
    this.magazine = new THREE.Mesh(
      new THREE.BoxGeometry(0.035, 0.13, 0.06),
      new THREE.MeshStandardMaterial({ color: 0x39424f, roughness: 0.5 })
    );
    this.magazine.visible = false;
    model.add(this.gunMount, this.magazine);
  }

  setGrip(grip: CharacterGrip | null): void {
    if (this.grip && grip && this.grip !== grip) {
      this.swap = 1;
    }
    this.grip = grip;
  }

  playShot(): void {
    this.kick = Math.min(1.6, this.kick * 0.4 + (this.grip?.kick ?? 1) * 0.55);
  }

  playHit(): void {
    this.flinch = 1;
    this.flinchAxis.set(-1, Math.random() * 1.6 - 0.8, Math.random() - 0.5).normalize();
  }

  /** World position of the muzzle as last posed. */
  getMuzzle(out: THREE.Vector3): boolean {
    if (!this.grip || this.dead > 0.5) {
      return false;
    }
    const [x, y] = this.grip.muzzle;
    out.set(0, y * HELD_WEAPON_SCALE, x * HELD_WEAPON_SCALE);
    this.gunMount.updateWorldMatrix(true, false);
    this.gunMount.localToWorld(out);
    return true;
  }

  update(stance: CharacterStance, dt: number): void {
    this.touched.forEach((bone, i) => {
      bone.position.copy(this.clean[i].position);
      bone.quaternion.copy(this.clean[i].quaternion);
    });
    this.advance(stance, dt);
    this.mixer.update(dt);
    this.touched.forEach((bone, i) => {
      this.clean[i].position.copy(bone.position);
      this.clean[i].quaternion.copy(bone.quaternion);
    });

    const alive = 1 - this.dead;
    this.gunMount.visible = stance.isAlive;
    if (alive < 0.01) {
      this.magazine.visible = false;
      return;
    }
    this.readModelRotation();
    this.poseLegs(stance, alive);
    this.poseSpine(stance, alive);
    this.poseArms(stance, alive);
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.model);
  }

  /** Moves every blend towards what the character is doing. */
  private advance(stance: CharacterStance, dt: number): void {
    const { forwardSpeed, leftSpeed, isAlive } = stance;
    const speed = Math.hypot(forwardSpeed, leftSpeed);

    if (isAlive !== this.wasAlive) {
      this.wasAlive = isAlive;
      if (isAlive) {
        this.death?.stop();
        if (this.death) {
          this.weights.set(this.death, 0);
        }
        const idle = this.loops.get("Idle_Gun_Pointing");
        if (idle) {
          this.loops.forEach((action) => this.weights.set(action, 0));
          this.weights.set(idle, 1);
        }
        this.dead = 0;
        this.crouch = 0;
        this.air = 0;
      } else {
        this.death?.reset().play();
      }
    }
    this.dead = isAlive ? 0 : ease(this.dead, 1, 16, dt);

    this.airTime = stance.isGrounded ? 0 : this.airTime + dt;
    const isAirborne = this.airTime > AIRBORNE_DELAY || (!stance.isGrounded && stance.verticalSpeed > 2);
    if (!isAirborne && this.air > 0.6) {
      this.landing = 1;
    }
    this.air = ease(this.air, isAirborne ? 1 : 0, isAirborne ? 14 : 20, dt);
    // Knees up on the way up, legs reaching down for the floor on the way down.
    this.legsUp = ease(this.legsUp, smooth(-5, 3, stance.verticalSpeed), 12, dt);
    this.landing = ease(this.landing, 0, 9, dt);
    this.crouch = ease(this.crouch, stance.isCrouching ? 1 : 0, 13, dt);

    this.moving = ease(this.moving, speed > 0.4 ? 1 : 0, 12, dt);
    if (speed > 0.4) {
      this.ahead = ease(this.ahead, forwardSpeed / speed, 12, dt);
      this.aside = ease(this.aside, leftSpeed / speed, 12, dt);
    }
    const isWalking = this.crouch > 0.5 || speed < 3;
    const cycle = isWalking ? WALK_CYCLE_METERS : RUN_CYCLE_METERS;
    this.phase = (this.phase + (speed * dt * (1 - this.air * 0.85)) / cycle) % 1;

    this.kick = ease(this.kick, 0, 13, dt);
    this.flinch = ease(this.flinch, 0, 8, dt);
    this.swap = ease(this.swap, 0, 8, dt);
    if (stance.reloadProgress !== null) {
      this.lastReloadProgress = stance.reloadProgress;
    }
    this.reload = ease(this.reload, stance.reloadProgress === null ? 0 : 1, 14, dt);

    this.weighLoops(dt);
  }

  private weighLoops(dt: number): void {
    const alive = 1 - this.dead;
    const isBackwards = this.ahead < 0;
    // Diagonals run straight with the hips turned; only near sideways do the
    // sidestep clips take over.
    const angle = Math.atan2(this.aside, Math.abs(this.ahead));
    const sideways = smooth(1.08, 1.26, Math.abs(angle));
    this.hipYaw =
      alive * this.moving * (1 - sideways) * (isBackwards ? -angle : angle);
    const moving = alive * this.moving;
    const straight = moving * (1 - sideways);
    const walk = this.crouch;
    const weights: Record<LoopName, number> = {
      Idle_Gun_Pointing: alive * (1 - this.moving),
      Run: isBackwards ? 0 : straight * (1 - walk),
      Run_Back: isBackwards ? straight * (1 - walk) : 0,
      Run_Left: this.aside > 0 ? moving * sideways : 0,
      Run_Right: this.aside > 0 ? 0 : moving * sideways,
      Walk: straight * walk,
    };
    for (const [name, action] of this.loops) {
      this.fade(action, weights[name], dt);
      if (name !== "Idle_Gun_Pointing") {
        const phase =
          name === "Walk" && isBackwards ? 1 - this.phase : this.phase;
        action.time =
          ((phase + STEP_OFFSETS[name]) % 1) * action.getClip().duration;
      }
    }
    if (this.death) {
      this.fade(this.death, this.dead, dt);
    }
  }

  /** All at one rate, so the weights always add up to one. */
  private fade(action: THREE.AnimationAction, to: number, dt: number): void {
    const weight = ease(this.weights.get(action) ?? action.weight, to, 22, dt);
    this.weights.set(action, weight);
    action.setEffectiveWeight(weight);
  }

  private poseLegs(stance: CharacterStance, alive: number): void {
    const peek = stance.peek * alive;
    const { body, footL, footR } = this;
    const air = this.air * alive;
    const crouch = this.crouch * alive;
    const grounded = 1 - air;

    if (Math.abs(this.hipYaw) > 0.001) {
      this.root.quaternion.premultiply(this.q1.setFromAxisAngle(Y, this.hipYaw));
    }

    // In the air a crouch pulls the feet up less, the hips are already low.
    body.position.y -=
      CROUCH_DROP * crouch * (1 - air * 0.35) + this.landing * alive * 0.14 * (1 - crouch * 0.6);
    body.position.z -= crouch * 0.05;
    // To the side of the view, also while the hips are turned.
    body.position.x -= PEEK_HIPS * peek * Math.cos(this.hipYaw);
    body.position.z -= PEEK_HIPS * peek * Math.sin(this.hipYaw);

    // Sneaking keeps the feet low.
    for (const foot of [footL, footR]) {
      foot.position.y -= Math.max(0, foot.position.y - FOOT_HEIGHT) * crouch * 0.55;
    }

    // Kneeling: the rear foot goes further back, on its toes.
    const kneel = crouch * grounded * (1 - this.moving);
    footL.position.x += kneel * 0.02;
    footL.position.z -= kneel * 0.14;
    footL.position.y += kneel * 0.07;
    footR.position.z += kneel * 0.04;
    this.turnFoot(footL, kneel * 0.65);

    if (air > 0.001) {
      const { legsUp } = this;
      const running = Math.min(1, Math.max(0, stance.forwardSpeed / 5));
      this.liftFoot(footL, 0.11, 0.1 + legsUp * 0.24, -0.1 - legsUp * 0.12 - running * 0.14, air);
      this.liftFoot(footR, -0.11, 0.05 + legsUp * 0.33, 0.1 + running * 0.14, air);
      this.turnFoot(footL, air * (0.45 + legsUp * 0.45));
      this.turnFoot(footR, air * (0.3 - legsUp * 0.1));
    }

    if (crouch > 0.001 || air > 0.001 || this.landing > 0.001 || peek !== 0) {
      this.reachLeg(this.legL, footL);
      this.reachLeg(this.legR, footR);
    }
  }

  private liftFoot(
    foot: THREE.Object3D,
    x: number,
    y: number,
    z: number,
    amount: number
  ): void {
    foot.position.lerp(this.v1.set(x, y + FOOT_HEIGHT, z - 0.05), amount * 0.85);
  }

  /** Raises the heel. */
  private turnFoot(foot: THREE.Object3D, angle: number): void {
    foot.quaternion.premultiply(this.q1.setFromAxisAngle(X, angle));
  }

  private reachLeg(leg: Limb, foot: THREE.Object3D): void {
    foot.getWorldPosition(this.target);
    // Knees keep the side the clip gave them, and never fold backwards.
    leg.upper.getWorldPosition(this.v1);
    leg.lower.getWorldPosition(this.v2);
    this.v3.subVectors(this.target, this.v1).normalize();
    this.pole.subVectors(this.v2, this.v1);
    this.pole.addScaledVector(this.v3, -this.pole.dot(this.v3));
    this.v4.copy(Z).applyQuaternion(this.root.getWorldQuaternion(this.q1));
    this.pole.addScaledVector(this.v4, 0.2);
    this.reach(leg, this.target, this.pole, 1);
  }

  private poseSpine(stance: CharacterStance, alive: number): void {
    const [abdomen, torso, chest] = this.spine;
    const crouch = this.crouch * alive;
    const pitch = stance.pitch * alive;

    // Take the clip's own twist out of the chest, or the gun would sway.
    this.readRotation(chest, this.q1);
    this.v1.copy(Z).applyQuaternion(this.q1);
    const yaw = Math.atan2(this.v1.x, this.v1.z);
    const twist = (STANCE_YAW + (yaw - STANCE_YAW) * 0.12 - yaw) * alive;

    const lean = crouch * CROUCH_LEAN + this.air * alive * 0.1 + this.landing * alive * 0.12;
    const bend = lean - pitch * 0.55 - this.kick * alive * 0.11;
    const flinch = this.flinch * alive * 0.5;
    const sideways =
      stance.peek * alive * (PEEK_BEND + (PEEK_BEND_CROUCHED - PEEK_BEND) * crouch);
    for (const [bone, share] of [
      [abdomen, 0.3],
      [torso, 0.4],
      [chest, 0.3],
    ] as const) {
      this.readRotation(bone, this.q4);
      this.q4
        .premultiply(this.q1.setFromAxisAngle(X, bend * share))
        .premultiply(this.q1.setFromAxisAngle(Y, twist * share))
        .premultiply(this.q1.setFromAxisAngle(Z, sideways * share))
        .premultiply(this.q1.setFromAxisAngle(this.flinchAxis, flinch * share));
      this.setRotation(bone, this.q4, 1);
    }

    // The head looks where the player looks.
    this.q4
      .setFromAxisAngle(X, -pitch * 0.9 + this.landing * 0.15)
      .multiply(this.restHead)
      .premultiply(this.q1.setFromAxisAngle(Z, sideways * 0.5))
      .premultiply(this.q1.setFromAxisAngle(this.flinchAxis, flinch * 1.3));
    this.setRotation(this.head, this.q4, alive);
  }

  private poseArms(stance: CharacterStance, alive: number): void {
    const { grip } = this;
    this.magazine.visible = false;
    if (!grip) {
      return;
    }
    const reloading = this.reload;
    const t = this.lastReloadProgress;
    const tilt = reloading * smooth(0, 0.14, t) * (1 - smooth(0.84, 1, t));
    const tug = Math.sin(Math.PI * smooth(0.6, 0.76, t)) * reloading;

    // Gun: from the shoulders along the line of aim.
    this.gunRotation
      .setFromAxisAngle(X, -stance.pitch + this.swap * 0.8 - tilt * 0.3 - this.kick * 0.2)
      .multiply(this.q1.setFromAxisAngle(Y, tilt * 0.3))
      .multiply(this.q1.setFromAxisAngle(Z, tilt * 0.55 + stance.peek * alive * 0.3));
    this.armL.upper.getWorldPosition(this.v1);
    this.armR.upper.getWorldPosition(this.v2);
    this.v1.lerp(this.v2, 0.62);
    this.model.worldToLocal(this.v1);
    this.v2.set(0, -0.09 - tilt * 0.03 + tug * 0.03, grip.reach - this.kick * 0.075 - tilt * 0.03);
    this.v2.applyQuaternion(this.q1.setFromAxisAngle(X, -stance.pitch));
    // Leaning takes the gun along; other sway of the chest only half.
    this.spine[2].getWorldPosition(this.v3);
    this.model.worldToLocal(this.v3);
    const aside = this.v3.x * Math.min(1, Math.abs(stance.peek) * 4) * alive;
    this.v1.x = (this.v1.x - aside) * 0.5 - 0.035 + aside;
    this.v1.add(this.v2);
    this.v1.y -= this.swap * 0.16;
    this.gunPosition.copy(this.v1);
    this.gunPoint(grip.grip, this.v2).sub(this.gunPosition);
    this.gunPosition.sub(this.v2);
    this.gunMount.position.copy(this.gunPosition);
    this.gunMount.quaternion.copy(this.gunRotation);

    this.reachArm(
      this.armR,
      this.wristR,
      this.gunPoint(grip.grip, this.v5),
      HAND_RIGHT,
      HANDLE_DEPTH,
      -1,
      alive
    );

    // Left hand: gun, magazine, belt, magazine, gun.
    const hold = this.v5;
    this.gunPoint(grip.fore, hold);
    if (reloading > 0.001) {
      const toMagazine = smooth(0.04, 0.2, t) * (1 - smooth(0.76, 0.94, t));
      const toBelt = smooth(0.24, 0.4, t) * (1 - smooth(0.46, 0.64, t));
      hold.lerp(this.gunPoint(grip.magazine, this.v3), toMagazine * reloading);
      this.hips.getWorldPosition(this.v3);
      this.model.worldToLocal(this.v3);
      this.v3.x += 0.2;
      this.v3.y += 0.08;
      this.v3.z += 0.12;
      hold.lerp(this.v3, toBelt * reloading);
      this.magazine.visible = t > 0.22 && t < 0.68 && Math.abs(t - 0.43) > 0.04;
    }
    const isSide = grip.support === "side";
    this.reachArm(
      this.armL,
      this.wristL,
      hold,
      isSide ? HAND_SIDE : HAND_UNDER,
      isSide ? HANDLE_DEPTH + 0.012 : SURFACE_DEPTH,
      1,
      alive
    );
    if (this.magazine.visible) {
      this.magazine.position.copy(hold);
      this.magazine.position.addScaledVector(
        this.v3.set(0, 1, 0.2).applyQuaternion(this.gunRotation),
        0.06
      );
      this.magazine.quaternion.copy(this.gunRotation);
    }
    for (const finger of this.fingers) {
      finger.bone.quaternion.slerp(finger.grip, alive);
    }
  }

  /** A point on the gun, in model space. */
  private gunPoint(
    [x, y]: readonly [number, number],
    out: THREE.Vector3
  ): THREE.Vector3 {
    return out
      .set(0, y * HELD_WEAPON_SCALE, x * HELD_WEAPON_SCALE)
      .applyQuaternion(this.gunRotation)
      .add(this.gunPosition);
  }

  /** Puts a palm on a point in model space; side is -1 for the right arm. */
  private reachArm(
    arm: Limb,
    wrist: THREE.Object3D,
    point: THREE.Vector3,
    hand: THREE.Quaternion,
    depth: number,
    side: number,
    weight: number
  ): void {
    this.q4.copy(this.gunRotation).multiply(hand);
    this.target.set(0, -PALM, depth).applyQuaternion(this.q4).add(point);
    this.model.localToWorld(this.target);
    // Elbows hang down and slightly out.
    this.pole.set(side * 0.55, -1, -0.15).applyQuaternion(this.modelRotation);
    this.reach(arm, this.target, this.pole, weight);
    this.setRotation(wrist, this.q4, weight);
  }

  /** Two-bone reach; everything in world space. */
  private reach(
    limb: Limb,
    target: THREE.Vector3,
    pole: THREE.Vector3,
    weight: number
  ): void {
    const { upper, lower, upperLength: a, lowerLength: b } = limb;
    const start = upper.getWorldPosition(this.v1);
    const along = this.v2.subVectors(target, start);
    const distance = THREE.MathUtils.clamp(
      along.length(),
      Math.abs(a - b) + 0.01,
      a + b - 0.002
    );
    along.normalize();
    pole.addScaledVector(along, -pole.dot(along)).normalize();
    const foot = (a * a - b * b + distance * distance) / (2 * distance);
    const joint = this.v3
      .copy(start)
      .addScaledVector(along, foot)
      .addScaledVector(pole, Math.sqrt(Math.max(0, a * a - foot * foot)));
    const end = this.v4.copy(start).addScaledVector(along, distance);
    end.sub(joint);
    this.pointBone(upper, joint.sub(start), weight);
    this.pointBone(lower, end, weight);
  }

  /** Bones run along their own Y axis. */
  private pointBone(
    bone: THREE.Object3D,
    direction: THREE.Vector3,
    weight: number
  ): void {
    bone.getWorldQuaternion(this.q1);
    this.v6.copy(Y).applyQuaternion(this.q1);
    this.q2.setFromUnitVectors(this.v6, direction.normalize());
    this.q1.premultiply(this.q2);
    bone.parent!.getWorldQuaternion(this.q3).invert();
    bone.quaternion.slerp(this.q3.multiply(this.q1), weight);
  }

  /** Rotation of a bone within the model. */
  private readRotation(bone: THREE.Object3D, out: THREE.Quaternion): void {
    bone.getWorldQuaternion(out);
    out.premultiply(this.q3.copy(this.modelRotation).invert());
  }

  private setRotation(
    bone: THREE.Object3D,
    rotation: THREE.Quaternion,
    weight: number
  ): void {
    this.q1.copy(this.modelRotation).multiply(rotation);
    bone.parent!.getWorldQuaternion(this.q2).invert();
    bone.quaternion.slerp(this.q2.multiply(this.q1), weight);
  }

  private readModelRotation(): void {
    this.model.getWorldQuaternion(this.modelRotation);
  }

  private mirror(from: THREE.Quaternion, out: THREE.Quaternion): THREE.Quaternion {
    return out.set(from.x, -from.y, -from.z, from.w);
  }

  private measure(
    upper: THREE.Object3D,
    lower: THREE.Object3D,
    end: THREE.Object3D
  ): Limb {
    const a = upper.getWorldPosition(new THREE.Vector3());
    const b = lower.getWorldPosition(new THREE.Vector3());
    const c = end.getWorldPosition(new THREE.Vector3());
    return { upper, lower, upperLength: a.distanceTo(b), lowerLength: b.distanceTo(c) };
  }
}
