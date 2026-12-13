// The project file: what one session of work holds and saves — what it animates (a model file in the data folder, or
// a character package: a body and the pieces it can wear), that body's skeleton as read when it was opened, what the
// character wears and its face shapes, the clip being made with the frame being looked at, and the pose being edited.
// Plain JSON, versioned, so a later version reads an older file by name rather than by guess. Families arrive with
// their step (docs/DESIGN.md §3, §6).
import type { CommandSpec, Json } from "@anim/commands";
import { PACKAGE_NAME, type Catalogue } from "./character.ts";
import {
  CLIP_RATE,
  clipProblems,
  evaluateClip,
  valueToKey,
  withKey,
  type Clip,
  type Key,
  type Layer,
  type Track,
  type Tracks,
} from "./clip.ts";
import { findMirror, mirrorPose } from "./mirror.ts";
import { editPose, type PoseEdit } from "./reach.ts";
import { angleBetween, quatNormalize, type Quat, type Vec3 } from "./rotation.ts";
import { skeletonProblems, type Joint, type Skeleton, type Transform } from "./skeleton.ts";

export const PROJECT_FORMAT = "animation-tool/project";
/** 5: layers over the clip's base, and the layer keys go into. */
export const PROJECT_VERSION = 5;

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
  /** The pose being edited: what the view shows, keyed into the clip by `key.pose`. Moving to another frame puts the
   * clip's values there in place of the tracked joints'; a joint without keys keeps its pose (as in Blender). */
  readonly pose: {
    readonly rotations: { readonly [joint: string]: Quat };
    readonly translations: { readonly [joint: string]: Vec3 };
  };
  readonly clip: Clip | null;
  /** The frame being looked at, 0 to the clip's length; 0 with no clip. */
  readonly frame: number;
  /** The layer keys go into, by its place in the clip's list; null: the base. */
  readonly layer: number | null;
};

export function newProject(): Project {
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    model: null,
    character: null,
    skeleton: null,
    pose: { rotations: {}, translations: {} },
    clip: null,
    frame: 0,
    layer: null,
  };
}

const REST_POSE = { rotations: {}, translations: {} };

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

function readKeys<T>(value: unknown, what: string, read: (v: unknown) => T | null): Key<T>[] {
  if (!Array.isArray(value)) throw new Error(`${what} is not a list of keys`);
  return value.map((k: unknown) => {
    const v = isRecord(k) ? read(k["value"]) : null;
    if (!isRecord(k) || typeof k["frame"] !== "number" || v === null)
      throw new Error(`${what} has a key of the wrong shape`);
    return { frame: k["frame"], value: v };
  });
}

function readRotation(v: unknown): Quat | null {
  return isNumbers(v, 4) ? quatNormalize(v) : null;
}

function readTranslation(v: unknown): Vec3 | null {
  return isVec3(v) ? [v[0], v[1], v[2]] : null;
}

function readTracks(value: unknown, skeleton: Skeleton | null, where: string): Tracks {
  if (!isRecord(value)) throw new Error(`the tracks${where} are not an object`);
  const tracks: { [joint: string]: Track } = {};
  for (const [joint, track] of Object.entries(value)) {
    if (!skeleton?.joints.some((j) => j.name === joint))
      throw new Error(`the clip${where} names "${joint}", not in the skeleton`);
    if (!isRecord(track)) throw new Error(`the track for "${joint}"${where} is not an object`);
    const rotation =
      track["rotation"] === undefined
        ? undefined
        : readKeys(track["rotation"], `${joint}'s rotation${where}`, readRotation);
    const translation =
      track["translation"] === undefined
        ? undefined
        : readKeys(track["translation"], `${joint}'s translation${where}`, readTranslation);
    tracks[joint] = { ...(rotation ? { rotation } : {}), ...(translation ? { translation } : {}) };
  }
  return tracks;
}

function readLayer(value: unknown, skeleton: Skeleton | null): Layer {
  if (!isRecord(value) || typeof value["name"] !== "string" || typeof value["weight"] !== "number")
    throw new Error("a layer needs a name, a weight and tracks");
  const { name, weight } = value;
  return { name, weight, tracks: readTracks(value["tracks"], skeleton, ` in layer "${name}"`) };
}

/** A clip read from JSON, checked whole against `skeleton`; throws with every problem found. */
export function readClip(value: unknown, skeleton: Skeleton | null): Clip {
  if (!isRecord(value) || !Array.isArray(value["layers"]))
    throw new Error("a clip needs frames, loop, tracks and layers");
  const { frames, loop } = value;
  if (typeof frames !== "number" || typeof loop !== "boolean") throw new Error("a clip needs frames and loop");
  const tracks = readTracks(value["tracks"], skeleton, "");
  const layers = value["layers"].map((l: unknown) => readLayer(l, skeleton));
  const src = value["source"];
  let source: Clip["source"];
  if (src !== undefined) {
    if (
      !isRecord(src) ||
      typeof src["file"] !== "string" ||
      typeof src["clip"] !== "string" ||
      typeof src["licence"] !== "string"
    )
      throw new Error("the clip's source needs file, clip and licence");
    source = { file: src["file"], clip: src["clip"], licence: src["licence"] };
  }
  const clip: Clip = source ? { frames, loop, tracks, layers, source } : { frames, loop, tracks, layers };
  const problems = clipProblems(clip);
  if (problems.length > 0) throw new Error(problems.join("; "));
  return clip;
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
  if (!isRecord(pose) || !isRecord(pose["rotations"]) || !isRecord(pose["translations"]))
    throw new Error("the project has no pose");
  const known = (joint: string) => {
    if (!skeleton?.joints.some((j) => j.name === joint))
      throw new Error(`the pose names "${joint}", not in the skeleton`);
  };
  const rotations: { [joint: string]: Quat } = {};
  for (const [joint, q] of Object.entries(pose["rotations"])) {
    const unit = readRotation(q);
    if (!unit) throw new Error(`the pose's rotation for "${joint}" is not a rotation`);
    known(joint);
    rotations[joint] = unit;
  }
  const translations: { [joint: string]: Vec3 } = {};
  for (const [joint, p] of Object.entries(pose["translations"])) {
    const t = readTranslation(p);
    if (!t) throw new Error(`the pose's translation for "${joint}" is not three numbers`);
    known(joint);
    translations[joint] = t;
  }
  const clip = value["clip"] === null ? null : readClip(value["clip"], skeleton);
  const frame = value["frame"];
  if (typeof frame !== "number" || !Number.isInteger(frame) || frame < 0 || frame > (clip?.frames ?? 0))
    throw new Error("the project's frame is not a frame of its clip");
  const layer = value["layer"];
  if (
    layer !== null &&
    !(typeof layer === "number" && Number.isInteger(layer) && layer >= 0 && layer < (clip?.layers.length ?? 0))
  )
    throw new Error("the project's layer is not one of its clip's layers");
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    model,
    character,
    skeleton,
    pose: { rotations, translations },
    clip,
    frame,
    layer,
  };
}

function currentClip(doc: Json): { project: Project; clip: Clip } {
  const project = readProject(doc);
  if (!project.clip) throw new Error("no clip is open");
  return { project, clip: project.clip };
}

/** The pose at `frame`: the clip's values — base and layers — for the joints it moves, over `pose` for the rest. */
function poseAt(clip: Clip, skeleton: Skeleton, frame: number, pose: Project["pose"]): Project["pose"] {
  const shown = evaluateClip(clip, skeleton, frame);
  return {
    rotations: { ...pose.rotations, ...shown.rotations },
    translations: { ...pose.translations, ...shown.translations },
  };
}

/** The tracks keys go into: the selected layer's, or the base's. */
function target(project: Project, clip: Clip): { tracks: Tracks; path: (string | number)[] } {
  if (project.layer === null) return { tracks: clip.tracks, path: ["clip", "tracks"] };
  const layer = clip.layers[project.layer];
  if (!layer) throw new Error("the selected layer is not in the clip");
  return { tracks: layer.tracks, path: ["clip", "layers", project.layer, "tracks"] };
}

/** Which layer of the clip `args.layer` names, by place or name. */
function layerOf(clip: Clip, args: { readonly [key: string]: unknown }, command: string): number {
  const named = args["layer"];
  const i =
    typeof named === "number" ? named : typeof named === "string" ? clip.layers.findIndex((l) => l.name === named) : -1;
  if (!Number.isInteger(i) || i < 0 || i >= clip.layers.length)
    throw new Error(`${command}: no layer ${String(named)}`);
  return i;
}

function currentSkeleton(doc: Json): Skeleton {
  const project = readProject(doc);
  if (!project.skeleton) throw new Error("no model is open");
  return project.skeleton;
}

/** The project's pose after `edit`, with the pins and mirror `args` ask for. */
function editedPose(doc: Json, edit: PoseEdit, args: { readonly [key: string]: unknown }, command: string) {
  const pinned = args["pinned"] ?? [];
  const mirror = args["mirror"] ?? false;
  if (!Array.isArray(pinned) || !pinned.every((p) => typeof p === "string"))
    throw new Error(`${command}'s pinned is not a list of joint names`);
  if (typeof mirror !== "boolean") throw new Error(`${command}'s mirror is not true or false`);
  const project = readProject(doc);
  const pose = editPose(currentSkeleton(doc), project.pose, edit, { pinned, mirror });
  return [{ path: ["pose"], value: pose }];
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
        { path: ["pose"], value: REST_POSE },
        { path: ["clip"], value: null },
        { path: ["frame"], value: 0 },
        { path: ["layer"], value: null },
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
        { path: ["pose"], value: REST_POSE },
        { path: ["clip"], value: null },
        { path: ["frame"], value: 0 },
        { path: ["layer"], value: null },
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
    summary:
      "Set one joint's local rotation (x, y, z, w) in the pose; pinned joints stay where they are, and mirror: true gives the partner the same change reflected.",
    run: (doc, args) => {
      if (!isRecord(args) || typeof args["joint"] !== "string")
        throw new Error("pose.rotate needs { joint, rotation, pinned?, mirror? }");
      const rotation = isNumbers(args["rotation"], 4) ? quatNormalize(args["rotation"]) : null;
      if (!rotation) throw new Error("pose.rotate's rotation is not four numbers with a length");
      return editedPose(doc, { joint: args["joint"], rotation }, args, "pose.rotate");
    },
  },
  {
    name: "pose.reach",
    summary:
      "Bring a joint to a point (x, y, z, metres in the model's space): the two joints above it bend, as little as they can, and it keeps the way it faces; a joint with fewer than two above it (the hips) moves itself. Pinned joints stay where they are; mirror: true gives the other side the same change reflected.",
    run: (doc, args) => {
      if (!isRecord(args) || typeof args["joint"] !== "string")
        throw new Error("pose.reach needs { joint, to, pinned?, mirror? }");
      const to = readTranslation(args["to"]);
      if (!to) throw new Error("pose.reach's to is not three numbers");
      return editedPose(doc, { joint: args["joint"], to }, args, "pose.reach");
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
      return [{ path: ["pose"], value: REST_POSE }];
    },
  },
  {
    name: "pose.move",
    summary: "Set the position (x, y, z, metres in its parent's space) of a joint that travels, such as the hips.",
    run: (doc, args) => {
      if (!isRecord(args) || typeof args["joint"] !== "string")
        throw new Error("pose.move needs { joint, translation }");
      const joint = args["joint"];
      if (!currentSkeleton(doc).joints.some((j) => j.name === joint)) throw new Error(`no joint "${joint}"`);
      const translation = readTranslation(args["translation"]);
      if (!translation) throw new Error("pose.move's translation is not three numbers");
      return [{ path: ["pose", "translations", joint], value: translation }];
    },
  },
  {
    name: "pose.mirror",
    summary:
      'Mirror the pose across the body\'s middle: "flip" swaps the sides; "left-to-right" or "right-to-left" copies one side onto the other.',
    run: (doc, args) => {
      const mode = isRecord(args) ? args["mode"] : undefined;
      if (mode !== "flip" && mode !== "left-to-right" && mode !== "right-to-left")
        throw new Error('pose.mirror needs { mode: "flip" | "left-to-right" | "right-to-left" }');
      const project = readProject(doc);
      const skeleton = currentSkeleton(doc);
      return [{ path: ["pose"], value: mirrorPose(skeleton, findMirror(skeleton), project.pose, mode) }];
    },
  },
  {
    name: "clip.new",
    summary: `Start a clip of a length in frames (${CLIP_RATE} a second), looping or not; it replaces the clip open, at frame 0.`,
    run: (doc, args) => {
      currentSkeleton(doc);
      if (!isRecord(args)) throw new Error("clip.new needs { frames, loop }");
      const clip = readClip({ frames: args["frames"], loop: args["loop"], tracks: {}, layers: [] }, null);
      return [
        { path: ["clip"], value: clip },
        { path: ["frame"], value: 0 },
        { path: ["layer"], value: null },
      ];
    },
  },
  {
    name: "clip.set",
    summary: "Change the clip's length in frames or whether it loops; refused when keys would fall outside it.",
    run: (doc, args) => {
      if (!isRecord(args)) throw new Error("clip.set needs { frames?, loop? }");
      const { project, clip } = currentClip(doc);
      const frames = args["frames"] ?? clip.frames;
      const loop = args["loop"] ?? clip.loop;
      if (frames === clip.frames && loop === clip.loop) throw new Error("the clip already has that length and loop");
      const changed = readClip({ ...clip, frames, loop }, project.skeleton);
      return [
        { path: ["clip", "frames"], value: changed.frames },
        { path: ["clip", "loop"], value: changed.loop },
        { path: ["frame"], value: Math.min(project.frame, changed.frames) },
      ];
    },
  },
  {
    name: "frame.set",
    summary: "Look at another frame: its keyed joints take the clip's values there; unkeyed joints keep their pose.",
    run: (doc, args) => {
      if (!isRecord(args)) throw new Error("frame.set needs { frame }");
      const { project, clip } = currentClip(doc);
      const frame = args["frame"];
      if (typeof frame !== "number" || !Number.isInteger(frame) || frame < 0 || frame > clip.frames)
        throw new Error(`frame.set's frame is not a whole frame from 0 to ${clip.frames}`);
      if (frame === project.frame) throw new Error(`already at frame ${frame}`);
      return [
        { path: ["frame"], value: frame },
        { path: ["pose"], value: poseAt(clip, currentSkeleton(doc), frame, project.pose) },
      ];
    },
  },
  {
    name: "key.pose",
    summary:
      "Key the pose at the current frame into the selected layer or the base, so the clip shows it there: the joints named (default: in the base, every joint posed or keyed; in a layer, every joint keyed in it or posed away from what the clip shows), their rotation and, where they travel, their position.",
    run: (doc, args) => {
      if (!isRecord(args)) throw new Error("key.pose needs { joints? }");
      const { project, clip } = currentClip(doc);
      const skeleton = currentSkeleton(doc);
      const { rotations, translations } = project.pose;
      const into = target(project, clip);
      // A key is the change that makes the clip show the pose; at a lower weight it would show only part of it.
      if (project.layer !== null && clip.layers[project.layer]?.weight !== 1)
        throw new Error("keys go into a layer at weight 1 only: set its weight to 1 first");
      const named = args["joints"];
      if (named !== undefined && !(Array.isArray(named) && named.every((j) => typeof j === "string")))
        throw new Error("key.pose's joints is not a list of joint names");
      const frame = clip.loop && project.frame === clip.frames ? 0 : project.frame; // a loop's end is its start
      const shown = evaluateClip(clip, skeleton, frame);
      const posedAway = (j: (typeof skeleton.joints)[number]) => {
        const turn = angleBetween(rotations[j.name] ?? j.restRotation, shown.rotations[j.name] ?? j.restRotation);
        const a = translations[j.name] ?? j.restTranslation;
        const b = shown.translations[j.name] ?? j.restTranslation;
        return turn > 1e-9 || Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > 1e-9;
      };
      const joints =
        named ??
        (project.layer === null
          ? [...new Set([...Object.keys(rotations), ...Object.keys(translations), ...Object.keys(clip.tracks)])]
          : [...new Set([...Object.keys(into.tracks), ...skeleton.joints.filter(posedAway).map((j) => j.name)])]);
      if (joints.length === 0)
        throw new Error(
          project.layer === null
            ? "nothing is posed or keyed: there is no pose to key"
            : "nothing is posed away from the clip here and the layer has no keys: there is no change to key",
        );
      const changes = [];
      for (const joint of joints) {
        const j = skeleton.joints.find((x) => x.name === joint);
        if (!j) throw new Error(`no joint "${joint}"`);
        const track = into.tracks[joint] ?? {};
        const value = valueToKey(
          clip,
          skeleton,
          project.layer,
          joint,
          frame,
          rotations[joint] ?? j.restRotation,
          translations[joint] ?? j.restTranslation,
        );
        const rotation = withKey(track.rotation ?? [], frame, value.rotation);
        const moves = translations[joint] !== undefined || track.translation !== undefined;
        const translation = moves ? withKey(track.translation ?? [], frame, value.translation) : undefined;
        changes.push({ path: [...into.path, joint], value: translation ? { rotation, translation } : { rotation } });
      }
      return changes;
    },
  },
  {
    name: "key.delete",
    summary:
      "Remove a joint's keys at a frame (default: the current one) from the selected layer or the base; a track left with no keys goes.",
    run: (doc, args) => {
      if (!isRecord(args) || typeof args["joint"] !== "string") throw new Error("key.delete needs { joint, frame? }");
      const { project, clip } = currentClip(doc);
      const into = target(project, clip);
      const joint = args["joint"];
      const frame = args["frame"] ?? project.frame;
      if (typeof frame !== "number") throw new Error("key.delete's frame is not a number");
      const track = into.tracks[joint];
      const keep = <T>(keys: readonly Key<T>[] | undefined) => keys?.filter((k) => k.frame !== frame);
      const rotation = keep(track?.rotation);
      const translation = keep(track?.translation);
      if (!track || (rotation?.length === track.rotation?.length && translation?.length === track.translation?.length))
        throw new Error(`"${joint}" has no key at frame ${frame}`);
      const left = {
        ...(rotation?.length ? { rotation } : {}),
        ...(translation?.length ? { translation } : {}),
      };
      return [{ path: [...into.path, joint], value: Object.keys(left).length ? left : undefined }];
    },
  },
  {
    name: "layer.add",
    summary: "Add a layer over the clip, at weight 1 and empty, named as given; new keys go into it.",
    run: (doc, args) => {
      if (!isRecord(args) || typeof args["name"] !== "string") throw new Error("layer.add needs { name }");
      const { clip } = currentClip(doc);
      const name = args["name"].trim();
      if (name === "") throw new Error("a layer needs a name");
      if (clip.layers.some((l) => l.name === name)) throw new Error(`there is a layer "${name}" already`);
      const layer: Layer = { name, weight: 1, tracks: {} };
      return [
        { path: ["clip", "layers", clip.layers.length], value: layer },
        { path: ["layer"], value: clip.layers.length },
      ];
    },
  },
  {
    name: "layer.select",
    summary: "Choose where keys go: a layer, by its place or name, or the base (layer null).",
    run: (doc, args) => {
      if (!isRecord(args) || !("layer" in args)) throw new Error("layer.select needs { layer } (null: the base)");
      const { project, clip } = currentClip(doc);
      const layer = args["layer"] === null ? null : layerOf(clip, args, "layer.select");
      if (layer === project.layer) throw new Error("keys already go there");
      return [{ path: ["layer"], value: layer }];
    },
  },
  {
    name: "layer.set",
    summary: "Rename a layer or set its weight, 0 to 1 (how much of it plays); the view shows the result.",
    run: (doc, args) => {
      if (!isRecord(args)) throw new Error("layer.set needs { layer, name?, weight? }");
      const { project, clip } = currentClip(doc);
      const i = layerOf(clip, args, "layer.set");
      const old = clip.layers[i];
      if (!old) throw new Error("layer.set: no such layer");
      const name = args["name"] ?? old.name;
      const weight = args["weight"] ?? old.weight;
      if (typeof name !== "string" || typeof weight !== "number")
        throw new Error("layer.set's name or weight has the wrong type");
      if (name.trim() === old.name && weight === old.weight)
        throw new Error("the layer already has that name and weight");
      const layers = clip.layers.map((l, k) => (k === i ? { ...l, name: name.trim(), weight } : l));
      const changed = readClip({ ...clip, layers }, project.skeleton);
      const skeleton = currentSkeleton(doc);
      return [
        { path: ["clip", "layers", i], value: changed.layers[i] ?? null },
        { path: ["pose"], value: poseAt(changed, skeleton, project.frame, project.pose) },
      ];
    },
  },
  {
    name: "layer.remove",
    summary:
      "Remove a layer and its keys; joints only it moved go back to rest, and keys go into the base if they went into it.",
    run: (doc, args) => {
      if (!isRecord(args)) throw new Error("layer.remove needs { layer }");
      const { project, clip } = currentClip(doc);
      const skeleton = currentSkeleton(doc);
      const i = layerOf(clip, args, "layer.remove");
      const layers = clip.layers.filter((_, k) => k !== i);
      const changed: Clip = { ...clip, layers };
      const stillMoved = new Set([clip.tracks, ...layers.map((l) => l.tracks)].flatMap((t) => Object.keys(t)));
      const onlyIt = new Set(Object.keys(clip.layers[i]?.tracks ?? {}).filter((j) => !stillMoved.has(j)));
      const rotations = Object.fromEntries(Object.entries(project.pose.rotations).filter(([j]) => !onlyIt.has(j)));
      const translations = Object.fromEntries(
        Object.entries(project.pose.translations).filter(([j]) => !onlyIt.has(j)),
      );
      const selected =
        project.layer === null || project.layer === i ? null : project.layer > i ? project.layer - 1 : project.layer;
      return [
        { path: ["clip", "layers"], value: layers },
        { path: ["layer"], value: selected },
        { path: ["pose"], value: poseAt(changed, skeleton, project.frame, { rotations, translations }) },
      ];
    },
  },
];
