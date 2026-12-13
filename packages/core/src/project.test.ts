import { Commands, History } from "@anim/commands";
import { describe, expect, it } from "vitest";
import { newProject, projectCommands, readProject } from "./project.ts";
import { IDENTITY, type Skeleton } from "./skeleton.ts";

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
    expect(() => readProject({ ...newProject(), version: 3 })).toThrow(/version 3 — this tool reads version 4/);
    // A version-1 joint: no model node (JSON drops the undefined).
    const noNode = { ...newProject(), skeleton: { joints: [{ ...skeleton.joints[0], node: undefined }] } };
    expect(() => readProject(JSON.parse(JSON.stringify(noNode)))).toThrow(/"hips" has no model node/);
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
      "pose.reset-joint",
      "pose.reset",
      "pose.move",
      "clip.new",
      "clip.set",
      "frame.set",
      "key.pose",
      "key.delete",
    ]);
    expect(commands.list().every((c) => c.summary.length > 0)).toBe(true);
  });
});
