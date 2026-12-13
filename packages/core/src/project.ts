// The project file: what one session of work holds and saves — what it animates (a model file in the data folder, or
// a character package: a body and the pieces it can wear), that body's skeleton as read when it was opened, what the
// character wears and its face shapes, the clip being made with the frame being looked at, and the pose being edited.
// Plain JSON, versioned, so a later version reads an older file by name rather than by guess. Layers and families
// arrive with their steps (docs/DESIGN.md §3, §6).
import type { CommandSpec, Json } from "@anim/commands";
import { PACKAGE_NAME, type Catalogue } from "./character.ts";
import { CLIP_RATE, clipProblems, sampleClip, withKey, type Clip, type Key, type Track } from "./clip.ts";
import { quatNormalize, type Quat, type Vec3 } from "./rotation.ts";
import { skeletonProblems, type Joint, type Skeleton, type Transform } from "./skeleton.ts";

export const PROJECT_FORMAT = "animation-tool/project";
/** 4: a clip and the frame being looked at; the pose carries translations of joints that travel. */
export const PROJECT_VERSION = 4;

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

/** A clip read from JSON, checked whole against `skeleton`; throws with every problem found. */
export function readClip(value: unknown, skeleton: Skeleton | null): Clip {
  if (!isRecord(value) || !isRecord(value["tracks"])) throw new Error("a clip needs frames, loop and tracks");
  const { frames, loop } = value;
  if (typeof frames !== "number" || typeof loop !== "boolean") throw new Error("a clip needs frames and loop");
  const tracks: { [joint: string]: Track } = {};
  for (const [joint, track] of Object.entries(value["tracks"])) {
    if (!skeleton?.joints.some((j) => j.name === joint))
      throw new Error(`the clip names "${joint}", not in the skeleton`);
    if (!isRecord(track)) throw new Error(`the clip's track for "${joint}" is not an object`);
    const rotation =
      track["rotation"] === undefined ? undefined : readKeys(track["rotation"], `${joint}'s rotation`, readRotation);
    const translation =
      track["translation"] === undefined
        ? undefined
        : readKeys(track["translation"], `${joint}'s translation`, readTranslation);
    tracks[joint] = { ...(rotation ? { rotation } : {}), ...(translation ? { translation } : {}) };
  }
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
  const clip: Clip = source ? { frames, loop, tracks, source } : { frames, loop, tracks };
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
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    model,
    character,
    skeleton,
    pose: { rotations, translations },
    clip,
    frame,
  };
}

function currentClip(doc: Json): { project: Project; clip: Clip } {
  const project = readProject(doc);
  if (!project.clip) throw new Error("no clip is open");
  return { project, clip: project.clip };
}

/** The pose at `frame`: the clip's values for its tracked joints over `pose` for the rest. */
function poseAt(clip: Clip, frame: number, pose: Project["pose"]): Project["pose"] {
  const sampled = sampleClip(clip, frame);
  return {
    rotations: { ...pose.rotations, ...sampled.rotations },
    translations: { ...pose.translations, ...sampled.translations },
  };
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
        { path: ["pose"], value: REST_POSE },
        { path: ["clip"], value: null },
        { path: ["frame"], value: 0 },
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
    name: "clip.new",
    summary: `Start a clip of a length in frames (${CLIP_RATE} a second), looping or not; it replaces the clip open, at frame 0.`,
    run: (doc, args) => {
      currentSkeleton(doc);
      if (!isRecord(args)) throw new Error("clip.new needs { frames, loop }");
      const clip = readClip({ frames: args["frames"], loop: args["loop"], tracks: {} }, null);
      return [
        { path: ["clip"], value: clip },
        { path: ["frame"], value: 0 },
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
        { path: ["pose"], value: poseAt(clip, frame, project.pose) },
      ];
    },
  },
  {
    name: "key.pose",
    summary:
      "Key the pose at the current frame: the joints named (default: every joint posed or already keyed), their rotation and, where they travel, their position.",
    run: (doc, args) => {
      if (!isRecord(args)) throw new Error("key.pose needs { joints? }");
      const { project, clip } = currentClip(doc);
      const skeleton = currentSkeleton(doc);
      const { rotations, translations } = project.pose;
      const named = args["joints"];
      if (named !== undefined && !(Array.isArray(named) && named.every((j) => typeof j === "string")))
        throw new Error("key.pose's joints is not a list of joint names");
      const joints = named ?? [
        ...new Set([...Object.keys(rotations), ...Object.keys(translations), ...Object.keys(clip.tracks)]),
      ];
      if (joints.length === 0) throw new Error("nothing is posed or keyed: there is no pose to key");
      const frame = clip.loop && project.frame === clip.frames ? 0 : project.frame; // a loop's end is its start
      const changes = [];
      for (const joint of joints) {
        const j = skeleton.joints.find((x) => x.name === joint);
        if (!j) throw new Error(`no joint "${joint}"`);
        const track = clip.tracks[joint] ?? {};
        const rotation = withKey(track.rotation ?? [], frame, rotations[joint] ?? j.restRotation);
        const moves = translations[joint] !== undefined || track.translation !== undefined;
        const translation = moves
          ? withKey(track.translation ?? [], frame, translations[joint] ?? j.restTranslation)
          : undefined;
        changes.push({
          path: ["clip", "tracks", joint],
          value: translation ? { rotation, translation } : { rotation },
        });
      }
      return changes;
    },
  },
  {
    name: "key.delete",
    summary: "Remove a joint's keys at a frame (default: the current one); a track left with no keys goes.",
    run: (doc, args) => {
      if (!isRecord(args) || typeof args["joint"] !== "string") throw new Error("key.delete needs { joint, frame? }");
      const { project, clip } = currentClip(doc);
      const joint = args["joint"];
      const frame = args["frame"] ?? project.frame;
      if (typeof frame !== "number") throw new Error("key.delete's frame is not a number");
      const track = clip.tracks[joint];
      const keep = <T>(keys: readonly Key<T>[] | undefined) => keys?.filter((k) => k.frame !== frame);
      const rotation = keep(track?.rotation);
      const translation = keep(track?.translation);
      if (!track || (rotation?.length === track.rotation?.length && translation?.length === track.translation?.length))
        throw new Error(`"${joint}" has no key at frame ${frame}`);
      const left = {
        ...(rotation?.length ? { rotation } : {}),
        ...(translation?.length ? { translation } : {}),
      };
      return [{ path: ["clip", "tracks", joint], value: Object.keys(left).length ? left : undefined }];
    },
  },
];
