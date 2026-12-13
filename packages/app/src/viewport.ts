// The 3D view: the model, a dot on every joint to pick it by, and a rotate gizmo on the picked joint. The view only
// shows and previews — a drag moves the bone on screen while it lasts, and its end hands the rotation to a command
// (docs/DESIGN.md §2); what the bones show after that comes from the project, never from the drag.
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import {
  Box3,
  Color,
  GridHelper,
  Mesh,
  MeshBasicMaterial,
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
  type Object3D,
} from "three/webgpu";

/** A dot's radius as a share of the model's height. STARTING VALUE — big enough to click, small enough not to hide
 * the joints next to it, judged by eye. */
const DOT_SHARE = 0.012;
/** A press that moves less than this many pixels before release is a click (pick a joint), not an orbit. */
const CLICK_PX = 4;
const DOT_COLOR = new Color(0x9aa3ad);
const PICKED_COLOR = new Color(0xe0a03a);
/** Blur of the studio light baked from three.js's RoomEnvironment — the value three.js's own glTF examples bake it
 * with. Even, neutral light from every side, so a body's form, twist and skin bending read from any angle. */
const ENVIRONMENT_SIGMA = 0.04;

export type ViewportEvents = {
  /** A joint was clicked (null: empty space). */
  onPick: (joint: string | null) => void;
  /** A gizmo drag ended with `bone` at a new local rotation. */
  onRotated: (joint: string, rotation: [number, number, number, number]) => void;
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

    this.#gizmo = new TransformControls(this.#camera, this.#renderer.domElement);
    this.#gizmo.setMode("rotate");
    this.#gizmo.setSpace("local");
    this.#scene.add(this.#gizmo.getHelper());
    const atStart = new Quaternion();
    this.#gizmo.addEventListener("dragging-changed", (event) => {
      this.#orbit.enabled = !event.value;
      const bone = this.#gizmo.object;
      if (!bone) return;
      if (event.value) {
        atStart.copy(bone.quaternion);
        return;
      }
      // A press on the gizmo that turned nothing is not an edit.
      if (this.#picked === null || bone.quaternion.equals(atStart)) return;
      const q = bone.quaternion;
      // The joint's own name, held since the pick: a bone's name is three.js's renamed copy (`forearm.L` → `forearmL`).
      events.onRotated(this.#picked, [q.x, q.y, q.z, q.w]);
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
      this.#renderer.render(this.#scene, this.#camera);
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

  /** Marks `joint` as picked and puts the rotate gizmo on its bone (null: none). */
  pick(joint: string | null): void {
    this.#picked = joint;
    const dot = this.#dots.find((d) => d.name === joint);
    for (const d of this.#dots) d.material = d === dot ? this.#pickedMaterial : this.#dotMaterial;
    const bone = joint === null ? undefined : this.#bones.get(joint);
    if (bone) this.#gizmo.attach(bone);
    else this.#gizmo.detach();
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
