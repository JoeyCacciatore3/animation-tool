// The small figure in the view's corner (docs/DESIGN.md §5a): which way the character faces from where you look, and
// on which side of the screen its own left is — what the pad's ◀ ▶ mean when it faces you (its left on your right).
import type { CharacterAxes, Vec3 } from "@anim/core";
import { h } from "./dom.ts";
import type { ViewAxes } from "./viewport.ts";

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const SVG = "http://www.w3.org/2000/svg";

/** A stick figure: head, body, arms, legs. */
function figure(): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 36");
  svg.setAttribute("width", "20");
  svg.setAttribute("height", "30");
  svg.setAttribute("aria-hidden", "true");
  const head = document.createElementNS(SVG, "circle");
  head.setAttribute("cx", "12");
  head.setAttribute("cy", "5");
  head.setAttribute("r", "3.5");
  const body = document.createElementNS(SVG, "path");
  body.setAttribute("d", "M12 9v13M12 12l-7 6M12 12l7 6M12 22l-5 11M12 22l5 11");
  for (const part of [head, body]) {
    part.setAttribute("fill", "none");
    part.setAttribute("stroke", "currentColor");
    part.setAttribute("stroke-width", "1.8");
    part.setAttribute("stroke-linecap", "round");
    svg.append(part);
  }
  return svg;
}
/** Above this share of a full face-on look, the character reads as facing you (or away); below, side on. STARTING
 * VALUE: cos 60°, so a three-quarter view still counts as facing. */
const FACING = 0.5;

export class Legend {
  readonly element = h("div", { class: "legend", "aria-live": "polite" });
  readonly #left = h("span", { class: "legend-side" }, "L");
  readonly #right = h("span", { class: "legend-side" }, "R");
  readonly #text = h("span", { class: "legend-text" });
  #shown = "";

  constructor() {
    this.element.append(h("span", { class: "legend-row" }, this.#right, figure(), this.#left), this.#text);
    this.element.hidden = true;
  }

  /** Updates the figure for the character's axes and the camera's; null hides it (nothing open). */
  update(axes: CharacterAxes | null, view: ViewAxes): void {
    if (!axes) {
      this.element.hidden = true;
      this.#shown = "";
      return;
    }
    const towardYou = dot(axes.front, view.toViewer);
    const facing = towardYou > FACING ? "Facing you" : towardYou < -FACING ? "Facing away" : "Side on";
    const leftOnRight = dot(axes.left, view.right) > 0;
    const key = `${facing}|${leftOnRight}`;
    if (key === this.#shown) return;
    this.#shown = key;
    this.element.hidden = false;
    // Its left drawn on the side of the screen it is on.
    const row = this.#left.parentElement;
    const [first, last] = leftOnRight ? [this.#right, this.#left] : [this.#left, this.#right];
    row?.prepend(first);
    row?.append(last);
    this.#text.textContent = `${facing} · its L is on your ${leftOnRight ? "right" : "left"}`;
  }
}
