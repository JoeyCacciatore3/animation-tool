// The page: a panel and the 3D view over one session — a History of the project and the list of commands that edit it.
// Every button, key and drag runs a command; after each, everything shown is drawn again from the project
// (docs/DESIGN.md §2).
import { Commands, History } from "@anim/commands";
import {
  newProject,
  projectCommands,
  readGlb,
  readProject,
  skeletonFromGltf,
  toScaledAngleAxis,
  type Project,
  type Skeleton,
} from "@anim/core";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { listProjects, loadModel, loadProject, saveProject, uploadModel } from "./api.ts";
import { applyPose, bindSkeleton, type BoundSkeleton } from "./bind-bones.ts";
import { h } from "./dom.ts";
import { Viewport } from "./viewport.ts";

let history = new History(newProject());
let commands = new Commands(history, projectCommands);
/** The document as last saved or opened — "unsaved" is any other. */
let savedDoc = history.doc;
let bound: BoundSkeleton | null = null;
let shownModel: string | null = null;

const status = h("p", { class: "status", role: "status" });
const say = (text: string, error = false): void => {
  status.textContent = text;
  status.classList.toggle("error", error);
};
const fail = (error: unknown): void => say(error instanceof Error ? error.message : String(error), true);

const fileInput = h("input", { type: "file", accept: ".glb", hidden: true });
const projectName = h("input", { type: "text", placeholder: "project name", "aria-label": "Project name" });
const projectList = h("select", { "aria-label": "Open a saved project" });
const undoButton = h("button", { type: "button", click: () => step("undo") }, "Undo");
const redoButton = h("button", { type: "button", click: () => step("redo") }, "Redo");
const resetJointButton = h("button", { type: "button", click: () => resetJoint() }, "Reset joint");
const jointList = h("ul", { class: "joints", "aria-label": "Joints" });
const jointInfo = h("p", { class: "info" });
const unsaved = h("span", { class: "unsaved" });

const viewHost = h("main", { class: "view" });
const viewport = new Viewport(viewHost, {
  onPick: (joint) => pick(joint),
  onRotated: (joint, rotation) => run("pose.rotate", { joint, rotation }),
});

document.body.append(
  h(
    "aside",
    { class: "panel" },
    h("h1", {}, "Animation tool"),
    h(
      "section",
      {},
      h("h2", {}, "File ", unsaved),
      h("button", { type: "button", click: () => fileInput.click() }, "Open model (.glb)…"),
      fileInput,
      h("div", { class: "row" }, projectName, h("button", { type: "button", click: () => void save() }, "Save")),
      h("div", { class: "row" }, projectList, h("button", { type: "button", click: () => void open() }, "Open")),
    ),
    h(
      "section",
      {},
      h("h2", {}, "Edit"),
      h(
        "div",
        { class: "row" },
        undoButton,
        redoButton,
        h("button", { type: "button", click: () => run("pose.reset") }, "Reset pose"),
      ),
    ),
    h("section", { class: "grow" }, h("h2", {}, "Joints"), jointList, jointInfo, resetJointButton),
    status,
  ),
  viewHost,
);

function project(): Project {
  return readProject(history.doc);
}

/** Runs a command; a refusal changes nothing and is said in the panel. */
function run(name: string, args: Parameters<Commands["run"]>[1] = null): void {
  try {
    commands.run(name, args);
    say("");
  } catch (error) {
    fail(error);
  }
  draw();
}

function step(direction: "undo" | "redo"): void {
  const done = direction === "undo" ? history.undo() : history.redo();
  if (!done) say(`nothing to ${direction}`);
  draw();
}

function pick(joint: string | null): void {
  viewport.pick(joint);
  draw();
}

function resetJoint(): void {
  if (viewport.picked) run("pose.reset-joint", { joint: viewport.picked });
}

/** Everything on screen, from the project. */
function draw(): void {
  const current = project();
  if (bound) applyPose(bound, current);
  undoButton.disabled = !history.canUndo;
  redoButton.disabled = !history.canRedo;
  unsaved.textContent = history.doc === savedDoc ? "" : "· unsaved";

  const picked = viewport.picked;
  jointList.replaceChildren(
    ...(current.skeleton?.joints ?? []).map((joint) => {
      const depth = depthOf(current, joint.parent);
      const posed = joint.name in current.pose.rotations;
      const item = h(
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
        ),
      );
      return item;
    }),
  );
  resetJointButton.disabled = picked === null || !(picked in current.pose.rotations);
  const rotation = picked === null ? undefined : current.pose.rotations[picked];
  if (picked === null) jointInfo.textContent = current.skeleton ? "Click a joint dot or name to pick it." : "";
  else if (!rotation) jointInfo.textContent = `${picked}: at rest`;
  else {
    const [x, y, z] = toScaledAngleAxis(rotation);
    const degrees = (Math.hypot(x, y, z) * 180) / Math.PI;
    jointInfo.textContent = `${picked}: turned ${degrees.toFixed(1)}° from no rotation`;
  }
}

function depthOf(current: Project, parent: number): number {
  let depth = 0;
  for (let p = parent; p >= 0; p = current.skeleton?.joints[p]?.parent ?? -1) depth += 1;
  return depth;
}

const loader = new GLTFLoader();

/** Loads `name` from the data folder into the view and returns its skeleton, read from the file by core and bound to
 * the bones three.js built from the same bytes. */
async function showModel(name: string): Promise<BoundSkeleton> {
  const bytes = await loadModel(name);
  const skeleton = skeletonFromGltf(readGlb(new Uint8Array(bytes)).json);
  const gltf = await loader.parseAsync(bytes, "");
  const next = bindSkeleton(skeleton, gltf.scene, gltf.parser.associations);
  viewport.show(gltf.scene, next.bones);
  bound = next;
  shownModel = name;
  return next;
}

fileInput.addEventListener("change", () => {
  const file = fileInput.files?.[0];
  fileInput.value = "";
  if (!file) return;
  void (async () => {
    try {
      say(`opening ${file.name}…`);
      const name = await uploadModel(file);
      const next = await showModel(name);
      run("model.open", { model: name, skeleton: next.skeleton });
      say(`${name}: ${next.skeleton.joints.length} joints`);
    } catch (error) {
      fail(error);
    }
  })();
});

async function save(): Promise<void> {
  const name = projectName.value.trim();
  if (!name) {
    say("give the project a name first", true);
    return;
  }
  try {
    const doc = history.doc;
    await saveProject(name, project());
    savedDoc = doc;
    say(`saved "${name}"`);
    await refreshList();
  } catch (error) {
    fail(error);
  }
  draw();
}

async function open(): Promise<void> {
  const name = projectList.value;
  if (!name) return;
  try {
    const opened = await loadProject(name);
    history = new History(opened);
    commands = new Commands(history, projectCommands);
    savedDoc = history.doc;
    projectName.value = name;
    viewport.pick(null);
    if (opened.model && opened.model !== shownModel) {
      const next = await showModel(opened.model);
      const changed = skeletonChanges(opened.skeleton, next.skeleton);
      if (changed.length > 0)
        say(`opened "${name}" — the model file no longer matches the project: ${changed.join(", ")}`, true);
      else say(`opened "${name}"`);
    } else {
      if (!opened.model) {
        viewport.clear();
        bound = null;
        shownModel = null;
      }
      say(`opened "${name}"`);
    }
  } catch (error) {
    fail(error);
  }
  draw();
}

/** The project's joints the model file now has under another name or not at all, by node. */
function skeletonChanges(saved: Skeleton | null, file: Skeleton): string[] {
  const inFile = new Map(file.joints.map((j) => [j.node, j.name]));
  return (saved?.joints ?? []).filter((j) => inFile.get(j.node) !== j.name).map((j) => `${j.name} (node ${j.node})`);
}

async function refreshList(): Promise<void> {
  const names = await listProjects();
  const current = projectList.value;
  projectList.replaceChildren(
    h("option", { value: "" }, names.length ? "saved projects…" : "no saved projects"),
    ...names.map((n) => h("option", { value: n }, n)),
  );
  if (names.includes(current)) projectList.value = current;
}

window.addEventListener("keydown", (event) => {
  if (event.target instanceof HTMLInputElement) return;
  const mod = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();
  if (mod && key === "z") {
    event.preventDefault();
    step(event.shiftKey ? "redo" : "undo");
  } else if (mod && key === "y") {
    event.preventDefault();
    step("redo");
  } else if (event.key === "Escape") pick(null);
});

draw();
refreshList().catch(fail);
viewport.start().catch((error: unknown) => fail(new Error(`The 3D view could not start: ${String(error)}`)));
