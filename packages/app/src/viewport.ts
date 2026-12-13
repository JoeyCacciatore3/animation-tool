// The 3D view: the model, a dot on every joint to pick it by (pinned ones in their own colour), and a gizmo on the
// picked joint — rotate, or move: a handle at the joint dragged to a point the limb reaches for. The view only shows
// and previews — while a drag lasts it reports each change for the page to preview, and its end hands the result to
// a command (docs/DESIGN.md §2, §6 step 2e); what the bones show after that comes from the project, never the drag.
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import {
  Box3,
  Color,
  GridHelper,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PMREMGenerator,
  PerspectiveCamera,
  Quaternion,
  Raycaster,
  Scene,
  SkeletonHelper,
  SphereGeometry,
  Vector2,
  Vector3,
  WebGPURenderer,
  type Bone,
} from "three/webgpu";

/** A dot's radius as a share of the model's height. STARTING VALUE — big enough to click, small enough not to hide
 * the joints next to it, judged by eye. */
const DOT_SHARE = 0.012;
/** A press that moves less than this many pixels before release is a click (pick a joint), not an orbit. */
const CLICK_PX = 4;
const DOT_COLOR = new Color(0x9aa3ad);
const PICKED_COLOR = new Color(0xe0a03a);
const PINNED_COLOR = new Color(0x4fa3e0);
/** Blur of the studio light baked from three.js's RoomEnvironment — the value three.js's own glTF examples bake it
 * with. Even, neutral light from every side, so a body's form, twist and skin bending read from any angle. */
const ENVIRONMENT_SIGMA = 0.04;

export type GizmoMode = "rotate" | "move";

type Rotation = [number, number, number, number];
type Point = [number, number, number];

export type ViewportEvents = {
  /** A joint was clicked (null: empty space). */
  onPick: (joint: string | null) => void;
  /** A rotate drag turned the joint to a new local rotation; `done` when the drag ended there. */
  onRotate: (joint: string, rotation: Rotation, done: boolean) => void;
  /** A move drag put the handle at a point in the model's space; `done` when the drag ended there. */
  onReach: (joint: string, point: Point, done: boolean) => void;
};

export class Viewport {
  readonly #scene = new Scene();
  readonly #camera = new PerspectiveCamera(40, 1, 0.01, 1000);
  readonly #renderer = new WebGPURenderer({ antialias: true });
  readonly #orbit: OrbitControls;
  readonly #gizmo: TransformControls;
  readonly #raycaster = new Raycaster();
  readonly #dotMaterial = new MeshBasicMaterial({ color: DOT_COLOR, depthTest: false });
  readonly #pickedMaterial = new MeshBasicMaterial({ color: PICKED_COLOR, depthTest: false });
  readonly #pinnedMaterial = new MeshBasicMaterial({ color: PINNED_COLOR, depthTest: false });
  /** What the move gizmo drags: a point at the picked joint, so the bone itself only moves as the pose says. */
  readonly #handle = new Object3D();
  #mode: GizmoMode = "rotate";
  #pinned: ReadonlySet<string> = new Set();
  #dragging = false;
  #model: Object3D | null = null;
  #helper: SkeletonHelper | null = null;
  #dots: Mesh[] = [];
  #bones: ReadonlyMap<string, Bone> = new Map();
  #picked: string | null = null;
  #onFrame: ((seconds: number) => void)[] = [];
  #lastFrame: number | null = null;

  constructor(host: HTMLElement, events: ViewportEvents) {
    this.#scene.background = new Color(0x1d2024);
    // A 10 m floor in 1 m squares: room for a walk cycle's travel and a creature's body. Metres, Y up (glTF).
    this.#scene.add(new GridHelper(10, 10, 0x8a9099, 0x3a3f46));
    this.#camera.position.set(2.5, 1.6, 3.5);
    this.#renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    host.append(this.#renderer.domElement);

    this.#orbit = new OrbitControls(this.#camera, this.#renderer.domElement);
    this.#orbit.target.set(0, 1, 0);

    this.#scene.add(this.#handle);
    this.#gizmo = new TransformControls(this.#camera, this.#renderer.domElement);
    this.#gizmo.setMode("rotate");
    this.#gizmo.setSpace("local");
    this.#scene.add(this.#gizmo.getHelper());
    const rotationAtStart = new Quaternion();
    const handleAtStart = new Vector3();
    // The joint's own name, held since the pick: a bone's name is three.js's renamed copy (`forearm.L` → `forearmL`).
    const report = (done: boolean): void => {
      const joint = this.#picked;
      const object = this.#gizmo.object;
      if (joint === null || !object) return;
      if (this.#mode === "rotate") {
        const q = object.quaternion;
        // A press on the gizmo that turned nothing is not an edit.
        if (done && q.equals(rotationAtStart)) return;
        events.onRotate(joint, [q.x, q.y, q.z, q.w], done);
      } else {
        if (done && object.position.equals(handleAtStart)) return;
        const p = this.#model ? this.#model.worldToLocal(object.position.clone()) : object.position.clone();
        events.onReach(joint, [p.x, p.y, p.z], done);
      }
    };
    this.#gizmo.addEventListener("dragging-changed", (event) => {
      this.#orbit.enabled = !event.value;
      this.#dragging = event.value === true;
      const object = this.#gizmo.object;
      if (!object) return;
      if (event.value) {
        rotationAtStart.copy(object.quaternion);
        handleAtStart.copy(object.position);
        return;
      }
      report(true);
    });
    this.#gizmo.addEventListener("objectChange", () => {
      if (this.#dragging) report(false);
    });

    let down: Vector2 | null = null;
    const canvas = this.#renderer.domElement;
    canvas.addEventListener("pointerdown", (event) => {
      // A press on a gizmo handle belongs to the gizmo, moved or not: the gizmo has already ended its drag by the time
      // this sees the release, so the release alone can't tell.
      down = this.#gizmo.axis === null ? new Vector2(event.clientX, event.clientY) : null;
    });
    canvas.addEventListener("pointerup", (event) => {
      if (!down) return;
      const moved = down.distanceTo(new Vector2(event.clientX, event.clientY));
      down = null;
      if (moved < CLICK_PX && event.button === 0) events.onPick(this.#pickAt(event));
    });

    const resize = (): void => {
      const { clientWidth: w, clientHeight: h } = host;
      this.#camera.aspect = w / Math.max(h, 1);
      this.#camera.updateProjectionMatrix();
      this.#renderer.setSize(w, h);
    };
    new ResizeObserver(resize).observe(host);
    resize();
  }

  /** Lights the scene and starts drawing; rejects when the browser can give the renderer neither WebGPU nor WebGL2. */
  async start(): Promise<void> {
    await this.#renderer.init();
    const pmrem = new PMREMGenerator(this.#renderer);
    const room = new RoomEnvironment();
    this.#scene.environment = pmrem.fromScene(room, ENVIRONMENT_SIGMA).texture;
    room.dispose();
    pmrem.dispose();
    await this.#renderer.setAnimationLoop((now: number) => {
      const seconds = this.#lastFrame === null ? 0 : (now - this.#lastFrame) / 1000;
      this.#lastFrame = now;
      for (const callback of this.#onFrame) callback(seconds);
      this.#orbit.update();
      this.#placeDots();
      // Until the page has laid the view out it has no size, and drawing into a 0×0 canvas is a WebGL error.
      const canvas = this.#renderer.domElement;
      if (canvas.width > 0 && canvas.height > 0) this.#renderer.render(this.#scene, this.#camera);
    });
  }

  /** Shows `model` in place of the last one, framed, with a dot on each of `bones`. */
  show(model: Object3D, bones: ReadonlyMap<string, Bone>): void {
    this.clear();
    this.#model = model;
    this.#bones = bones;
    this.#scene.add(model);
    this.#helper = new SkeletonHelper(model);
    this.#scene.add(this.#helper);

    const box = new Box3().setFromObject(model);
    const size = box.getSize(new Vector3());
    const height = Math.max(size.y, size.x, size.z, 0.01);
    const geometry = new SphereGeometry(height * DOT_SHARE, 12, 8);
    for (const name of bones.keys()) {
      const dot = new Mesh(geometry, this.#dotMaterial);
      dot.name = name;
      // Drawn over the body so a joint inside it can still be seen and clicked.
      dot.renderOrder = 10;
      this.#dots.push(dot);
      this.#scene.add(dot);
    }
    const center = box.getCenter(new Vector3());
    this.#orbit.target.copy(center);
    this.#camera.position.copy(center).add(new Vector3(height * 0.9, height * 0.3, height * 1.6));
    this.#orbit.update();
  }

  clear(): void {
    this.#gizmo.detach();
    if (this.#model) this.#scene.remove(this.#model);
    if (this.#helper) {
      this.#scene.remove(this.#helper);
      this.#helper.dispose();
    }
    for (const dot of this.#dots) this.#scene.remove(dot);
    this.#dots[0]?.geometry.dispose();
    this.#dots = [];
    this.#bones = new Map();
    this.#model = null;
    this.#helper = null;
    this.#picked = null;
  }

  /** Marks `joint` as picked and puts the gizmo on it (null: none). */
  pick(joint: string | null): void {
    this.#picked = joint;
    this.#colourDots();
    this.#attach();
  }

  /** Rotate turns the picked bone; move drags a handle at it, for the limb to reach. */
  setMode(mode: GizmoMode): void {
    if (this.#dragging) return;
    this.#mode = mode;
    this.#gizmo.setMode(mode === "rotate" ? "rotate" : "translate");
    this.#gizmo.setSpace(mode === "rotate" ? "local" : "world");
    this.#attach();
  }

  get mode(): GizmoMode {
    return this.#mode;
  }

  /** Shows these joints' dots in the pinned colour. */
  setPinned(joints: ReadonlySet<string>): void {
    this.#pinned = joints;
    this.#colourDots();
  }

  #colourDots(): void {
    for (const d of this.#dots)
      d.material =
        d.name === this.#picked
          ? this.#pickedMaterial
          : this.#pinned.has(d.name)
            ? this.#pinnedMaterial
            : this.#dotMaterial;
  }

  #attach(): void {
    const bone = this.#picked === null ? undefined : this.#bones.get(this.#picked);
    if (!bone) this.#gizmo.detach();
    else if (this.#mode === "rotate") this.#gizmo.attach(bone);
    else {
      bone.getWorldPosition(this.#handle.position);
      this.#gizmo.attach(this.#handle);
    }
  }

  /** Adds a callback run before each drawn frame with the seconds since the last one (what moves by itself: playback,
   * then springs reacting to it), in the order added. */
  onFrame(callback: (seconds: number) => void): void {
    this.#onFrame.push(callback);
  }

  get picked(): string | null {
    return this.#picked;
  }

  #placeDots(): void {
    for (const dot of this.#dots) this.#bones.get(dot.name)?.getWorldPosition(dot.position);
    // The handle sits on its joint wherever the pose puts it, except while it is being dragged.
    const bone = this.#picked === null ? undefined : this.#bones.get(this.#picked);
    if (bone && this.#mode === "move" && !this.#dragging) bone.getWorldPosition(this.#handle.position);
  }

  #pickAt(event: PointerEvent): string | null {
    const rect = this.#renderer.domElement.getBoundingClientRect();
    const ndc = new Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.#raycaster.setFromCamera(ndc, this.#camera);
    return this.#raycaster.intersectObjects(this.#dots, false)[0]?.object.name ?? null;
  }
}
