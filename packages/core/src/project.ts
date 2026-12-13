// The project file: what one session of work holds and saves — what it animates (a model file in the data folder, or
// a character package: a body and the pieces it can wear), that body's skeleton as read when it was opened, what the
// character wears and its face shapes, and the pose being edited. Plain JSON, versioned, so a later version reads an
// older file by name rather than by guess. Clips, layers and families arrive with their steps (docs/DESIGN.md §3, §6).
import type { CommandSpec, Json } from "@anim/commands";
import { PACKAGE_NAME, type Catalogue } from "./character.ts";
import { quatNormalize, type Quat, type Vec3 } from "./rotation.ts";
import { skeletonProblems, type Joint, type Skeleton, type Transform } from "./skeleton.ts";

export const PROJECT_FORMAT = "animation-tool/project";
/** 3: a project may animate a character package (what it wears, its face shapes) instead of a model file. */
export const PROJECT_VERSION = 3;

/** A character opened from a package: its catalogue, the piece worn in each slot, and each face shape's weight. */
export type Character = {
  readonly package: string;
  readonly catalogue: Catalogue;
  /** Slot → piece; a slot with nothing worn has no key. */
  readonly worn: { readonly [slot: string]: string };
  /** Shape → weight in (0, 1]; a shape at 0 has no key. */
  readonly shapes: { readonly [shape: string]: number };
};

export type Project = {
  readonly format: typeof PROJECT_FORMAT;
  readonly version: typeof PROJECT_VERSION;
  /** A model file — null when nothing is open or a character is. */
  readonly model: string | null;
  /** A character package — null when nothing is open or a model is. */
  readonly character: Character | null;
  readonly skeleton: Skeleton | null;
  readonly pose: { readonly rotations: { readonly [joint: string]: Quat } };
};

export function newProject(): Project {
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    model: null,
    character: null,
    skeleton: null,
    pose: { rotations: {} },
  };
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

function readCatalogue(value: unknown): Catalogue {
  if (!isRecord(value) || !isRecord(value["pieces"]) || !Array.isArray(value["shapes"]))
    throw new Error("a character's catalogue needs pieces and shapes");
  const pieces: { [piece: string]: { slot: string } } = {};
  for (const [piece, entry] of Object.entries(value["pieces"])) {
    const slot = isRecord(entry) ? entry["slot"] : undefined;
    if (!PACKAGE_NAME.test(piece) || typeof slot !== "string" || !PACKAGE_NAME.test(slot))
      throw new Error(`the catalogue's piece "${piece}" has no slot`);
    pieces[piece] = { slot };
  }
  const shapes = value["shapes"].map((s: unknown) => {
    if (typeof s !== "string" || !PACKAGE_NAME.test(s)) throw new Error("a catalogue shape is not a name");
    return s;
  });
  if (new Set(shapes).size !== shapes.length) throw new Error("the catalogue names a shape twice");
  return { pieces, shapes };
}

function isWeight(value: unknown): value is number {
  return typeof value === "number" && value > 0 && value <= 1;
}

function readCharacter(value: unknown): Character {
  if (!isRecord(value)) throw new Error("the project's character is not an object");
  const name = value["package"];
  if (typeof name !== "string" || !PACKAGE_NAME.test(name)) throw new Error("the character names no package");
  const catalogue = readCatalogue(value["catalogue"]);
  const worn = value["worn"];
  const shapes = value["shapes"];
  if (!isRecord(worn) || !isRecord(shapes)) throw new Error("the character has no worn pieces or shapes");
  const wornChecked: { [slot: string]: string } = {};
  for (const [slot, piece] of Object.entries(worn)) {
    if (typeof piece !== "string" || catalogue.pieces[piece]?.slot !== slot)
      throw new Error(`the character wears "${String(piece)}" in slot "${slot}", which its catalogue doesn't allow`);
    wornChecked[slot] = piece;
  }
  const shapesChecked: { [shape: string]: number } = {};
  for (const [shape, weight] of Object.entries(shapes)) {
    if (!catalogue.shapes.includes(shape) || !isWeight(weight))
      throw new Error(`the character's shape "${shape}" is not in its catalogue with a weight in (0, 1]`);
    shapesChecked[shape] = weight;
  }
  return { package: name, catalogue, worn: wornChecked, shapes: shapesChecked };
}

/** A project read from a saved file, checked whole; throws saying what is wrong. */
export function readProject(value: unknown): Project {
  if (!isRecord(value) || value["format"] !== PROJECT_FORMAT) throw new Error("not an animation-tool project file");
  if (value["version"] !== PROJECT_VERSION)
    throw new Error(`project version ${String(value["version"])} — this tool reads version ${PROJECT_VERSION}`);
  const model = value["model"];
  if (model !== null && typeof model !== "string") throw new Error("the project's model is not a file name");
  const character = value["character"] === null ? null : readCharacter(value["character"]);
  if (model !== null && character !== null) throw new Error("a project opens a model or a character, not both");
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
  return { format: PROJECT_FORMAT, version: PROJECT_VERSION, model, character, skeleton, pose: { rotations } };
}

function currentSkeleton(doc: Json): Skeleton {
  const project = readProject(doc);
  if (!project.skeleton) throw new Error("no model is open");
  return project.skeleton;
}

function currentCharacter(doc: Json): Character {
  const character = readProject(doc).character;
  if (!character) throw new Error("no character is open");
  return character;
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
        { path: ["character"], value: null },
        { path: ["skeleton"], value: skeleton },
        { path: ["pose"], value: { rotations: {} } },
      ];
    },
  },
  {
    name: "character.open",
    summary:
      "Use a character package (its catalogue and its body's skeleton), wearing nothing, face at rest, pose at rest.",
    run: (_doc, args) => {
      if (!isRecord(args)) throw new Error("character.open needs { package, catalogue, skeleton }");
      const character = readCharacter({ package: args["package"], catalogue: args["catalogue"], worn: {}, shapes: {} });
      const skeleton = readSkeleton(args["skeleton"]);
      return [
        { path: ["model"], value: null },
        { path: ["character"], value: character },
        { path: ["skeleton"], value: skeleton },
        { path: ["pose"], value: { rotations: {} } },
      ];
    },
  },
  {
    name: "piece.wear",
    summary: "Wear a piece of the character's package, replacing whatever its slot held.",
    run: (doc, args) => {
      if (!isRecord(args) || typeof args["piece"] !== "string") throw new Error("piece.wear needs { piece }");
      const piece = args["piece"];
      const character = currentCharacter(doc);
      const entry = character.catalogue.pieces[piece];
      if (!entry) throw new Error(`the package has no piece "${piece}"`);
      // An edit that changes nothing would still be an undo step: refused instead.
      if (character.worn[entry.slot] === piece) throw new Error(`"${piece}" is already worn`);
      return [{ path: ["character", "worn", entry.slot], value: piece }];
    },
  },
  {
    name: "piece.remove",
    summary: "Take off whatever is worn in a slot.",
    run: (doc, args) => {
      if (!isRecord(args) || typeof args["slot"] !== "string") throw new Error("piece.remove needs { slot }");
      const slot = args["slot"];
      if (currentCharacter(doc).worn[slot] === undefined) throw new Error(`nothing is worn in slot "${slot}"`);
      return [{ path: ["character", "worn", slot], value: undefined }];
    },
  },
  {
    name: "shape.set",
    summary: "Set a face shape's weight, 0 to 1 (0 is rest).",
    run: (doc, args) => {
      if (!isRecord(args) || typeof args["shape"] !== "string") throw new Error("shape.set needs { shape, weight }");
      const shape = args["shape"];
      const weight = args["weight"];
      const character = currentCharacter(doc);
      if (!character.catalogue.shapes.includes(shape)) throw new Error(`the character has no shape "${shape}"`);
      if (typeof weight !== "number" || !(weight >= 0 && weight <= 1))
        throw new Error("shape.set's weight is not a number from 0 to 1");
      if ((character.shapes[shape] ?? 0) === weight) throw new Error(`"${shape}" is already at ${weight}`);
      return [{ path: ["character", "shapes", shape], value: weight === 0 ? undefined : weight }];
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
