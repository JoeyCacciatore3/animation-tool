// The window's frame (docs/DESIGN.md §5a; research §3n): a top bar with the menus, the workspace tabs, the project and
// undo; side panels fixed at the edges, resizable and collapsible; the view centre stage; a status bar saying what just
// happened and the keys of the task at hand. A workspace shows only what its task needs: an element marked
// data-for="pose animate" is shown in those workspaces alone (style.css).
import { h } from "./dom.ts";

const WORKSPACES = ["character", "pose", "animate"] as const;
export type Workspace = (typeof WORKSPACES)[number];

const LABELS: { readonly [w in Workspace]: string } = { character: "Character", pose: "Pose", animate: "Animate" };

/** Side panel widths in px: STARTING VALUES judged by eye on a 1920 px screen; dragged within these bounds. */
const PANEL_WIDTH = { left: 232, right: 288, min: 180, max: 480, keyStep: 16 };
const STORE = "animation-tool.shell";

export type MenuItem =
  | { readonly label: string; readonly keys?: string; readonly run: () => void; readonly enabled?: () => boolean }
  | { readonly element: HTMLElement }
  | "separator";

export type ShellParts = {
  readonly menus: readonly { readonly label: string; readonly items: readonly MenuItem[] }[];
  /** The project's name and unsaved mark, and undo and redo — the top bar's right. */
  readonly topRight: readonly HTMLElement[];
  readonly left: HTMLElement;
  readonly view: HTMLElement;
  readonly right: HTMLElement;
  readonly status: HTMLElement;
  /** The keys worth knowing in each workspace, shown at the status bar's right. */
  readonly hints: { readonly [w in Workspace]: string };
};

type Stored = { workspace?: string; left?: number; right?: number; panels?: boolean };

function isWorkspace(value: unknown): value is Workspace {
  return typeof value === "string" && WORKSPACES.some((w) => w === value);
}

function load(): Stored {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORE) ?? "{}");
    return typeof value === "object" && value !== null ? value : {};
  } catch {
    return {};
  }
}

const clampWidth = (px: number): number => Math.min(PANEL_WIDTH.max, Math.max(PANEL_WIDTH.min, Math.round(px)));

export class Shell {
  #workspace: Workspace;
  #panels: boolean;
  #widths: { left: number; right: number };
  readonly #tabs = new Map<Workspace, HTMLButtonElement>();
  readonly #hints = h("span", { class: "hints" });
  readonly #menus: { readonly pop: HTMLElement; readonly refresh: () => void }[] = [];
  readonly #parts: ShellParts;
  readonly #changed: () => void;

  /** Builds the frame into the page; `changed` runs after the workspace or the panels change. */
  constructor(parts: ShellParts, changed: () => void) {
    this.#parts = parts;
    this.#changed = changed;
    const stored = load();
    this.#workspace = isWorkspace(stored.workspace) ? stored.workspace : "pose";
    this.#panels = stored.panels !== false;
    this.#widths = {
      left: clampWidth(stored.left ?? PANEL_WIDTH.left),
      right: clampWidth(stored.right ?? PANEL_WIDTH.right),
    };

    const tabs = h("nav", { class: "tabs", role: "tablist", "aria-label": "Workspace" });
    for (const w of WORKSPACES) {
      const tab = h(
        "button",
        { type: "button", role: "tab", class: "tab", click: () => this.setWorkspace(w) },
        LABELS[w],
      );
      this.#tabs.set(w, tab);
      tabs.append(tab);
    }
    const top = h(
      "header",
      { class: "top" },
      h("span", { class: "brand" }, "Animation tool"),
      ...parts.menus.map((m, i) => this.#menu(m.label, m.items, i)),
      tabs,
      h("span", { class: "spacer" }),
      ...parts.topRight,
    );
    parts.left.classList.add("side", "left");
    parts.right.classList.add("side", "right");
    parts.left.append(this.#resizer("left"));
    parts.right.append(this.#resizer("right"));
    parts.view.classList.add("view");
    const status = h("footer", { class: "statusbar" }, parts.status, this.#hints);
    document.body.append(top, parts.left, parts.view, parts.right, status);
    this.#apply();
  }

  get workspace(): Workspace {
    return this.#workspace;
  }

  setWorkspace(w: Workspace): void {
    if (w === this.#workspace) return;
    this.#workspace = w;
    this.#apply();
  }

  /** The next or previous workspace tab, wrapping. */
  cycle(direction: 1 | -1): void {
    const i = WORKSPACES.indexOf(this.#workspace);
    this.setWorkspace(WORKSPACES[(i + direction + WORKSPACES.length) % WORKSPACES.length] ?? "pose");
  }

  /** Hides both side panels, so the character fills the window, or shows them again. */
  togglePanels(): void {
    this.#panels = !this.#panels;
    this.#apply();
  }

  get panelsShown(): boolean {
    return this.#panels;
  }

  /** Opens the menu with this label (the File menu, from an empty panel's button). */
  openMenu(index: number): void {
    const menu = this.#menus[index];
    if (!menu) return;
    menu.refresh();
    menu.pop.showPopover();
  }

  /** The workspace and panels shown, then the page told: what it draws depends on them. */
  #apply(): void {
    const body = document.body;
    body.dataset["workspace"] = this.#workspace;
    body.dataset["panels"] = this.#panels ? "shown" : "hidden";
    for (const [w, tab] of this.#tabs) tab.setAttribute("aria-selected", String(w === this.#workspace));
    this.#hints.textContent = this.#parts.hints[this.#workspace];
    this.#layout();
    this.#changed();
  }

  /** The panel widths, and everything kept for the next session; nothing else is redrawn. */
  #layout(): void {
    document.body.style.setProperty("--left-width", `${this.#widths.left}px`);
    document.body.style.setProperty("--right-width", `${this.#widths.right}px`);
    const stored: Stored = { workspace: this.#workspace, panels: this.#panels, ...this.#widths };
    localStorage.setItem(STORE, JSON.stringify(stored));
  }

  /** A menu button and its list, as a popover anchored under it (light dismiss and Esc come with the popover). */
  #menu(label: string, items: readonly MenuItem[], index: number): HTMLElement {
    const id = `menu-${index}`;
    const anchor = `--menu-${index}`;
    const pop = h("div", { id, popover: "auto", class: "menu", role: "menu", style: `position-anchor: ${anchor}` });
    const refreshers: (() => void)[] = [];
    for (const item of items) {
      if (item === "separator") pop.append(h("hr", { role: "separator" }));
      else if ("element" in item) pop.append(item.element);
      else {
        const button = h(
          "button",
          {
            type: "button",
            role: "menuitem",
            click: () => {
              pop.hidePopover();
              item.run();
            },
          },
          h("span", {}, item.label),
          item.keys ? h("kbd", {}, item.keys) : "",
        );
        if (item.keys) button.setAttribute("aria-keyshortcuts", item.keys.replaceAll(" ", ""));
        const enabled = item.enabled;
        if (enabled) refreshers.push(() => (button.disabled = !enabled()));
        pop.append(button);
      }
    }
    const refresh = (): void => refreshers.forEach((r) => r());
    pop.addEventListener("beforetoggle", refresh);
    this.#menus.push({ pop, refresh });
    const button = h(
      "button",
      {
        type: "button",
        class: "menu-button",
        popovertarget: id,
        "aria-haspopup": "menu",
        style: `anchor-name: ${anchor}`,
      },
      label,
    );
    return h("span", { class: "menu-holder" }, button, pop);
  }

  /** The edge a side panel is resized by: dragged, or moved with the arrow keys (WCAG 2.5.7: dragging has another way). */
  #resizer(side: "left" | "right"): HTMLElement {
    const handle = h("div", {
      class: "resizer",
      role: "separator",
      tabindex: "0",
      "aria-orientation": "vertical",
      "aria-label": `Resize the ${side} panel`,
      "aria-valuemin": String(PANEL_WIDTH.min),
      "aria-valuemax": String(PANEL_WIDTH.max),
    });
    const set = (px: number): void => {
      this.#widths[side] = clampWidth(px);
      handle.setAttribute("aria-valuenow", String(this.#widths[side]));
      this.#layout();
    };
    handle.setAttribute("aria-valuenow", String(this.#widths[side]));
    handle.addEventListener("pointerdown", (event) => {
      handle.setPointerCapture(event.pointerId);
      const startX = event.clientX;
      const startWidth = this.#widths[side];
      const move = (e: PointerEvent): void => set(startWidth + (side === "left" ? 1 : -1) * (e.clientX - startX));
      const up = (): void => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", up);
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", up);
    });
    handle.addEventListener("keydown", (event) => {
      const grow = side === "left" ? "ArrowRight" : "ArrowLeft";
      const shrink = side === "left" ? "ArrowLeft" : "ArrowRight";
      if (event.key === grow) set(this.#widths[side] + PANEL_WIDTH.keyStep);
      else if (event.key === shrink) set(this.#widths[side] - PANEL_WIDTH.keyStep);
      else return;
      event.preventDefault();
    });
    return handle;
  }
}
