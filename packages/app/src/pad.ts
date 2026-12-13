// The posing pad (docs/DESIGN.md §5a), in place of a gizmo over the character: directions are the character's own —
// ▲ toward its head, ◀ ▶ its own left and right (the pad laid out as if standing behind it, like a game's controller),
// Front and Back, half-circle twists about the bone's own length, and a centre pressed and dragged for a free turn or
// move. Rotate turns the picked joint so its bone's far end goes that way; Move moves its point and the limb follows.
// A press takes one step at once; held, it repeats; only the release makes a command — one undo step per hold — and
// every step between is a preview through the same function the command runs.
import {
  characterAxes,
  forwardKinematics,
  quatExp,
  quatMul,
  turnBy,
  turnToward,
  twistJoint,
  type PoseEdit,
  type Project,
  type Quat,
  type Vec3,
} from "@anim/core";
import { h } from "./dom.ts";
import type { ViewAxes } from "./viewport.ts";

export type PadMode = "rotate" | "move";
type Way = "up" | "down" | "left" | "right" | "up-left" | "up-right" | "down-left" | "down-right" | "front" | "back";
type Control = Way | "twist-ccw" | "twist-cw" | "free";
type StepName = "fine" | "normal" | "coarse";

/** How far one press goes. STARTING VALUES (Joey to tune by use): degrees for a turn, metres for a move. */
const STEPS: {
  readonly [s in StepName]: { readonly degrees: number; readonly metres: number; readonly label: string };
} = {
  fine: { degrees: 1, metres: 0.005, label: "Fine" },
  normal: { degrees: 5, metres: 0.02, label: "Normal" },
  coarse: { degrees: 15, metres: 0.1, label: "Coarse" },
};
/** A held button's first repeat, then each one after, in ms. STARTING VALUES, near a keyboard's own repeat. */
const HOLD = { firstMs: 400, everyMs: 80 };
/** The centre's free turn: degrees per pixel dragged. STARTING VALUE, by feel. */
const FREE_DEGREES_PER_PIXEL = 0.5;
/** The colour of each way, the axis colours 3D tools share: left–right red, up–down green, front–back blue. */
const COLOUR = { x: 0xe5534b, y: 0x57b35a, z: 0x4f8fe8, both: 0xa3aab3 };

/** Each way's place on the pad, symbol, the character directions it adds up, its colour and its number-pad key. */
const WAYS: readonly {
  readonly way: Way;
  readonly symbol: string;
  readonly up: number;
  readonly left: number;
  readonly front: number;
  readonly colour: number;
  readonly key: string;
  readonly words: string;
}[] = [
  {
    way: "up-left",
    symbol: "↖",
    up: 1,
    left: 1,
    front: 0,
    colour: COLOUR.both,
    key: "Numpad7",
    words: "up and to its left",
  },
  { way: "up", symbol: "▲", up: 1, left: 0, front: 0, colour: COLOUR.y, key: "Numpad8", words: "toward its head" },
  {
    way: "up-right",
    symbol: "↗",
    up: 1,
    left: -1,
    front: 0,
    colour: COLOUR.both,
    key: "Numpad9",
    words: "up and to its right",
  },
  { way: "left", symbol: "◀", up: 0, left: 1, front: 0, colour: COLOUR.x, key: "Numpad4", words: "to its own left" },
  { way: "right", symbol: "▶", up: 0, left: -1, front: 0, colour: COLOUR.x, key: "Numpad6", words: "to its own right" },
  {
    way: "down-left",
    symbol: "↙",
    up: -1,
    left: 1,
    front: 0,
    colour: COLOUR.both,
    key: "Numpad1",
    words: "down and to its left",
  },
  { way: "down", symbol: "▼", up: -1, left: 0, front: 0, colour: COLOUR.y, key: "Numpad2", words: "toward its feet" },
  {
    way: "down-right",
    symbol: "↘",
    up: -1,
    left: -1,
    front: 0,
    colour: COLOUR.both,
    key: "Numpad3",
    words: "down and to its right",
  },
  {
    way: "front",
    symbol: "Front",
    up: 0,
    left: 0,
    front: 1,
    colour: COLOUR.z,
    key: "NumpadAdd",
    words: "to its front",
  },
  {
    way: "back",
    symbol: "Back",
    up: 0,
    left: 0,
    front: -1,
    colour: COLOUR.z,
    key: "NumpadSubtract",
    words: "to its back",
  },
];
const TWIST_KEYS: { readonly [code: string]: "twist-ccw" | "twist-cw" } = {
  NumpadDivide: "twist-ccw",
  NumpadMultiply: "twist-cw",
};

export type PadHost = {
  readonly project: () => Project;
  readonly picked: () => string | null;
  /** Shows `edit` (with the pins and mirror) without changing the project. */
  readonly preview: (edit: PoseEdit) => void;
  /** Runs `edit` as one command. */
  readonly commit: (edit: PoseEdit) => void;
  /** A faint arrow at the picked joint pointing `direction` (model space); null removes it. */
  readonly hint: (direction: Vec3 | null, colour: number) => void;
  readonly viewAxes: () => ViewAxes;
};

const scaled = (v: Vec3, s: number): Vec3 => [v[0] * s, v[1] * s, v[2] * s];
const plus = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const unit = (v: Vec3): Vec3 => scaled(v, 1 / (Math.hypot(...v) || 1));
const aboutAxis = (axis: Vec3, radians: number): Quat => quatExp(scaled(axis, radians / 2));

/** A press being held: what it has made so far (the project's pose under it is unchanged until the release). */
type Held = {
  readonly control: Control;
  readonly fine: boolean;
  /** Where a free drag was pressed, in screen pixels. */
  readonly start: { readonly x: number; readonly y: number } | null;
  edit: PoseEdit | null;
  timer: number | undefined;
};

export class Pad {
  readonly element: HTMLElement;
  #mode: PadMode = "rotate";
  #step: StepName = "normal";
  #held: Held | null = null;
  readonly #host: PadHost;
  readonly #buttons = new Map<Control, HTMLButtonElement>();
  readonly #modeButtons = new Map<PadMode, HTMLButtonElement>();
  readonly #stepButtons = new Map<StepName, HTMLButtonElement>();
  readonly #say = h("p", { class: "pad-say", "aria-live": "polite" });

  constructor(host: PadHost) {
    this.#host = host;
    const modes = h("div", { class: "seg", role: "group", "aria-label": "Pad turns or moves" });
    for (const [mode, label, key] of [
      ["rotate", "Rotate", "R"],
      ["move", "Move", "G"],
    ] as const) {
      const b = h(
        "button",
        { type: "button", "aria-keyshortcuts": key, click: () => this.setMode(mode) },
        label,
        h("kbd", {}, key),
      );
      this.#modeButtons.set(mode, b);
      modes.append(b);
    }
    const grid = h("div", { class: "pad-grid" });
    const twist = h(
      "div",
      { class: "pad-twist" },
      this.#control("twist-ccw", "↺", "Twist it one way about its own length (/)", "twist", null),
      this.#control("twist-cw", "↻", "Twist it the other way about its own length (*)", "twist", null),
    );
    for (const w of WAYS.slice(0, 4)) grid.append(this.#wayButton(w));
    grid.append(this.#control("free", "●", "Press and drag: turn or move it freely", "free", null));
    for (const w of WAYS.slice(4, 8)) grid.append(this.#wayButton(w));
    const depth = h("div", { class: "pad-depth" }, ...WAYS.slice(8).map((w) => this.#wayButton(w)));
    const steps = h("div", { class: "seg", role: "group", "aria-label": "Step" });
    for (const name of ["fine", "normal", "coarse"] as const) {
      const s = STEPS[name];
      const b = h("button", { type: "button", click: () => this.#setStep(name) }, s.label);
      b.title = `${s.degrees}° a turn, ${s.metres * 100} cm a move`;
      this.#stepButtons.set(name, b);
      steps.append(b);
    }
    this.element = h(
      "div",
      { class: "pad" },
      modes,
      twist,
      h("div", { class: "pad-main" }, grid, depth),
      steps,
      this.#say,
    );
    this.draw();
  }

  get mode(): PadMode {
    return this.#mode;
  }

  setMode(mode: PadMode): void {
    this.#mode = mode;
    this.draw();
  }

  /** The buttons' states from the project and the picked joint: a way the joint can't go is greyed. */
  draw(): void {
    for (const [mode, b] of this.#modeButtons) b.setAttribute("aria-pressed", String(mode === this.#mode));
    for (const [name, b] of this.#stepButtons) b.setAttribute("aria-pressed", String(name === this.#step));
    const project = this.#host.project();
    const joint = this.#host.picked();
    const skeleton = project.skeleton;
    for (const [control, b] of this.#buttons) {
      if (!skeleton || joint === null) {
        b.disabled = true;
        continue;
      }
      if (control === "twist-ccw" || control === "twist-cw")
        b.disabled = twistJoint(skeleton, project.pose, joint, 0.01) === null;
      else if (control === "free" || this.#mode === "move") b.disabled = false;
      else b.disabled = turnToward(skeleton, project.pose, joint, this.#direction(control), 0.01) === null;
    }
    if (joint === null) this.#say.textContent = "Pick a joint in the view to pose it.";
  }

  /** A number-pad key pressed (true when the pad took it). Held keys repeat by the pad's own timer, not the keyboard's. */
  keyDown(event: KeyboardEvent): boolean {
    const control = WAYS.find((w) => w.key === event.code)?.way ?? TWIST_KEYS[event.code];
    if (!control) return false;
    event.preventDefault();
    if (!event.repeat) this.#press(control, event.shiftKey);
    return true;
  }

  keyUp(event: KeyboardEvent): boolean {
    const control = WAYS.find((w) => w.key === event.code)?.way ?? TWIST_KEYS[event.code];
    if (!control || this.#held?.control !== control) return false;
    this.#release();
    return true;
  }

  #setStep(name: StepName): void {
    this.#step = name;
    this.draw();
  }

  #wayButton(w: (typeof WAYS)[number]): HTMLButtonElement {
    const key = { NumpadAdd: "+", NumpadSubtract: "−" }[w.key] ?? w.key.replace("Numpad", "");
    return this.#control(w.way, w.symbol, `${w.words} (number pad ${key})`, w.way, w.colour);
  }

  /** One pad button: pressed and held with the mouse, pointed at for its hint. */
  #control(control: Control, symbol: string, title: string, cls: string, colour: number | null): HTMLButtonElement {
    const b = h("button", { type: "button", class: `pad-b pad-${cls}`, title, "aria-label": title }, symbol);
    if (colour !== null) b.style.color = `#${colour.toString(16).padStart(6, "0")}`;
    b.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || b.disabled) return;
      b.setPointerCapture(event.pointerId);
      this.#press(control, event.shiftKey, { x: event.clientX, y: event.clientY });
    });
    b.addEventListener("pointermove", (event) => {
      if (control === "free" && this.#held?.control === "free") this.#freeDrag(event);
    });
    b.addEventListener("pointerup", () => this.#release());
    b.addEventListener("pointercancel", () => this.#release());
    b.addEventListener("pointerenter", () => this.#hover(control));
    b.addEventListener("pointerleave", () => this.#host.hint(null, 0));
    this.#buttons.set(control, b);
    return b;
  }

  #hover(control: Control): void {
    const w = WAYS.find((x) => x.way === control);
    const joint = this.#host.picked();
    if (!w || joint === null) {
      this.#host.hint(null, 0);
      this.#say.textContent =
        control === "free"
          ? "Press and drag to turn or move it freely."
          : control === "twist-ccw" || control === "twist-cw"
            ? "Twists it about its own length."
            : "";
      return;
    }
    this.#host.hint(this.#direction(w.way), w.colour);
    this.#say.textContent =
      this.#mode === "rotate" ? `Turns ${joint} so its end goes ${w.words}.` : `Moves ${joint} ${w.words}.`;
  }

  /** The way `w` in model space, from the character's own axes in the project's pose. */
  #direction(way: Way): Vec3 {
    const project = this.#host.project();
    const w = WAYS.find((x) => x.way === way);
    if (!project.skeleton || !w) return [0, 1, 0];
    const axes = characterAxes(project.skeleton, project.pose);
    return unit(plus(plus(scaled(axes.up, w.up), scaled(axes.left, w.left)), scaled(axes.front, w.front)));
  }

  #press(control: Control, fine: boolean, at?: { x: number; y: number }): void {
    if (this.#held) this.#release();
    const held: Held = { control, fine, start: at ?? null, edit: null, timer: undefined };
    this.#held = held;
    if (control === "free") return;
    this.#stepOnce(held);
    held.timer = window.setTimeout(() => {
      held.timer = window.setInterval(() => this.#stepOnce(held), HOLD.everyMs);
    }, HOLD.firstMs);
  }

  /** One step of the held control, on what the hold has made so far; previewed. */
  #stepOnce(held: Held): void {
    const project = this.#host.project();
    const joint = this.#host.picked();
    const skeleton = project.skeleton;
    if (!skeleton || joint === null) return;
    const step = STEPS[held.fine ? "fine" : this.#step];
    const radians = (step.degrees * Math.PI) / 180;
    const edit = held.edit;
    // The pose this step starts from: the project's, with the hold's own change to this joint so far.
    const pose =
      edit && "rotation" in edit
        ? { rotations: { ...project.pose.rotations, [joint]: edit.rotation }, translations: project.pose.translations }
        : project.pose;
    let next: PoseEdit | null = null;
    if (held.control === "twist-ccw" || held.control === "twist-cw") {
      const q = twistJoint(skeleton, pose, joint, held.control === "twist-ccw" ? radians : -radians);
      next = q ? { joint, rotation: q } : null;
    } else if (held.control !== "free" && this.#mode === "rotate") {
      const q = turnToward(skeleton, pose, joint, this.#direction(held.control), radians);
      next = q ? { joint, rotation: q } : null;
    } else if (held.control !== "free") {
      const i = skeleton.joints.findIndex((j) => j.name === joint);
      const from: Vec3 =
        edit && "to" in edit ? edit.to : (forwardKinematics(skeleton, project.pose)[i]?.translation ?? [0, 0, 0]);
      next = { joint, to: plus(from, scaled(this.#direction(held.control), step.metres)) };
    }
    if (!next) return; // already as far as it goes that way
    held.edit = next;
    this.#host.preview(next);
  }

  /** The centre held and dragged: a turn about the camera's up and right, or a move across the screen, from the press. */
  #freeDrag(event: PointerEvent): void {
    const held = this.#held;
    const start = held?.start;
    const project = this.#host.project();
    const joint = this.#host.picked();
    if (!held || !start || !project.skeleton || joint === null) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    const view = this.#host.viewAxes();
    if (this.#mode === "rotate") {
      const k = ((held.fine ? 0.2 : 1) * FREE_DEGREES_PER_PIXEL * Math.PI) / 180;
      const turn = quatMul(aboutAxis(view.up, dx * k), aboutAxis(view.right, dy * k));
      held.edit = { joint, rotation: turnBy(project.skeleton, project.pose, joint, turn) };
    } else {
      const i = project.skeleton.joints.findIndex((j) => j.name === joint);
      const from = forwardKinematics(project.skeleton, project.pose)[i]?.translation ?? [0, 0, 0];
      const m = view.metresPerPixel * (held.fine ? 0.2 : 1);
      held.edit = { joint, to: plus(from, plus(scaled(view.right, dx * m), scaled(view.up, -dy * m))) };
    }
    this.#host.preview(held.edit);
  }

  /** The hold ends: its result becomes one command. */
  #release(): void {
    const held = this.#held;
    if (!held) return;
    this.#held = null;
    window.clearTimeout(held.timer);
    window.clearInterval(held.timer);
    if (held.edit) this.#host.commit(held.edit);
  }
}
