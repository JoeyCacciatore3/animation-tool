// The page: a panel and the 3D view over one session — a History of the project and the list of commands that edit it.
// Every button, key and drag runs a command; after each, everything shown is drawn again from the project, the model
// included (docs/DESIGN.md §2).
import { Commands, History, jsonEqual } from "@anim/commands";
import {
  angleBetween,
  catalogueOf,
  editPose,
  newProject,
  projectCommands,
  readGlb,
  readProject,
  skeletonFromGltf,
  type PoseEdit,
  type Project,
  type Skeleton,
} from "@anim/core";
import type { Object3D } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import {
  listPackages,
  listProjects,
  loadModel,
  loadPackage,
  loadPackageFile,
  loadProject,
  saveProject,
  uploadModel,
} from "./api.ts";
import { applyPose, bindSkeleton, type BoundSkeleton } from "./bind-bones.ts";
import { CharacterView } from "./character-view.ts";
import { h } from "./dom.ts";
import { Timeline, previewPose } from "./timeline.ts";
import { Shell } from "./shell.ts";
import { Viewport, type GizmoMode } from "./viewport.ts";

let history = new History(newProject());
let commands = new Commands(history, projectCommands);
/** The document as last saved or opened — "unsaved" is any document that differs from it. */
let savedDoc = history.doc;
/** The name the project was last saved or opened as; null for a project never saved. */
let savedName: string | null = null;
/** The model drawn in the view, and the one being loaded to replace it. */
let shown: { readonly model: string; readonly bound: BoundSkeleton } | null = null;
let loading: string | null = null;
/** A model that failed to load, so drawing doesn't ask for it again until the project names another. */
let failedModel: string | null = null;

const status = h("p", { class: "status", role: "status" });
const say = (text: string, error = false): void => {
  status.textContent = text;
  status.classList.toggle("error", error);
};
const fail = (error: unknown): void => say(error instanceof Error ? error.message : String(error), true);

const fileInput = h("input", { type: "file", accept: ".glb", hidden: true });
const projectName = h("input", { type: "text", placeholder: "project name", "aria-label": "Project name" });
const projectList = h("select", { "aria-label": "Open a saved project" });
const undoButton = h(
  "button",
  { type: "button", class: "icon", "aria-label": "Undo", title: "Undo (Ctrl+Z)", click: () => step("undo") },
  "↶",
);
const redoButton = h(
  "button",
  { type: "button", class: "icon", "aria-label": "Redo", title: "Redo (Ctrl+Shift+Z)", click: () => step("redo") },
  "↷",
);
const projectLabel = h("span", { class: "project-name" });
const jointFilter = h("input", { type: "search", placeholder: "Filter joints…", "aria-label": "Filter joints" });
const resetJointButton = h("button", { type: "button", click: () => resetJoint() }, "Reset joint");
const pinButton = h("button", { type: "button", click: () => togglePin() }, "Pin");
const rotateButton = h(
  "button",
  { type: "button", "aria-keyshortcuts": "R", title: "Turn the picked joint (R)", click: () => setMode("rotate") },
  "Rotate",
);
const moveButton = h(
  "button",
  {
    type: "button",
    "aria-keyshortcuts": "G",
    title: "Drag the picked joint; the two joints above it bend to follow, the hips move themselves (G)",
    click: () => setMode("move"),
  },
  "Move",
);
const mirrorEdits = h("input", { type: "checkbox", "aria-label": "Mirror edits onto the other side" });
/** Joints held in place through every edit, for this session (not saved): the planted feet a hips drag keeps. */
const pinned = new Set<string>();
const jointList = h("ul", { class: "joints", "aria-label": "Joints" });
const jointInfo = h("p", { class: "info" });
const unsaved = h("span", { class: "unsaved" });

const packageList = h("select", { "aria-label": "Open a character package" });
const characterControls = h("div", { class: "character" });
/** The character controls as last built, so a redraw that changes nothing leaves a slider being dragged alone. */
let characterControlsKey = "";

const viewHost = h("main", {});
const viewport = new Viewport(viewHost, {
  onPick: (joint) => pick(joint),
  onRotate: (joint, rotation, done) =>
    done ? run("pose.rotate", { joint, rotation, ...editOptions() }) : preview({ joint, rotation }),
  onReach: (joint, to, done) => (done ? run("pose.reach", { joint, to, ...editOptions() }) : preview({ joint, to })),
});
/** The bones drawn (a model's or a character's) and the clip, as of the last draw — what playback moves. */
let drawnBones: BoundSkeleton | null = null;
let drawnClip: Project["clip"] = null;
const timeline = new Timeline({
  run: (name, args) => run(name, args ?? null),
  say,
  picked: () => viewport.picked,
  project: () => project(),
  preview: (frame) => {
    if (drawnBones) applyPose(drawnBones, previewPose(project(), frame));
  },
});
// Added before the character view's springs, so they react to the pose playback has just set.
viewport.onFrame((seconds) => timeline.tick(seconds, drawnClip));
const characterView = new CharacterView(viewport, () => draw(), fail);

const noCharacter = h(
  "div",
  { class: "empty" },
  h("p", {}, "No character open."),
  h("p", { class: "info" }, "Open one to dress it and set its face; shaping its features comes here later."),
  h("button", { type: "button", click: () => shell.openMenu(0) }, "Open a character…"),
);
const mirrorPose = (mode: string, label: string, title: string): HTMLButtonElement =>
  h("button", { type: "button", title, click: () => run("pose.mirror", { mode }) }, label);

// The window's frame and what goes in it (docs/DESIGN.md §5a). Built after everything `draw` reads.
const shell = new Shell(
  {
    menus: [
      {
        label: "File",
        items: [
          { element: h("p", { class: "menu-label" }, "Open a project") },
          {
            element: h(
              "div",
              { class: "row" },
              projectList,
              h("button", { type: "button", click: () => void open() }, "Open"),
            ),
          },
          { element: h("p", { class: "menu-label" }, "Open a character") },
          {
            element: h(
              "div",
              { class: "row" },
              packageList,
              h("button", { type: "button", click: () => void openCharacter() }, "Open"),
            ),
          },
          "separator",
          { label: "Import a model (.glb)…", run: () => fileInput.click() },
          "separator",
          { element: h("p", { class: "menu-label" }, "Save as") },
          {
            element: h(
              "div",
              { class: "row" },
              projectName,
              h("button", { type: "button", "aria-keyshortcuts": "Control+S", click: () => void save() }, "Save"),
            ),
          },
          { element: fileInput },
        ],
      },
      {
        label: "Edit",
        items: [
          { label: "Undo", keys: "Ctrl Z", run: () => step("undo"), enabled: () => history.canUndo },
          { label: "Redo", keys: "Ctrl Shift Z", run: () => step("redo"), enabled: () => history.canRedo },
          "separator",
          { label: "Reset pose", run: () => run("pose.reset"), enabled: () => project().skeleton !== null },
          {
            label: "Flip pose",
            run: () => run("pose.mirror", { mode: "flip" }),
            enabled: () => project().skeleton !== null,
          },
        ],
      },
      {
        label: "View",
        items: [{ label: "Show or hide the side panels", keys: "Ctrl \\", run: () => shell.togglePanels() }],
      },
    ],
    topRight: [projectLabel, unsaved, undoButton, redoButton],
    left: h(
      "aside",
      { "data-for": "pose animate", "aria-label": "Skeleton" },
      h("h2", {}, "Skeleton"),
      jointFilter,
      jointList,
    ),
    view: viewHost,
    right: h(
      "aside",
      { "aria-label": "Properties" },
      h("section", { "data-for": "character" }, h("h2", {}, "Character"), noCharacter, characterControls),
      h(
        "section",
        { "data-for": "pose animate" },
        h("h2", {}, "Joint"),
        jointInfo,
        h("div", { class: "row" }, resetJointButton, pinButton),
      ),
      h(
        "section",
        { "data-for": "pose" },
        h("h2", {}, "Pose"),
        h("div", { class: "row", role: "group", "aria-label": "Gizmo" }, rotateButton, moveButton),
        h(
          "label",
          { class: "row", title: "Every rotate or move also gives the other side the same change, mirrored" },
          mirrorEdits,
          h("span", {}, "Mirror edits"),
        ),
        h("div", { class: "row" }, h("button", { type: "button", click: () => run("pose.reset") }, "Reset pose")),
        h(
          "div",
          { class: "row", role: "group", "aria-label": "Mirror the pose" },
          mirrorPose("flip", "Flip pose", "Each side takes the other's pose, mirrored"),
          mirrorPose("left-to-right", "Left → right", "The character's left side, mirrored onto its right"),
          mirrorPose("right-to-left", "Right → left", "The character's right side, mirrored onto its left"),
        ),
      ),
      h("div", { "data-for": "animate" }, timeline.element),
    ),
    status,
    hints: {
      character: "Ctrl+PageUp/PageDown switch workspace · Ctrl+\\ side panels",
      pose: "Click a dot to pick · R rotate · G move · Esc clear · Ctrl+Z undo",
      animate: "Space play · ← → frame · I key pose · R rotate · G move",
    },
  },
  () => draw(),
);
jointFilter.addEventListener("input", () => draw());

function project(): Project {
  return readProject(history.doc);
}

function isUnsaved(): boolean {
  return !jsonEqual(history.doc, savedDoc);
}

/** True when nothing unsaved would be lost, or Joey agrees to lose it. */
function mayDiscard(what: string): boolean {
  return !isUnsaved() || window.confirm(`The project has unsaved changes. ${what} anyway and lose them?`);
}

/** Starts work on `doc` with a fresh undo history, as the state last saved under `name`. */
function begin(doc: Project, name: string | null): void {
  history = new History(doc);
  commands = new Commands(history, projectCommands);
  savedDoc = history.doc;
  savedName = name;
  projectName.value = name ?? "";
  pinned.clear();
  viewport.pick(null);
}

/** The pins and mirror every pose edit from the view carries. */
function editOptions(): { pinned: string[]; mirror: boolean } {
  return { pinned: [...pinned], mirror: mirrorEdits.checked };
}

/** Shows `edit` while a drag lasts — the same core function its command runs — without changing the project. */
function preview(edit: PoseEdit): void {
  timeline.stop(false);
  const current = project();
  if (!current.skeleton || !drawnBones) return;
  try {
    const pose = editPose(current.skeleton, current.pose, edit, editOptions());
    applyPose(drawnBones, { ...current, pose });
  } catch (error) {
    fail(error); // said once more by the command when the drag ends
  }
}

function setMode(mode: GizmoMode): void {
  viewport.setMode(mode);
  draw();
}

function togglePin(): void {
  const joint = viewport.picked;
  if (joint === null) return;
  if (pinned.has(joint)) pinned.delete(joint);
  else pinned.add(joint);
  draw();
}

/** Runs a command; a refusal changes nothing and is said in the panel. */
function run(name: string, args: Parameters<Commands["run"]>[1] = null): void {
  timeline.stop(false); // an edit works on the frame the project is at, not one playback passed through
  try {
    commands.run(name, args);
    say("");
  } catch (error) {
    fail(error);
  }
  draw();
}

function step(direction: "undo" | "redo"): void {
  timeline.stop(false);
  const done = direction === "undo" ? history.undo() : history.redo();
  if (!done) say(`nothing to ${direction}`);
  draw();
}

function pick(joint: string | null): void {
  viewport.pick(joint);
  draw();
  revealPicked();
}

/** Scrolls the joint list — the list only, not the panel — so the picked joint's name is in view. */
function revealPicked(): void {
  const item = jointList.querySelector("button.picked");
  if (!item) return;
  const list = jointList.getBoundingClientRect();
  const row = item.getBoundingClientRect();
  if (row.top < list.top) jointList.scrollTop -= list.top - row.top;
  else if (row.bottom > list.bottom) jointList.scrollTop += row.bottom - list.bottom;
}

function resetJoint(): void {
  if (viewport.picked) run("pose.reset-joint", { joint: viewport.picked });
}

/** Everything on screen, from the project. */
function draw(): void {
  const current = project();
  showModelOf(current);
  const characterBound = characterView.sync(current);
  drawnBones = shown && shown.model === current.model ? shown.bound : characterBound;
  drawnClip = current.clip;
  if (drawnBones && !timeline.playing) applyPose(drawnBones, current);
  drawCharacterControls(current);
  timeline.draw();
  undoButton.disabled = !history.canUndo;
  redoButton.disabled = !history.canRedo;
  unsaved.textContent = isUnsaved() ? "● unsaved" : "";
  projectLabel.textContent = savedName ?? (current.skeleton ? "untitled" : "");
  noCharacter.hidden = current.character !== null;

  const joints = current.skeleton?.joints ?? [];
  const picked = joints.some((j) => j.name === viewport.picked) ? viewport.picked : null;
  if (picked !== viewport.picked) viewport.pick(null);
  for (const p of pinned) if (!joints.some((j) => j.name === p)) pinned.delete(p);
  viewport.setPinned(pinned);
  rotateButton.setAttribute("aria-pressed", String(viewport.mode === "rotate"));
  moveButton.setAttribute("aria-pressed", String(viewport.mode === "move"));
  pinButton.disabled = picked === null;
  pinButton.textContent = picked !== null && pinned.has(picked) ? "Unpin" : "Pin";
  pinButton.setAttribute("aria-pressed", String(picked !== null && pinned.has(picked)));
  const filter = jointFilter.value.trim().toLowerCase();
  jointList.replaceChildren(
    ...joints
      .filter((joint) => filter === "" || joint.name.toLowerCase().includes(filter))
      .map((joint) => {
        const depth = depthOf(current, joint.parent);
        const posed = joint.name in current.pose.rotations;
        return h(
          "li",
          {},
          h(
            "button",
            {
              type: "button",
              class: joint.name === picked ? "picked" : "",
              style: `padding-left: ${0.5 + depth * 0.75}rem`,
              "aria-pressed": joint.name === picked ? "true" : "false",
              click: () => pick(joint.name),
            },
            joint.name,
            posed ? " •" : "",
            pinned.has(joint.name) ? h("span", { class: "pin-mark", title: "Pinned" }, " ◆") : "",
          ),
        );
      }),
  );
  const joint = joints.find((j) => j.name === picked);
  const rotation = picked === null ? undefined : current.pose.rotations[picked];
  resetJointButton.disabled = rotation === undefined;
  if (!joint) jointInfo.textContent = current.skeleton ? "Click a joint dot or name to pick it." : "";
  else if (!rotation) jointInfo.textContent = `${joint.name}: at rest`;
  else {
    const degrees = (angleBetween(joint.restRotation, rotation) * 180) / Math.PI;
    jointInfo.textContent = `${joint.name}: turned ${degrees.toFixed(1)}° from rest`;
  }
}

/** What the character wears per slot and its face shapes, as controls that run commands; test-only pieces named. */
function drawCharacterControls(current: Project): void {
  const character = current.character;
  const pkg = characterView.pkg;
  const key = JSON.stringify([character, pkg?.name ?? null]);
  if (key === characterControlsKey) return;
  characterControlsKey = key;
  if (!character) {
    characterControls.replaceChildren();
    return;
  }
  const testOnly = new Set(pkg?.pieces.filter((p) => p.testOnly).map((p) => p.name));
  const label = (piece: string): string => (testOnly.has(piece) ? `${piece} (test only)` : piece);
  const slots = [...new Set(Object.values(character.catalogue.pieces).map((p) => p.slot))].toSorted();
  const slotRows = slots.map((slot) => {
    const pieces = Object.entries(character.catalogue.pieces).filter(([, p]) => p.slot === slot);
    const select = h(
      "select",
      { "aria-label": `Worn in slot ${slot}` },
      h("option", { value: "" }, "— none —"),
      ...pieces.map(([name]) => h("option", { value: name }, label(name))),
    );
    select.value = character.worn[slot] ?? "";
    select.addEventListener("change", () =>
      select.value ? run("piece.wear", { piece: select.value }) : run("piece.remove", { slot }),
    );
    return h("label", { class: "row" }, h("span", {}, slot), select);
  });
  const shapeRows = character.catalogue.shapes.map((shape) => {
    const slider = h("input", {
      type: "range",
      min: "0",
      max: "1",
      step: "0.01",
      "aria-label": `Face shape ${shape}`,
    });
    slider.value = String(character.shapes[shape] ?? 0);
    // One command on release, like a gizmo drag: one undo step per change.
    slider.addEventListener("change", () => run("shape.set", { shape, weight: Number(slider.value) }));
    return h("label", { class: "row" }, h("span", {}, shape), slider);
  });
  const wornTest = Object.values(character.worn).filter((p) => testOnly.has(p));
  characterControls.replaceChildren(
    h("p", { class: "info" }, character.package),
    ...slotRows,
    ...shapeRows,
    wornTest.length > 0
      ? h("p", { class: "test-only", role: "note" }, `TEST ONLY — never for a game: ${wornTest.join(", ")}`)
      : "",
  );
}

function depthOf(current: Project, parent: number): number {
  let depth = 0;
  for (let p = parent; p >= 0; p = current.skeleton?.joints[p]?.parent ?? -1) depth += 1;
  return depth;
}

const loader = new GLTFLoader();

/** `name` from the data folder: its skeleton read from the file by core, bound to the bones three.js built from the
 * same bytes. */
async function loadScene(name: string): Promise<{ scene: Object3D; bound: BoundSkeleton }> {
  const bytes = await loadModel(name);
  const skeleton = skeletonFromGltf(readGlb(new Uint8Array(bytes)).json);
  const gltf = await loader.parseAsync(bytes, "");
  return { scene: gltf.scene, bound: bindSkeleton(skeleton, gltf.scene, gltf.parser.associations) };
}

/** Brings the view's model in line with the project's: clears it, or loads the named one and draws again when it
 * arrives — unless the project has moved on to another by then. */
function showModelOf(current: Project): void {
  const want = current.model;
  if (want !== failedModel) failedModel = null;
  if (want === shown?.model || want === loading || want === failedModel) return;
  if (want === null) {
    // The view may be showing a character instead: only a model this drew is cleared.
    if (shown) viewport.clear();
    shown = null;
    loading = null;
    return;
  }
  loading = want;
  loadScene(want).then(
    ({ scene, bound }) => {
      if (loading !== want) return;
      loading = null;
      viewport.show(scene, bound.bones);
      shown = { model: want, bound };
      const changed = skeletonChanges(project().skeleton, bound.skeleton);
      if (changed.length > 0) say(`the model file no longer matches the project: ${changed.join(", ")}`, true);
      draw();
    },
    (error: unknown) => {
      if (loading !== want) return;
      loading = null;
      failedModel = want;
      fail(error);
    },
  );
}

/** The project's joints the model file now has under another name or not at all, by node. */
function skeletonChanges(saved: Skeleton | null, file: Skeleton): string[] {
  const inFile = new Map(file.joints.map((j) => [j.node, j.name]));
  return (saved?.joints ?? []).filter((j) => inFile.get(j.node) !== j.name).map((j) => `${j.name} (node ${j.node})`);
}

fileInput.addEventListener("change", () => {
  const file = fileInput.files?.[0];
  fileInput.value = "";
  if (!file || !mayDiscard("Open a new model")) return;
  void (async () => {
    try {
      say(`opening ${file.name}…`);
      const skeleton = skeletonFromGltf(readGlb(new Uint8Array(await file.arrayBuffer())).json);
      const name = await uploadModel(file);
      // A model is the start of a new project: run through the same command the agent uses, then kept as the
      // starting state, so undo can't take the project back to no model.
      const fresh = new History(newProject());
      new Commands(fresh, projectCommands).run("model.open", { model: name, skeleton });
      // The file may have replaced one of the same name: load it again rather than keep the old drawing.
      if (shown?.model === name) shown = null;
      begin(readProject(fresh.doc), null);
      say(`${name}: ${skeleton.joints.length} joints`);
    } catch (error) {
      fail(error);
    }
    draw();
  })();
});

async function save(): Promise<void> {
  const name = projectName.value.trim();
  if (!name) {
    say("give the project a name first", true);
    return;
  }
  // What was on screen when Save was pressed. Another project may be opened while the server answers: the save
  // belongs to the session it started in, and is dropped or credited to it alone.
  const session = history;
  const doc = history.doc;
  try {
    const existing = await listProjects();
    if (history !== session) return;
    if (
      name !== savedName &&
      existing.includes(name) &&
      !window.confirm(`A project named "${name}" exists. Replace it?`)
    )
      return;
    await saveProject(name, readProject(doc));
    if (history !== session) return;
    savedDoc = doc;
    savedName = name;
    say(`saved "${name}"`);
    draw();
    await refreshList();
  } catch (error) {
    fail(error);
    draw();
  }
}

async function open(): Promise<void> {
  const name = projectList.value;
  if (!name || !mayDiscard(`Open "${name}"`)) return;
  try {
    begin(await loadProject(name), name);
    say(`opened "${name}"`);
  } catch (error) {
    fail(error);
  }
  draw();
}

/** A character package is the start of a new project, like a model: opened through the same command the agent uses,
 * its catalogue and its body's skeleton read from the package itself. */
async function openCharacter(): Promise<void> {
  const name = packageList.value;
  if (!name || !mayDiscard(`Open the character "${name}"`)) return;
  try {
    say(`opening ${name}…`);
    const pkg = await loadPackage(name);
    const bytes = await loadPackageFile(name, pkg.body.file);
    const skeleton = skeletonFromGltf(readGlb(new Uint8Array(bytes)).json);
    const fresh = new History(newProject());
    new Commands(fresh, projectCommands).run("character.open", {
      package: name,
      catalogue: catalogueOf(pkg),
      skeleton,
    });
    begin(readProject(fresh.doc), null);
    say(`${name}: ${skeleton.joints.length} joints, ${pkg.pieces.length} pieces`);
  } catch (error) {
    fail(error);
  }
  draw();
}

async function refreshPackages(): Promise<void> {
  const names = await listPackages();
  packageList.replaceChildren(
    h("option", { value: "" }, names.length ? "characters…" : "none built yet"),
    ...names.map((n) => h("option", { value: n }, n)),
  );
}

async function refreshList(): Promise<void> {
  const names = await listProjects();
  const current = projectList.value;
  projectList.replaceChildren(
    h("option", { value: "" }, names.length ? "saved projects…" : "none saved yet"),
    ...names.map((n) => h("option", { value: n }, n)),
  );
  if (names.includes(current)) projectList.value = current;
}

window.addEventListener("keydown", (event) => {
  const mod = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();
  // Save works wherever the focus is, a field included; with no name yet the File menu opens at its name field.
  if (mod && key === "s") {
    event.preventDefault();
    if (projectName.value.trim()) void save();
    else {
      shell.openMenu(0);
      projectName.focus();
    }
    return;
  }
  if (event.target instanceof HTMLInputElement) return;
  if (mod && (event.key === "PageUp" || event.key === "PageDown")) {
    event.preventDefault();
    shell.cycle(event.key === "PageUp" ? -1 : 1);
  } else if (mod && event.key === "\\") {
    event.preventDefault();
    shell.togglePanels();
  } else if (mod && key === "z") {
    event.preventDefault();
    step(event.shiftKey ? "redo" : "undo");
  } else if (mod && key === "y") {
    event.preventDefault();
    step("redo");
  } else if (event.key === "Escape") pick(null);
  // Blender's keys: Space plays or stops, ← → step a frame, I keys the pose. A focused button takes Space itself.
  else if (event.key === " " && !mod && !(event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    timeline.toggle();
  } else if (event.key === "ArrowLeft" && !mod) timeline.stepFrame(-1);
  else if (event.key === "ArrowRight" && !mod) timeline.stepFrame(1);
  else if (key === "i" && !mod) run("key.pose", {});
  // Blender's R and G: rotate, and grab (move).
  else if (key === "r" && !mod) setMode("rotate");
  else if (key === "g" && !mod) setMode("move");
});

// Closing or reloading the tab with unsaved work: the browser asks first (HTML spec, "beforeunload").
window.addEventListener("beforeunload", (event) => {
  if (isUnsaved()) event.preventDefault();
});

draw();
refreshList().catch(fail);
refreshPackages().catch(fail);
viewport.start().catch((error: unknown) => fail(new Error(`The 3D view could not start: ${String(error)}`)));
