// The 3D view: the model, a dot on every joint to pick it by, and — once a joint is picked — only that joint, with a
// soft glow, and the joints pinned (Joey, 2026-12-13: "it should just show that point … so you can focus"). Nothing is
// dragged in the view: the posing pad beside it moves the joint (docs/DESIGN.md §5a); the view shows a faint arrow for
// the pad button pointed at, and tells the pad which ways the camera looks, for its free drag. What the bones show
// comes from the project, or a preview of a step the page is holding.
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import {
  ArrowHelper,
  Box3,
  Color,
  GridHelper,
  Material,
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
/** The glow round the picked joint, as a multiple of a dot's radius, and how opaque it is. STARTING VALUES, by eye. */
const GLOW = { scale: 2.6, opacity: 0.3 };
/** The hint arrow's length as a share of the model's height. STARTING VALUE, by eye. */
const ARROW_SHARE = 0.14;
/** A press that moves less than this many pixels before release is a click (pick a joint), not an orbit. */
const CLICK_PX = 4;
const DOT_COLOR = new Color(0x9aa3ad);
const PICKED_COLOR = new Color(0xe0a03a);
const PINNED_COLOR = new Color(0x4fa3e0);
/** Blur of the studio light baked from three.js's RoomEnvironment — the value three.js's own glTF examples bake it
 * with. Even, neutral light from every side, so a body's form, twist and skin bending read from any angle. */
const ENVIRONMENT_SIGMA = 0.04;

type Vec = [number, number, number];

/** The camera's ways at the picked joint, in the model's space: what the pad's free drag turns the mouse into. */
export type ViewAxes = {
  readonly right: Vec;
  readonly up: Vec;
  /** From the joint toward the camera. */
  readonly toViewer: Vec;
  /** The model-space distance one screen pixel covers at the joint's depth. */
  readonly metresPerPixel: number;
};

export class Viewport {
  readonly #scene = new Scene();
  readonly #camera = new PerspectiveCamera(40, 1, 0.01, 1000);
  readonly #renderer = new WebGPURenderer({ antialias: true });
  readonly #orbit: OrbitControls;
  readonly #raycaster = new Raycaster();
  readonly #dotMaterial = new MeshBasicMaterial({ color: DOT_COLOR, depthTest: false });
  readonly #pickedMaterial = new MeshBasicMaterial({ color: PICKED_COLOR, depthTest: false });
  readonly #pinnedMaterial = new MeshBasicMaterial({ color: PINNED_COLOR, depthTest: false });
  readonly #glow = new Mesh(
    new SphereGeometry(1, 24, 16),
    new MeshBasicMaterial({ color: PICKED_COLOR, transparent: true, opacity: GLOW.opacity, depthTest: false }),
  );
  #arrow: ArrowHelper | null = null;
  #pinned: ReadonlySet<string> = new Set();
  #model: Object3D | null = null;
  #helper: SkeletonHelper | null = null;
  #dots: Mesh[] = [];
  #bones: ReadonlyMap<string, Bone> = new Map();
  #picked: string | null = null;
  #height = 1;
  #onFrame: ((seconds: number) => void)[] = [];
  #lastFrame: number | null = null;

  constructor(host: HTMLElement, onPick: (joint: string | null) => void) {
    this.#scene.background = new Color(0x1d2024);
    // A 10 m floor in 1 m squares: room for a walk cycle's travel and a creature's body. Metres, Y up (glTF).
    this.#scene.add(new GridHelper(10, 10, 0x8a9099, 0x3a3f46));
    this.#camera.position.set(2.5, 1.6, 3.5);
    this.#renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    host.append(this.#renderer.domElement);

    this.#orbit = new OrbitControls(this.#camera, this.#renderer.domElement);
    this.#orbit.target.set(0, 1, 0);
    this.#glow.renderOrder = 9;
    this.#glow.visible = false;
    this.#scene.add(this.#glow);

    let down: Vector2 | null = null;
    const canvas = this.#renderer.domElement;
    canvas.addEventListener("pointerdown", (event) => {
      down = new Vector2(event.clientX, event.clientY);
    });
    canvas.addEventListener("pointerup", (event) => {
      if (!down) return;
      const moved = down.distanceTo(new Vector2(event.clientX, event.clientY));
      down = null;
      if (moved < CLICK_PX && event.button === 0) onPick(this.#pickAt(event));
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
    this.#height = Math.max(size.y, size.x, size.z, 0.01);
    const radius = this.#height * DOT_SHARE;
    const geometry = new SphereGeometry(radius, 12, 8);
    this.#glow.scale.setScalar(radius * GLOW.scale);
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
    this.#camera.position.copy(center).add(new Vector3(this.#height * 0.9, this.#height * 0.3, this.#height * 1.6));
    this.#orbit.update();
    this.#focus();
  }

  clear(): void {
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
    this.hint(null, 0);
    this.#focus();
  }

  /** Picks `joint` (null: none). With one picked, only it and the pinned joints show. */
  pick(joint: string | null): void {
    this.#picked = joint;
    this.hint(null, 0);
    this.#focus();
  }

  get picked(): string | null {
    return this.#picked;
  }

  /** Shows these joints' dots in the pinned colour; they stay in view when another joint is picked. */
  setPinned(joints: ReadonlySet<string>): void {
    this.#pinned = joints;
    this.#focus();
  }

  /** A faint arrow at the picked joint pointing `direction` (model space), in `color`; null removes it. */
  hint(direction: Vec | null, color: number): void {
    if (this.#arrow) {
      this.#scene.remove(this.#arrow);
      this.#arrow.dispose();
      this.#arrow = null;
    }
    const bone = this.#picked === null ? undefined : this.#bones.get(this.#picked);
    if (!direction || !bone) return;
    const dir = this.#toWorldDirection(direction);
    const length = this.#height * ARROW_SHARE;
    const arrow = new ArrowHelper(
      dir,
      bone.getWorldPosition(new Vector3()),
      length,
      color,
      length * 0.3,
      length * 0.18,
    );
    arrow.renderOrder = 11;
    // Drawn over the body, like the dots: the arrow's line and head both.
    arrow.traverse((part) => {
      if ("material" in part && part.material instanceof Material) part.material.depthTest = false;
    });
    this.#arrow = arrow;
    this.#scene.add(arrow);
  }

  /** The camera's right and up and the way to it, in model space, with the size of a pixel — at the picked joint, or
   * at the point the camera orbits with none picked. */
  viewAxes(): ViewAxes {
    const bone = this.#picked === null ? undefined : this.#bones.get(this.#picked);
    const at = bone ? bone.getWorldPosition(new Vector3()) : this.#orbit.target.clone();
    const camera = this.#camera;
    const right = new Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    const up = new Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    const toViewer = camera.position.clone().sub(at);
    const depth = toViewer.length();
    const viewHeight = 2 * depth * Math.tan((camera.fov * Math.PI) / 360);
    const pixels = Math.max(this.#renderer.domElement.clientHeight, 1);
    const toModel = this.#modelRotation().invert();
    const out = (v: Vector3): Vec => {
      const m = v.clone().applyQuaternion(toModel);
      return [m.x, m.y, m.z];
    };
    return { right: out(right), up: out(up), toViewer: out(toViewer.normalize()), metresPerPixel: viewHeight / pixels };
  }

  /** Adds a callback run before each drawn frame with the seconds since the last one (what moves by itself: playback,
   * then springs reacting to it), in the order added. */
  onFrame(callback: (seconds: number) => void): void {
    this.#onFrame.push(callback);
  }

  #modelRotation(): Quaternion {
    return this.#model ? this.#model.getWorldQuaternion(new Quaternion()) : new Quaternion();
  }

  #toWorldDirection(direction: Vec): Vector3 {
    return new Vector3(...direction).applyQuaternion(this.#modelRotation()).normalize();
  }

  /** Which dots show and in what colour: every joint with none picked; else the picked one, glowing, and the pins. */
  #focus(): void {
    const focused = this.#picked !== null;
    for (const d of this.#dots) {
      const isPicked = d.name === this.#picked;
      const isPinned = this.#pinned.has(d.name);
      d.visible = !focused || isPicked || isPinned;
      d.material = isPicked ? this.#pickedMaterial : isPinned ? this.#pinnedMaterial : this.#dotMaterial;
    }
    if (this.#helper) this.#helper.visible = !focused;
    this.#glow.visible = focused && this.#bones.has(this.#picked ?? "");
  }

  #placeDots(): void {
    for (const dot of this.#dots) if (dot.visible) this.#bones.get(dot.name)?.getWorldPosition(dot.position);
    const bone = this.#picked === null ? undefined : this.#bones.get(this.#picked);
    if (bone) bone.getWorldPosition(this.#glow.position);
    if (bone && this.#arrow) bone.getWorldPosition(this.#arrow.position);
  }

  /** The joint under the pointer among the dots shown; null for empty space. */
  #pickAt(event: PointerEvent): string | null {
    const rect = this.#renderer.domElement.getBoundingClientRect();
    const ndc = new Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.#raycaster.setFromCamera(ndc, this.#camera);
    const shown = this.#dots.filter((d) => d.visible);
    return this.#raycaster.intersectObjects(shown, false)[0]?.object.name ?? null;
  }
}
