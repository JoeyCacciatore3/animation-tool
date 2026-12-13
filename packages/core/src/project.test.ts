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
    expect(() => readProject({ ...newProject(), version: 1 })).toThrow(/version 1 — this tool reads version 2/);
    // A version-1 joint: no model node (JSON drops the undefined).
    const noNode = { ...newProject(), skeleton: { joints: [{ ...skeleton.joints[0], node: undefined }] } };
    expect(() => readProject(JSON.parse(JSON.stringify(noNode)))).toThrow(/"hips" has no model node/);
  });

  it("lists every command with a summary, for the menus and the agent", () => {
    const { commands } = session();
    const names = commands.list().map((c) => c.name);
    expect(names).toEqual(["model.open", "pose.rotate", "pose.reset-joint", "pose.reset"]);
    expect(commands.list().every((c) => c.summary.length > 0)).toBe(true);
  });
});
