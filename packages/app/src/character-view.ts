// The open character in the view, brought in line with the project on every draw (docs/DESIGN.md §2: the view only
// shows): its package's body, each worn piece bound to the body's bones (loaded once, then shown or hidden), the skin
// under worn garments hidden by their masks, the face shapes set. Loads are asynchronous; one that arrives after the
// project moved on is dropped, and a file that failed is not asked for again until the project names another.
import { readGlb, skeletonFromGltf, type CharacterPackage, type Project } from "@anim/core";
import type { Object3D, SkinnedMesh } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { loadMask, loadPackage, loadPackageFile } from "./api.ts";
import { bindSkeleton, type BoundSkeleton } from "./bind-bones.ts";
import { bindPiece, hideUnder, setShapes, skinMesh, type MaskPixels } from "./dress.ts";
import {
  jointColliders,
  resetSpring,
  springRig,
  stepSpring,
  type JointCollider,
  type SpringRig,
} from "./spring-rig.ts";
import type { Viewport } from "./viewport.ts";

type LoadedPiece = {
  readonly meshes: readonly SkinnedMesh[];
  readonly mask: MaskPixels | null;
  readonly spring: SpringRig | null;
  /** Worn on the last draw: a spring put back on starts from rest. */
  worn: boolean;
};

type Shown = {
  readonly name: string;
  readonly pkg: CharacterPackage;
  readonly scene: Object3D;
  readonly bound: BoundSkeleton;
  /** The body's colliders on its bones, measured when it loaded at rest. */
  readonly colliders: readonly JointCollider[];
  readonly pieces: Map<string, LoadedPiece>;
  /** The worn pieces whose masks the skin is cut by now, so it is cut again only when they change. */
  maskedBy: string;
};

const loader = new GLTFLoader();

async function loadScene(pkgName: string, file: string): Promise<{ scene: Object3D; bound: BoundSkeleton }> {
  const bytes = await loadPackageFile(pkgName, file);
  const skeleton = skeletonFromGltf(readGlb(new Uint8Array(bytes)).json);
  const gltf = await loader.parseAsync(bytes, "");
  return { scene: gltf.scene, bound: bindSkeleton(skeleton, gltf.scene, gltf.parser.associations) };
}

export class CharacterView {
  readonly #viewport: Viewport;
  readonly #redraw: () => void;
  readonly #fail: (error: unknown) => void;
  #shown: Shown | null = null;
  /** The package the project names now: a load of another, arriving late, is dropped. */
  #want: string | null = null;
  #loading = new Set<string>();
  #failed = new Set<string>();

  constructor(viewport: Viewport, redraw: () => void, fail: (error: unknown) => void) {
    this.#viewport = viewport;
    this.#redraw = redraw;
    this.#fail = fail;
    viewport.onFrame((seconds) => {
      for (const piece of this.#shown?.pieces.values() ?? [])
        if (piece.worn && piece.spring) stepSpring(piece.spring, seconds);
    });
  }

  /** The open package's manifest, once loaded. */
  get pkg(): CharacterPackage | null {
    return this.#shown?.pkg ?? null;
  }

  /** Brings the view in line with `project`; returns the bound skeleton to pose, or null while there is none. */
  sync(project: Project): BoundSkeleton | null {
    const character = project.character;
    this.#want = character?.package ?? null;
    if (!character) {
      if (this.#shown) this.#viewport.clear();
      this.#shown = null;
      return null;
    }
    const shown = this.#shown;
    if (shown?.name !== character.package) {
      this.#load(`package:${character.package}`, async () => {
        const pkg = await loadPackage(character.package);
        const { scene, bound } = await loadScene(character.package, pkg.body.file);
        return () => {
          if (this.#want !== character.package) return;
          this.#viewport.show(scene, bound.bones);
          const colliders = jointColliders(pkg.colliders, bound.bones);
          this.#shown = { name: character.package, pkg, scene, bound, colliders, pieces: new Map(), maskedBy: "" };
        };
      });
      return null;
    }
    const worn = new Set(Object.values(character.worn));
    for (const piece of shown.pkg.pieces) {
      const loaded = shown.pieces.get(piece.name);
      if (loaded) {
        const now = worn.has(piece.name);
        if (now && !loaded.worn && loaded.spring) resetSpring(loaded.spring);
        loaded.worn = now;
        for (const mesh of loaded.meshes) mesh.visible = now;
      } else if (worn.has(piece.name))
        this.#load(`piece:${shown.name}/${piece.name}`, async () => {
          const { scene, bound } = await loadScene(shown.name, piece.file);
          const mask = piece.hideMask ? await loadMask(shown.name, piece.hideMask) : null;
          return () => {
            if (this.#shown !== shown) return;
            const meshes = bindPiece(piece, scene, bound.bones, shown.scene, shown.bound.bones);
            const spring = springRig(piece, bound.bones, shown.colliders);
            shown.pieces.set(piece.name, { meshes, mask, spring, worn: false });
          };
        });
    }
    const masking = [...worn].filter((p) => shown.pieces.get(p)?.mask).toSorted();
    if (masking.join(",") !== shown.maskedBy) {
      const masks = masking.flatMap((p) => shown.pieces.get(p)?.mask ?? []);
      hideUnder(skinMesh(shown.scene).geometry, masks);
      shown.maskedBy = masking.join(",");
    }
    setShapes(shown.scene, character.catalogue.shapes, character.shapes);
    return shown.bound;
  }

  /** Runs `load` once per `key` at a time; its result is applied and the view redrawn, unless it failed. */
  #load(key: string, load: () => Promise<() => void>): void {
    if (this.#loading.has(key) || this.#failed.has(key)) return;
    this.#loading.add(key);
    load().then(
      (apply) => {
        this.#loading.delete(key);
        try {
          apply();
        } catch (error) {
          this.#failed.add(key);
          this.#fail(error);
        }
        this.#redraw();
      },
      (error: unknown) => {
        this.#loading.delete(key);
        this.#failed.add(key);
        this.#fail(error);
      },
    );
  }
}
