import { Commands, History } from "@anim/commands";
import { describe, expect, it } from "vitest";
import { newProject, projectCommands, readProject } from "./project.ts";
import { angleBetween, quatExp, quatMul, type Quat, type Vec3 } from "./rotation.ts";
import { forwardKinematics, IDENTITY, type Skeleton } from "./skeleton.ts";

const rest = { between: IDENTITY, restRotation: [0, 0, 0, 1], restScale: [1, 1, 1] } as const;
const skeleton: Skeleton = {
  joints: [
    { name: "hips", node: 1, parent: -1, restTranslation: [0, 1, 0], ...rest },
    { name: "spine", node: 2, parent: 0, restTranslation: [0, 0.2, 0], ...rest },
  ],
};

function session(): { history: History; commands: Commands } {
  const history = new History(newProject());
  return { history, commands: new Commands(history, projectCommands) };
}

const catalogue = {
  pieces: { tee: { slot: "top" }, long_sleeve: { slot: "top" }, crop: { slot: "hair" } },
  shapes: ["blink_l", "mouth_open"],
};

function dressed(): { history: History; commands: Commands } {
  const s = session();
  s.commands.run("character.open", { package: "human-base-male", catalogue, skeleton });
  return s;
}

function animating(): { history: History; commands: Commands } {
  const s = session();
  s.commands.run("model.open", { model: "hero.glb", skeleton });
  s.commands.run("clip.new", { frames: 60, loop: false });
  return s;
}

describe("clip commands", () => {
  const turned = [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)]; // 45° about z

  it("keys a pose at two frames and shows the clip's values between them", () => {
    const { history, commands } = animating();
    commands.run("key.pose", { joints: ["spine"] }); // frame 0: rest
    commands.run("frame.set", { frame: 30 });
    commands.run("pose.rotate", { joint: "spine", rotation: turned });
    commands.run("key.pose", {});
    commands.run("frame.set", { frame: 15 });
    const q = readProject(history.doc).pose.rotations["spine"];
    expect(q?.[3]).toBeCloseTo(Math.cos(Math.PI / 16), 6); // halfway in angle: 22.5°, from symmetric still ends
  });

  it("keys the hips' position where they travel, and leaves other joints' positions unkeyed", () => {
    const { history, commands } = animating();
    commands.run("pose.move", { joint: "hips", translation: [0, 0.95, 0] });
    commands.run("key.pose", {});
    commands.run("frame.set", { frame: 60 });
    commands.run("pose.move", { joint: "hips", translation: [0, 0.95, 1.2] });
    commands.run("key.pose", {});
    commands.run("frame.set", { frame: 30 });
    const project = readProject(history.doc);
    expect(project.pose.translations["hips"]?.[2]).toBeCloseTo(0.6, 9);
    expect(project.clip?.tracks["spine"]).toBeUndefined();
  });

  it("keeps an unkeyed joint's pose across frames, as Blender does, and undoes a frame change whole", () => {
    const { history, commands } = animating();
    commands.run("pose.rotate", { joint: "spine", rotation: turned });
    commands.run("frame.set", { frame: 10 });
    expect(readProject(history.doc).pose.rotations["spine"]?.[2]).toBeCloseTo(turned[2] ?? 0, 9);
    history.undo();
    expect(readProject(history.doc).frame).toBe(0);
  });

  it("a loop's last frame is its first: keying there writes frame 0", () => {
    const { history, commands } = session();
    commands.run("model.open", { model: "hero.glb", skeleton });
    commands.run("clip.new", { frames: 40, loop: true });
    commands.run("frame.set", { frame: 40 });
    commands.run("pose.rotate", { joint: "spine", rotation: turned });
    commands.run("key.pose", {});
    expect(readProject(history.doc).clip?.tracks["spine"]?.rotation?.map((k) => k.frame)).toEqual([0]);
  });

  it("deletes keys, dropping an empty track, and refuses what isn't there", () => {
    const { history, commands } = animating();
    commands.run("pose.rotate", { joint: "spine", rotation: turned });
    commands.run("key.pose", {});
    commands.run("key.delete", { joint: "spine" });
    expect(readProject(history.doc).clip?.tracks).toEqual({});
    expect(() => commands.run("key.delete", { joint: "spine" })).toThrow(/no key at frame 0/);
  });

  it("refuses, changing nothing: a frame outside the clip, a clip too short for its keys, keying with no clip", () => {
    const { history, commands } = animating();
    commands.run("frame.set", { frame: 50 });
    commands.run("pose.rotate", { joint: "spine", rotation: turned });
    commands.run("key.pose", {});
    const before = history.doc;
    expect(() => commands.run("frame.set", { frame: 61 })).toThrow(/whole frame from 0 to 60/);
    expect(() => commands.run("frame.set", { frame: 2.5 })).toThrow(/whole frame/);
    expect(() => commands.run("clip.set", { frames: 40 })).toThrow(/not a frame of the clip/);
    expect(history.doc).toBe(before);
    const fresh = session();
    fresh.commands.run("model.open", { model: "hero.glb", skeleton });
    expect(() => fresh.commands.run("key.pose", {})).toThrow(/no clip is open/);
  });

  it("round-trips through a saved file, and opening a model drops the clip", () => {
    const { history, commands } = animating();
    commands.run("pose.rotate", { joint: "spine", rotation: turned });
    commands.run("key.pose", {});
    const saved = JSON.parse(JSON.stringify(history.doc));
    expect(readProject(saved)).toEqual(readProject(history.doc));
    commands.run("model.open", { model: "other.glb", skeleton });
    expect(readProject(history.doc).clip).toBeNull();
  });
});

const about = (axis: Vec3, deg: number): Quat => {
  const h = (deg * Math.PI) / 360;
  return quatExp([axis[0] * h, axis[1] * h, axis[2] * h]);
};
/** Degrees between two rotations; a missing one counts as far off. */
const angle = (a: Quat | undefined, b: Quat) => (a ? (angleBetween(a, b) * 180) / Math.PI : 180);
const still: Quat = [0, 0, 0, 1];

describe("layers", () => {
  // A base turning the spine 0° → 40° about z over 60 frames, and a "fix" layer over it.
  function layered(): { history: History; commands: Commands } {
    const s = animating();
    s.commands.run("key.pose", { joints: ["spine"] });
    s.commands.run("frame.set", { frame: 60 });
    s.commands.run("pose.rotate", { joint: "spine", rotation: about([0, 0, 1], 40) });
    s.commands.run("key.pose", {});
    s.commands.run("frame.set", { frame: 30 });
    s.commands.run("layer.add", { name: "fix" });
    return s;
  }
  const bent = about([1, 0, 0], 15); // the change: 15° forward about x

  it("keys into the layer the change that makes the clip show the pose, leaving the base as it was", () => {
    const { history, commands } = layered();
    const baseBefore = readProject(history.doc).clip?.tracks;
    const shownAt30 = readProject(history.doc).pose.rotations["spine"] ?? still;
    const wanted = quatMul(shownAt30, bent); // bent in the spine's own frame
    commands.run("pose.rotate", { joint: "spine", rotation: wanted });
    commands.run("key.pose", {});
    const project = readProject(history.doc);
    expect(project.clip?.tracks).toEqual(baseBefore);
    const change = project.clip?.layers[0]?.tracks["spine"]?.rotation?.[0];
    expect(change?.frame).toBe(30);
    expect(angle(change?.value, bent)).toBeLessThan(1e-6);
    commands.run("frame.set", { frame: 0 });
    commands.run("frame.set", { frame: 30 });
    expect(angle(readProject(history.doc).pose.rotations["spine"], wanted)).toBeLessThan(1e-6);
    // One key is a change held over the whole clip: at frame 0 the base's rest, bent.
    commands.run("frame.set", { frame: 0 });
    expect(angle(readProject(history.doc).pose.rotations["spine"], bent)).toBeLessThan(1e-6);
  });

  it("rides on a base rebuilt underneath it", () => {
    const { history, commands } = layered();
    commands.run("pose.rotate", { joint: "spine", rotation: [0, 0, 0, 1] });
    commands.run("key.pose", {});
    const saved = readProject(history.doc);
    if (!saved.clip) throw new Error("no clip");
    const rebuilt = readProject({
      ...saved,
      clip: { ...saved.clip, tracks: { spine: { rotation: [{ frame: 0, value: about([0, 1, 0], 90) }] } } },
      frame: 0,
    });
    const s = new History(rebuilt);
    new Commands(s, projectCommands).run("frame.set", { frame: 30 });
    const change = saved.clip.layers[0]?.tracks["spine"]?.rotation?.[0]?.value ?? still;
    const expected = quatMul(about([0, 1, 0], 90), change); // the new base, the same change on it
    expect(angle(readProject(s.doc).pose.rotations["spine"], expected)).toBeLessThan(1e-6);
  });

  it("plays at its weight, and takes keys only at weight 1", () => {
    const { history, commands } = layered();
    commands.run("frame.set", { frame: 0 }); // the base at rest here: what is shown is the layer's change alone
    commands.run("pose.rotate", { joint: "spine", rotation: about([1, 0, 0], 20) });
    commands.run("key.pose", {});
    commands.run("layer.set", { layer: "fix", weight: 0.5 });
    expect(angle(readProject(history.doc).pose.rotations["spine"], still)).toBeCloseTo(10, 6);
    expect(() => commands.run("key.pose", {})).toThrow(/weight 1 only/);
    commands.run("layer.set", { layer: 0, weight: 0 });
    expect(angle(readProject(history.doc).pose.rotations["spine"], still)).toBeLessThan(1e-6);
  });

  it("adds a layer's moves to the hips' travel", () => {
    const { history, commands } = layered();
    commands.run("layer.select", { layer: null });
    commands.run("pose.move", { joint: "hips", translation: [0, 0.9, 0] });
    commands.run("key.pose", { joints: ["hips"] });
    commands.run("layer.select", { layer: "fix" });
    commands.run("pose.move", { joint: "hips", translation: [0, 0.85, 0.1] });
    commands.run("key.pose", { joints: ["hips"] });
    const project = readProject(history.doc);
    expect(project.clip?.tracks["hips"]?.translation?.[0]?.value).toEqual([0, 0.9, 0]);
    const moved = project.clip?.layers[0]?.tracks["hips"]?.translation?.[0]?.value ?? [];
    expect(moved.map((v) => Math.round(v * 1e9) / 1e9)).toEqual([0, -0.05, 0.1]);
  });

  it("keys only what was posed away from the clip, by default, in a layer", () => {
    const { history, commands } = layered();
    commands.run("pose.move", { joint: "hips", translation: [0, 1.1, 0] });
    commands.run("key.pose", {});
    const tracks = readProject(history.doc).clip?.layers[0]?.tracks ?? {};
    expect(Object.keys(tracks)).toEqual(["hips"]); // the spine, keyed in the base, was left alone
    commands.run("frame.set", { frame: 0 });
    expect(() => commands.run("pose.reset")).not.toThrow();
  });

  it("removes a layer: joints only it moved go back to rest, keys go into the base, and undo brings it all back", () => {
    const { history, commands } = layered();
    commands.run("pose.move", { joint: "hips", translation: [0, 1.1, 0] });
    commands.run("key.pose", {});
    const before = history.doc;
    commands.run("layer.remove", { layer: "fix" });
    const project = readProject(history.doc);
    expect(project.clip?.layers).toEqual([]);
    expect(project.layer).toBeNull();
    expect(project.pose.translations["hips"]).toBeUndefined();
    history.undo();
    expect(history.doc).toEqual(before);
  });

  it("refuses, changing nothing: a name taken or empty, a layer that isn't there, a choice already made", () => {
    const { history, commands } = layered();
    const before = history.doc;
    expect(() => commands.run("layer.add", { name: "fix" })).toThrow(/already/);
    expect(() => commands.run("layer.add", { name: "  " })).toThrow(/needs a name/);
    expect(() => commands.run("layer.select", { layer: "nope" })).toThrow(/no layer nope/);
    expect(() => commands.run("layer.select", { layer: 0 })).toThrow(/already go there/);
    expect(() => commands.run("layer.set", { layer: 0, weight: 2 })).toThrow(/not from 0 to 1/);
    expect(() => commands.run("key.delete", { joint: "spine" })).toThrow(/no key at frame 30/); // the layer's, not the base's
    expect(history.doc).toBe(before);
  });
});

describe("character commands", () => {
  it("opens a character wearing nothing, face and pose at rest, in place of a model", () => {
    const { history, commands } = session();
    commands.run("model.open", { model: "hero.glb", skeleton });
    commands.run("pose.rotate", { joint: "spine", rotation: [0, 0, 1, 0] });
    commands.run("character.open", { package: "human-base-male", catalogue, skeleton });
    const project = readProject(history.doc);
    expect(project.model).toBeNull();
    expect(project.character).toEqual({ package: "human-base-male", catalogue, worn: {}, shapes: {} });
    expect(project.pose.rotations).toEqual({});
  });

  it("wears a piece in its own slot, replacing what the slot held, and takes it off", () => {
    const { history, commands } = dressed();
    commands.run("piece.wear", { piece: "tee" });
    commands.run("piece.wear", { piece: "crop" });
    commands.run("piece.wear", { piece: "long_sleeve" });
    expect(readProject(history.doc).character?.worn).toEqual({ top: "long_sleeve", hair: "crop" });
    commands.run("piece.remove", { slot: "top" });
    expect(readProject(history.doc).character?.worn).toEqual({ hair: "crop" });
    history.undo();
    history.undo();
    expect(readProject(history.doc).character?.worn).toEqual({ top: "tee", hair: "crop" });
  });

  it("refuses, changing nothing, a piece not in the package, one already worn, and an empty slot", () => {
    const { history, commands } = dressed();
    commands.run("piece.wear", { piece: "tee" });
    const before = history.doc;
    expect(() => commands.run("piece.wear", { piece: "hat" })).toThrow(/no piece "hat"/);
    expect(() => commands.run("piece.wear", { piece: "tee" })).toThrow(/"tee" is already worn/);
    expect(() => commands.run("piece.remove", { slot: "hair" })).toThrow(/nothing is worn in slot "hair"/);
    expect(history.doc).toBe(before);
  });

  it("sets a shape between 0 and 1, keeps 0 as rest (no key), and refuses outside or unchanged", () => {
    const { history, commands } = dressed();
    commands.run("shape.set", { shape: "blink_l", weight: 1 });
    commands.run("shape.set", { shape: "mouth_open", weight: 0.4 });
    commands.run("shape.set", { shape: "blink_l", weight: 0 });
    expect(readProject(history.doc).character?.shapes).toEqual({ mouth_open: 0.4 });
    const before = history.doc;
    expect(() => commands.run("shape.set", { shape: "mouth_open", weight: 1.01 })).toThrow(/from 0 to 1/);
    expect(() => commands.run("shape.set", { shape: "mouth_open", weight: Number.NaN })).toThrow(/from 0 to 1/);
    expect(() => commands.run("shape.set", { shape: "frown", weight: 1 })).toThrow(/no shape "frown"/);
    expect(() => commands.run("shape.set", { shape: "blink_l", weight: 0 })).toThrow(/already at 0/);
    expect(history.doc).toBe(before);
  });

  it("refuses a character edit when a model, not a character, is open", () => {
    const { commands } = session();
    commands.run("model.open", { model: "hero.glb", skeleton });
    expect(() => commands.run("piece.wear", { piece: "tee" })).toThrow(/no character is open/);
  });

  it("reads back a dressed character, and refuses a saved file wearing a piece in the wrong slot", () => {
    const { history, commands } = dressed();
    commands.run("piece.wear", { piece: "tee" });
    commands.run("shape.set", { shape: "mouth_open", weight: 0.5 });
    const saved: unknown = JSON.parse(JSON.stringify(history.doc));
    expect(readProject(saved)).toEqual(history.doc);
    const wrong = JSON.parse(JSON.stringify(history.doc));
    wrong.character.worn = { hair: "tee" };
    expect(() => readProject(wrong)).toThrow(/wears "tee" in slot "hair"/);
  });
});

describe("project commands", () => {
  it("open a model, rotate a joint, and undo back to the empty project", () => {
    const { history, commands } = session();
    commands.run("model.open", { model: "hero.glb", skeleton });
    commands.run("pose.rotate", { joint: "spine", rotation: [0, 0, 0, 2] });
    const project = readProject(history.doc);
    expect(project.model).toBe("hero.glb");
    // Rotations are stored at unit length, whatever length they are given at.
    expect(project.pose.rotations["spine"]).toEqual([0, 0, 0, 1]);

    history.undo();
    history.undo();
    expect(history.doc).toEqual(newProject());
  });

  it("refuses, changing nothing, a joint the skeleton doesn't have or a rotation that isn't one", () => {
    const { history, commands } = session();
    commands.run("model.open", { model: "hero.glb", skeleton });
    const before = history.doc;
    expect(() => commands.run("pose.rotate", { joint: "tail", rotation: [0, 0, 0, 1] })).toThrow(/no joint "tail"/);
    expect(() => commands.run("pose.rotate", { joint: "spine", rotation: [0, 0, 0, 0] })).toThrow(/not four numbers/);
    expect(() => commands.run("pose.rotate", { joint: "spine" })).toThrow(/not four numbers/);
    expect(history.doc).toBe(before);
  });

  it("refuses a pose edit before any model is open", () => {
    const { commands } = session();
    expect(() => commands.run("pose.reset")).toThrow(/no model is open/);
  });

  it("resets one joint or the whole pose, each undoable", () => {
    const { history, commands } = session();
    commands.run("model.open", { model: "hero.glb", skeleton });
    commands.run("pose.rotate", { joint: "hips", rotation: [0, 1, 0, 0] });
    commands.run("pose.rotate", { joint: "spine", rotation: [1, 0, 0, 0] });
    commands.run("pose.reset-joint", { joint: "hips" });
    expect(Object.keys(readProject(history.doc).pose.rotations)).toEqual(["spine"]);
    commands.run("pose.reset");
    expect(readProject(history.doc).pose.rotations).toEqual({});
    history.undo();
    history.undo();
    expect(Object.keys(readProject(history.doc).pose.rotations).toSorted()).toEqual(["hips", "spine"]);
  });

  it("reads back what it saves, and refuses a file that isn't a project", () => {
    const { history, commands } = session();
    commands.run("model.open", { model: "hero.glb", skeleton });
    commands.run("pose.rotate", { joint: "spine", rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] });
    const saved: unknown = JSON.parse(JSON.stringify(history.doc));
    expect(readProject(saved)).toEqual(history.doc);
    expect(() => readProject({ format: "something-else" })).toThrow(/not an animation-tool project/);
    expect(() => readProject({ ...newProject(), version: 3 })).toThrow(/version 3 — this tool reads version 5/);
    // A version-1 joint: no model node (JSON drops the undefined).
    const noNode = { ...newProject(), skeleton: { joints: [{ ...skeleton.joints[0], node: undefined }] } };
    expect(() => readProject(JSON.parse(JSON.stringify(noNode)))).toThrow(/"hips" has no model node/);
  });

  it("refuses to mirror a skeleton with no left and right, or without a mode, changing nothing", () => {
    const { history, commands } = session();
    commands.run("model.open", { model: "hero.glb", skeleton });
    const before = history.doc;
    expect(() => commands.run("pose.mirror", { mode: "flip" })).toThrow(/no left and right joints/);
    expect(() => commands.run("pose.mirror", {})).toThrow(/needs \{ mode/);
    expect(history.doc).toBe(before);
  });

  it("lists every command with a summary, for the menus and the agent", () => {
    const { commands } = session();
    const names = commands.list().map((c) => c.name);
    expect(names).toEqual([
      "model.open",
      "character.open",
      "piece.wear",
      "piece.remove",
      "shape.set",
      "pose.rotate",
      "pose.reach",
      "pose.reset-joint",
      "pose.reset",
      "pose.move",
      "pose.mirror",
      "clip.new",
      "clip.set",
      "frame.set",
      "key.pose",
      "key.delete",
      "layer.add",
      "layer.select",
      "layer.set",
      "layer.remove",
    ]);
    expect(commands.list().every((c) => c.summary.length > 0)).toBe(true);
  });
});

describe("posing by reach", () => {
  // An arm hanging from the hips, bent at the elbow at rest.
  const arm: Skeleton = {
    joints: [
      { name: "hips", node: 1, parent: -1, restTranslation: [0, 1, 0], ...rest },
      { name: "upper", node: 2, parent: 0, restTranslation: [0.2, 0.4, 0], ...rest },
      { name: "lower", node: 3, parent: 1, restTranslation: [0.28, 0, 0], ...rest },
      { name: "hand", node: 4, parent: 2, restTranslation: [0.2, 0, 0.1], ...rest },
    ],
  };
  function posing(): { history: History; commands: Commands } {
    const s = session();
    s.commands.run("model.open", { model: "arm.glb", skeleton: arm });
    return s;
  }

  it("brings the hand to the point in one undo step", () => {
    const { history, commands } = posing();
    const before = history.doc;
    commands.run("pose.reach", { joint: "hand", to: [0.55, 1.2, 0.15] });
    const hand = forwardKinematics(arm, readProject(history.doc).pose)[3]?.translation ?? [0, 0, 0];
    expect(Math.hypot(hand[0] - 0.55, hand[1] - 1.2, hand[2] - 0.15)).toBeLessThan(1e-9);
    history.undo();
    expect(history.doc).toEqual(before);
  });

  it("refuses, changing nothing: a point that isn't one, an unknown pin, a mirror on a body with no sides", () => {
    const { history, commands } = posing();
    const before = history.doc;
    expect(() => commands.run("pose.reach", { joint: "hand", to: [1, 2] })).toThrow(/not three numbers/);
    expect(() => commands.run("pose.reach", { joint: "hand", to: [0.5, 1.2, 0], pinned: ["foot"] })).toThrow(
      /no joint "foot"/,
    );
    expect(() => commands.run("pose.reach", { joint: "hand", to: [0.5, 1.2, 0], pinned: "hips" })).toThrow(
      /pinned is not a list/,
    );
    expect(() => commands.run("pose.rotate", { joint: "upper", rotation: [0, 0, 0.3, 1], mirror: true })).toThrow(
      /no left and right joints/,
    );
    expect(history.doc).toBe(before);
  });
});
