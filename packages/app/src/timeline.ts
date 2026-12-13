// The timeline: the clip's controls in the panel — start a clip, its length and loop, a frame bar to scrub, the keys
// marked on it, key and delete, step between frames and keys, play and stop. Every edit runs a command; scrubbing and
// playback only preview (no undo step per frame) and settle with one `frame.set` when the gesture ends, as a slider
// does (docs/DESIGN.md §6 step 2b).
import type { Json } from "@anim/commands";
import { CLIP_RATE, sampleClip, type Clip, type Project } from "@anim/core";
import { h } from "./dom.ts";

export type TimelineHost = {
  /** Runs a command; a refusal is said in the panel. */
  readonly run: (name: string, args?: Json) => void;
  /** Says something in the panel's status line (an error when `error`). */
  readonly say: (text: string, error?: boolean) => void;
  /** Shows the project's pose with the clip sampled at `frame` (fractional), without changing the project. */
  readonly preview: (frame: number) => void;
  /** The joint picked in the view, if any. */
  readonly picked: () => string | null;
  readonly project: () => Project;
};

/** Every keyed frame of the clip, sorted, and those of one joint. */
function keyedFrames(project: Project, joint: string | null): { all: number[]; joint: number[] } {
  const all = new Set<number>();
  const own = new Set<number>();
  for (const [name, track] of Object.entries(project.clip?.tracks ?? {})) {
    for (const k of [...(track.rotation ?? []), ...(track.translation ?? [])]) {
      all.add(k.frame);
      if (name === joint) own.add(k.frame);
    }
  }
  return { all: [...all].toSorted((a, b) => a - b), joint: [...own].toSorted((a, b) => a - b) };
}

export class Timeline {
  readonly element: HTMLElement;
  #host: TimelineHost;
  /** While playing: the fractional frame shown, advanced by real time. */
  #playing: number | null = null;
  #bar = h("input", { type: "range", min: "0", step: "1", "aria-label": "Frame" });
  #marks = h("div", { class: "marks", "aria-hidden": "true" });
  #frameLabel = h("span", { class: "frame" });
  #sourceLabel = h("p", { class: "test-only", role: "note" });
  #playButton = h("button", { type: "button", "aria-keyshortcuts": "Space" }, "Play");
  #length = h("input", { type: "number", min: "1", step: "1", "aria-label": "Clip length in frames" });
  #loop = h("input", { type: "checkbox", "aria-label": "Loop the clip" });
  #newLength = h("input", {
    type: "number",
    min: "1",
    step: "1",
    value: "60",
    "aria-label": "New clip length in frames",
  });
  #newLoop = h("input", { type: "checkbox", "aria-label": "New clip loops" });
  #withClip = h("div", { class: "clip" });
  #withoutClip = h("div", { class: "clip" });

  constructor(host: TimelineHost) {
    this.#host = host;
    this.#playButton.addEventListener("click", () => this.toggle());
    this.#bar.addEventListener("input", () => host.preview(Number(this.#bar.value)));
    this.#bar.addEventListener("change", () => this.goTo(Number(this.#bar.value)));
    this.#length.addEventListener("change", () => host.run("clip.set", { frames: Number(this.#length.value) }));
    this.#loop.addEventListener("change", () => host.run("clip.set", { loop: this.#loop.checked }));
    this.#withoutClip.append(
      h("label", { class: "row" }, h("span", {}, "Frames"), this.#newLength),
      h("label", { class: "row" }, this.#newLoop, h("span", {}, "Loops")),
      h(
        "button",
        {
          type: "button",
          click: () => host.run("clip.new", { frames: Number(this.#newLength.value), loop: this.#newLoop.checked }),
        },
        `New clip (${CLIP_RATE} frames a second)`,
      ),
    );
    this.#withClip.append(
      this.#sourceLabel,
      h("div", { class: "row" }, this.#frameLabel),
      h("div", { class: "track" }, this.#bar, this.#marks),
      h(
        "div",
        { class: "row" },
        h("button", { type: "button", "aria-label": "Previous key", click: () => this.toKey(-1) }, "◀◆"),
        h(
          "button",
          {
            type: "button",
            "aria-label": "Previous frame",
            "aria-keyshortcuts": "ArrowLeft",
            click: () => this.stepFrame(-1),
          },
          "◀",
        ),
        this.#playButton,
        h(
          "button",
          {
            type: "button",
            "aria-label": "Next frame",
            "aria-keyshortcuts": "ArrowRight",
            click: () => this.stepFrame(1),
          },
          "▶",
        ),
        h("button", { type: "button", "aria-label": "Next key", click: () => this.toKey(1) }, "◆▶"),
      ),
      h(
        "div",
        { class: "row" },
        h("button", { type: "button", "aria-keyshortcuts": "I", click: () => host.run("key.pose", {}) }, "Key pose"),
        h("button", { type: "button", click: () => this.keyPicked() }, "Key joint"),
        h("button", { type: "button", click: () => this.deletePicked() }, "Delete key"),
      ),
      h(
        "div",
        { class: "row" },
        h("label", { class: "row" }, h("span", {}, "Length"), this.#length),
        h("label", { class: "row" }, this.#loop, h("span", {}, "Loops")),
      ),
    );
    this.element = h("section", {}, h("h2", {}, "Clip"), this.#withoutClip, this.#withClip);
  }

  get playing(): boolean {
    return this.#playing !== null;
  }

  /** Redraws the controls from the project (not while playing: the bar follows playback). */
  draw(): void {
    const project = this.#host.project();
    const clip = project.clip;
    this.#withClip.hidden = !clip;
    this.#withoutClip.hidden = !!clip || !project.skeleton;
    if (!clip) {
      this.stop(false);
      return;
    }
    this.#bar.max = String(clip.frames);
    if (this.#playing === null) this.#bar.value = String(project.frame);
    this.#sourceLabel.hidden = !clip.source;
    this.#sourceLabel.textContent = clip.source
      ? `Borrowed base: ${clip.source.clip} from ${clip.source.file} — ${clip.source.licence}`
      : "";
    this.#length.value = String(clip.frames);
    this.#loop.checked = clip.loop;
    this.#label(clip, this.#playing ?? project.frame);
    const keys = keyedFrames(project, this.#host.picked());
    this.#marks.replaceChildren(
      ...keys.all.map((f) =>
        h("span", {
          class: keys.joint.includes(f) ? "mark picked" : "mark",
          style: `left: ${(f / clip.frames) * 100}%`,
        }),
      ),
    );
  }

  #label(clip: Clip, frame: number): void {
    const seconds = (frame / CLIP_RATE).toFixed(2);
    this.#frameLabel.textContent = `Frame ${Math.round(frame)} / ${clip.frames} · ${seconds} s${clip.loop ? " · loops" : ""}`;
  }

  goTo(frame: number): void {
    const project = this.#host.project();
    if (!project.clip || frame === project.frame) return this.draw();
    this.#host.run("frame.set", { frame });
  }

  stepFrame(direction: -1 | 1): void {
    const clip = this.#host.project().clip;
    if (!clip) return;
    this.stop(false);
    const frame = this.#host.project().frame + direction;
    if (clip.loop) this.goTo(((frame % clip.frames) + clip.frames) % clip.frames);
    else this.goTo(Math.min(Math.max(frame, 0), clip.frames));
  }

  toKey(direction: -1 | 1): void {
    const project = this.#host.project();
    this.stop(false);
    const frames = keyedFrames(project, null).all;
    const next = direction > 0 ? frames.find((f) => f > project.frame) : frames.findLast((f) => f < project.frame);
    if (next !== undefined) this.goTo(next);
  }

  keyPicked(): void {
    const joint = this.#host.picked();
    if (joint) this.#host.run("key.pose", { joints: [joint] });
    else this.#host.say("Pick a joint to key it alone, or use Key pose.", true);
  }

  deletePicked(): void {
    const joint = this.#host.picked();
    if (joint) this.#host.run("key.delete", { joint });
    else this.#host.say("Pick the joint whose key to delete.", true);
  }

  toggle(): void {
    if (this.#playing === null) this.play();
    else this.stop(true);
  }

  play(): void {
    const project = this.#host.project();
    if (!project.clip || this.#playing !== null) return;
    // From the end of a clip that doesn't loop, play from the start again.
    this.#playing = !project.clip.loop && project.frame >= project.clip.frames ? 0 : project.frame;
    this.#playButton.textContent = "Stop";
    this.draw();
  }

  /** Stops playback; with `settle`, the frame reached becomes the project's frame (one `frame.set`). */
  stop(settle: boolean): void {
    if (this.#playing === null) return;
    const reached = Math.round(this.#playing);
    this.#playing = null;
    this.#playButton.textContent = "Play";
    if (settle) this.goTo(Math.min(reached, this.#host.project().clip?.frames ?? 0));
    else this.draw();
  }

  /** Advances playback by real time; called before each drawn frame. `clip` is the project's, read once per change. */
  tick(seconds: number, clip: Clip | null): void {
    if (this.#playing === null || !clip) return;
    let t = this.#playing + seconds * CLIP_RATE;
    if (clip.loop) t %= clip.frames;
    else if (t >= clip.frames) {
      this.#playing = clip.frames;
      this.#host.preview(clip.frames);
      this.stop(true);
      return;
    }
    this.#playing = t;
    this.#host.preview(t);
    this.#bar.value = String(Math.round(t));
    this.#label(clip, t);
  }
}

/** The pose to show at fractional `frame`: the clip's values for its tracked joints over the project's pose. */
export function previewPose(project: Project, frame: number): Project {
  if (!project.clip) return project;
  const sampled = sampleClip(project.clip, frame);
  return {
    ...project,
    pose: {
      rotations: { ...project.pose.rotations, ...sampled.rotations },
      translations: { ...project.pose.translations, ...sampled.translations },
    },
  };
}
