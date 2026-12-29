import type { WeaponId } from "@combat-zone/game-config";
import * as THREE from "three";
import type { RemotePlayer } from "../players/RemotePlayer";
import { TOUCH_QUERY } from "../touch";

export interface StageMember {
  readonly key: string;
  readonly characterId: number;
  readonly weaponId: WeaponId;
  readonly isReady: boolean;
  /** Steps out of the line, as the winner does. */
  readonly isInFront?: boolean;
}

/** One hero on the title screen, or everyone in the room side by side. */
export interface StageView {
  readonly layout: "title" | "lobby";
  readonly slots: number;
  readonly members: readonly StageMember[];
}

export interface StageLabel {
  readonly key: string;
  readonly x: number;
  readonly y: number;
}

export type CharacterFactory = (
  key: string,
  characterId: number
) => RemotePlayer | null;

interface Shot {
  readonly position: THREE.Vector3;
  readonly target: THREE.Vector3;
  /** How far characters turn away from the camera, in radians. */
  readonly turn: number;
}

/** In front of the reactor, which lights the line-up from behind. */
const STAGE_Z = 5.4;
const SLOT_SPACING = 1.25;
const STAGE_FOV = 36;
const LABEL_HEIGHT = 2.12;

const SHOTS: Readonly<Record<StageView["layout"], Shot>> = {
  title: {
    position: new THREE.Vector3(-0.4, 1.3, STAGE_Z + 4.5),
    target: new THREE.Vector3(0, 0.98, STAGE_Z),
    turn: -0.62,
  },
  lobby: {
    position: new THREE.Vector3(0, 1.45, STAGE_Z + 6.5),
    target: new THREE.Vector3(0, 1.1, STAGE_Z),
    turn: -0.4,
  },
};

const RING_EMPTY = new THREE.Color(0x5f7391);
const RING_WAITING = new THREE.Color(0xff8a3d);
const RING_READY = new THREE.Color(0x58e6f2);

/** Width in CSS pixels the menu column takes from the left of the picture. */
function menuColumnWidth(viewWidth: number): number {
  return viewWidth >= 900 ? Math.min(480, viewWidth * 0.4) : 0;
}

/** The live scene behind the title screen and the lobby. */
export class MenuStage {
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly canvas: HTMLCanvasElement;
  private readonly createCharacter: CharacterFactory;
  private readonly ringGeometry = new THREE.RingGeometry(0.5, 0.56, 64);
  private readonly rings = new THREE.Group();
  private readonly characters = new Map<string, RemotePlayer>();
  private readonly shotPosition = new THREE.Vector3();
  private readonly shotTarget = new THREE.Vector3();
  private readonly projected = new THREE.Vector3();
  private readonly reducedMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)"
  );
  private readonly touchScreen = window.matchMedia(TOUCH_QUERY);
  private view: StageView | null = null;
  private needsLayout = false;
  private hasShot = false;
  private elapsed = 0;

  constructor(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    canvas: HTMLCanvasElement,
    createCharacter: CharacterFactory
  ) {
    this.scene = scene;
    this.camera = camera;
    this.canvas = canvas;
    this.createCharacter = createCharacter;
    this.rings.name = "MenuStageRings";
    this.scene.add(this.rings);
  }

  isActive(): boolean {
    return this.view !== null;
  }

  setView(view: StageView | null): void {
    this.view = view;
    this.needsLayout = true;
    if (!view) {
      this.clear();
      this.hasShot = false;
      this.camera.clearViewOffset();
    }
  }

  update(deltaSeconds: number): void {
    const { view } = this;
    if (!view) {
      return;
    }
    if (this.needsLayout) {
      this.needsLayout = !this.layOut(view);
    }
    this.elapsed += deltaSeconds;
    for (const character of this.characters.values()) {
      character.update(deltaSeconds);
    }
    this.colorRings(view, deltaSeconds);
    this.moveCamera(view, deltaSeconds);
  }

  /** Where each name plate belongs, in CSS pixels inside the canvas. */
  getLabels(): StageLabel[] {
    const { view } = this;
    if (!view || !this.hasShot) {
      return [];
    }
    return view.members.map((member, slot) => {
      this.projected
        .set(slotX(slot, view.slots), LABEL_HEIGHT, slotZ(member))
        .project(this.camera);
      return {
        key: member.key,
        x: (this.projected.x * 0.5 + 0.5) * this.canvas.clientWidth,
        y: (0.5 - this.projected.y * 0.5) * this.canvas.clientHeight,
      };
    });
  }

  dispose(): void {
    this.view = null;
    this.clear();
    this.scene.remove(this.rings);
    this.ringGeometry.dispose();
  }

  /** False while a character model is still loading, so it is tried again. */
  private layOut(view: StageView): boolean {
    const wanted = new Set(view.members.map(characterKey));
    for (const [key, character] of this.characters) {
      if (!wanted.has(key)) {
        character.dispose();
        this.characters.delete(key);
      }
    }

    let isComplete = true;
    view.members.forEach((member, slot) => {
      const key = characterKey(member);
      let character = this.characters.get(key);
      if (!character) {
        const created = this.createCharacter(key, member.characterId);
        if (!created) {
          isComplete = false;
          return;
        }
        character = created;
        this.characters.set(key, character);
      }
      const x = slotX(slot, view.slots);
      // Turned aside, so the gun shows its profile instead of its muzzle.
      const yaw = Math.PI + SHOTS[view.layout].turn + x * 0.09;
      character.standAt(x, 0, slotZ(member), yaw, member.weaponId);
    });

    for (const ring of this.rings.children.slice(view.slots)) {
      this.removeRing(ring);
    }
    for (let slot = 0; slot < view.slots; slot++) {
      let ring = this.rings.children[slot];
      if (!ring) {
        ring = new THREE.Mesh(
          this.ringGeometry,
          new THREE.MeshBasicMaterial({ color: RING_EMPTY, fog: false })
        );
        ring.rotation.x = -Math.PI / 2;
        this.rings.add(ring);
      }
      ring.position.set(
        slotX(slot, view.slots),
        0.035,
        slotZ(view.members[slot])
      );
    }
    return isComplete;
  }

  private colorRings(view: StageView, deltaSeconds: number): void {
    this.rings.children.forEach((ring, slot) => {
      const member = view.members[slot];
      const color = !member
        ? RING_EMPTY
        : member.isReady
          ? RING_READY
          : RING_WAITING;
      const material = (ring as THREE.Mesh).material as THREE.MeshBasicMaterial;
      material.color.lerp(color, Math.min(1, deltaSeconds * 8));
    });
  }

  private moveCamera(view: StageView, deltaSeconds: number): void {
    const shot = SHOTS[view.layout];
    const width = Math.max(1, this.canvas.clientWidth);
    const height = Math.max(1, this.canvas.clientHeight);
    const isSidewaysPhone = this.touchScreen.matches && width > height;
    const column =
      isSidewaysPhone && width < 900 ? width * 0.42 : menuColumnWidth(width);

    // Step back on narrow windows until the whole line-up fits.
    const neededWidth = view.slots * SLOT_SPACING + 0.4;
    const halfFov = THREE.MathUtils.degToRad(STAGE_FOV / 2);
    const visiblePerMeter = (2 * Math.tan(halfFov) * (width - column)) / height;
    const distance = shot.position.z - shot.target.z;
    const pullBack = Math.max(1, neededWidth / visiblePerMeter / distance);

    const blend = this.hasShot ? 1 - Math.exp(-deltaSeconds * 4) : 1;
    const goal = this.projected
      .copy(shot.position)
      .sub(shot.target)
      .multiplyScalar(pullBack)
      .add(shot.target);
    this.shotPosition.lerp(goal, blend);
    this.shotTarget.lerp(shot.target, blend);
    this.hasShot = true;

    this.camera.position.copy(this.shotPosition);
    if (!this.reducedMotion.matches) {
      this.camera.position.x += Math.sin(this.elapsed * 0.32) * 0.16;
      this.camera.position.y += Math.sin(this.elapsed * 0.47) * 0.05;
    }
    this.camera.lookAt(this.shotTarget);
    this.camera.fov = STAGE_FOV;
    // Centers the line-up in the space the menu column leaves free.
    this.camera.setViewOffset(width, height, -column / 2, 0, width, height);
    this.camera.updateMatrixWorld();
  }

  private clear(): void {
    for (const character of this.characters.values()) {
      character.dispose();
    }
    this.characters.clear();
    for (const ring of [...this.rings.children]) {
      this.removeRing(ring);
    }
  }

  private removeRing(ring: THREE.Object3D): void {
    ((ring as THREE.Mesh).material as THREE.Material).dispose();
    this.rings.remove(ring);
  }
}

function characterKey(member: StageMember): string {
  return `${member.key}:${member.characterId}`;
}

function slotZ(member: StageMember | undefined): number {
  return member?.isInFront ? STAGE_Z + 0.9 : STAGE_Z;
}

function slotX(slot: number, slots: number): number {
  return (slot - (slots - 1) / 2) * SLOT_SPACING;
}
