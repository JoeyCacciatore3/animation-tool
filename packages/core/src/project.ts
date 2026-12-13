// The project file: what one session of work holds and saves — the model it animates (a file name in the data
// folder), that model's skeleton as read when it was opened, and the pose being edited. Plain JSON, versioned, so a
// later version reads an older file by name rather than by guess. Clips, layers and families arrive with their steps
// (docs/DESIGN.md §3, §6).
import type { CommandSpec, Json } from "@anim/commands";
import { quatNormalize, type Quat, type Vec3 } from "./rotation.ts";
import { skeletonProblems, type Joint, type Skeleton, type Transform } from "./skeleton.ts";

export const PROJECT_FORMAT = "animation-tool/project";
/** 2: each joint carries its model node and the transform of the nodes between it and its parent joint. */
export const PROJECT_VERSION = 2;

export type Project = {
  readonly format: typeof PROJECT_FORMAT;
  readonly version: typeof PROJECT_VERSION;
  readonly model: string | null;
  readonly skeleton: Skeleton | null;
  readonly pose: { readonly rotations: { readonly [joint: string]: Quat } };
};

export function newProject(): Project {
  return { format: PROJECT_FORMAT, version: PROJECT_VERSION, model: null, skeleton: null, pose: { rotations: {} } };
}

function isRecord(value: unknown): value is { readonly [key: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNumbers(value: unknown, length: number): value is number[] {
  return Array.isArray(value) && value.length === length && value.every((n) => Number.isFinite(n));
}

function isVec3(value: unknown): value is Vec3 {
  return isNumbers(value, 3);
}

function isQuatShape(value: unknown): value is Quat {
  return isNumbers(value, 4);
}

function readTransform(value: unknown): Transform | null {
  if (!isRecord(value)) return null;
  const { translation, rotation, scale } = value;
  if (!isVec3(translation) || !isQuatShape(rotation) || !isVec3(scale)) return null;
  return { translation: [...translation], rotation: [...rotation], scale: [...scale] };
}

function readJoint(value: unknown, i: number): Joint {
  if (!isRecord(value)) throw new Error(`joint ${i} is not an object`);
  const { name, node, parent, restTranslation, restRotation, restScale } = value;
  if (typeof name !== "string") throw new Error(`joint ${i} has no name`);
  if (typeof node !== "number") throw new Error(`joint "${name}" has no model node`);
  if (typeof parent !== "number") throw new Error(`joint "${name}" has no parent index`);
  const between = readTransform(value["between"]);
  if (!between) throw new Error(`joint "${name}" has a transform above it of the wrong shape`);
  if (!isVec3(restTranslation) || !isQuatShape(restRotation) || !isVec3(restScale))
    throw new Error(`joint "${name}" has a rest transform of the wrong shape`);
  // Copied, so the skeleton holds only these fields whatever else the JSON carried.
  return {
    name,
    node,
    parent,
    between,
    restTranslation: [...restTranslation],
    restRotation: [...restRotation],
    restScale: [...restScale],
  };
}

/** A skeleton read from JSON (a file or the agent), checked whole; throws with every problem found. */
export function readSkeleton(value: unknown): Skeleton {
  if (!isRecord(value) || !Array.isArray(value["joints"])) throw new Error("a skeleton needs a joints list");
  const skeleton: Skeleton = { joints: value["joints"].map(readJoint) };
  const problems = skeletonProblems(skeleton);
  if (problems.length > 0) throw new Error(problems.join("; "));
  return skeleton;
}

/** A project read from a saved file, checked whole; throws saying what is wrong. */
export function readProject(value: unknown): Project {
  if (!isRecord(value) || value["format"] !== PROJECT_FORMAT) throw new Error("not an animation-tool project file");
  if (value["version"] !== PROJECT_VERSION)
    throw new Error(`project version ${String(value["version"])} — this tool reads version ${PROJECT_VERSION}`);
  const model = value["model"];
  if (model !== null && typeof model !== "string") throw new Error("the project's model is not a file name");
  const skeleton = value["skeleton"] === null ? null : readSkeleton(value["skeleton"]);
  const pose = value["pose"];
  if (!isRecord(pose) || !isRecord(pose["rotations"])) throw new Error("the project has no pose");
  const rotations: { [joint: string]: Quat } = {};
  for (const [joint, q] of Object.entries(pose["rotations"])) {
    const unit = isNumbers(q, 4) ? quatNormalize(q) : null;
    if (!unit) throw new Error(`the pose's rotation for "${joint}" is not a rotation`);
    if (!skeleton?.joints.some((j) => j.name === joint))
      throw new Error(`the pose names "${joint}", not in the skeleton`);
    rotations[joint] = unit;
  }
  return { format: PROJECT_FORMAT, version: PROJECT_VERSION, model, skeleton, pose: { rotations } };
}

function currentSkeleton(doc: Json): Skeleton {
  const project = readProject(doc);
  if (!project.skeleton) throw new Error("no model is open");
  return project.skeleton;
}

/** The commands that edit a project. Each refuses, changing nothing, when its arguments don't fit the project. */
export const projectCommands: readonly CommandSpec[] = [
  {
    name: "model.open",
    summary: "Use a model file and its skeleton; the pose goes back to rest.",
    run: (_doc, args) => {
      if (!isRecord(args) || typeof args["model"] !== "string") throw new Error("model.open needs { model, skeleton }");
      const skeleton = readSkeleton(args["skeleton"]);
      return [
        { path: ["model"], value: args["model"] },
        { path: ["skeleton"], value: skeleton },
        { path: ["pose"], value: { rotations: {} } },
      ];
    },
  },
  {
    name: "pose.rotate",
    summary: "Set one joint's local rotation (x, y, z, w) in the pose.",
    run: (doc, args) => {
      if (!isRecord(args) || typeof args["joint"] !== "string")
        throw new Error("pose.rotate needs { joint, rotation }");
      const joint = args["joint"];
      if (!currentSkeleton(doc).joints.some((j) => j.name === joint)) throw new Error(`no joint "${joint}"`);
      const rotation = isNumbers(args["rotation"], 4) ? quatNormalize(args["rotation"]) : null;
      if (!rotation) throw new Error("pose.rotate's rotation is not four numbers with a length");
      return [{ path: ["pose", "rotations", joint], value: rotation }];
    },
  },
  {
    name: "pose.reset-joint",
    summary: "Put one joint back to its rest rotation.",
    run: (doc, args) => {
      if (!isRecord(args) || typeof args["joint"] !== "string") throw new Error("pose.reset-joint needs { joint }");
      const joint = args["joint"];
      if (!currentSkeleton(doc).joints.some((j) => j.name === joint)) throw new Error(`no joint "${joint}"`);
      return [{ path: ["pose", "rotations", joint], value: undefined }];
    },
  },
  {
    name: "pose.reset",
    summary: "Put every joint back to its rest rotation.",
    run: (doc) => {
      currentSkeleton(doc);
      return [{ path: ["pose", "rotations"], value: {} }];
    },
  },
];
