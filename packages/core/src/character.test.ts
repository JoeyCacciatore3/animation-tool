import { describe, expect, it } from "vitest";
import { catalogueOf, readPackage } from "./character.ts";

const HASH = "a".repeat(64);

type Variant = {
  teeFile?: string;
  /** Leave the tee's test_only out of the manifest. */
  teeSaysNothing?: boolean;
  springJoints?: string[];
  springColliders?: string[];
  headRadius?: number;
  version?: number;
};

/** A package manifest as the packager writes it, with one thing changed per test. */
function manifest(v: Variant = {}): unknown {
  const tee: Record<string, unknown> = {
    name: "tee",
    slot: "top",
    file: v.teeFile ?? "tee.glb",
    sha256: HASH,
    hide_mask: "tee-hide.png",
    joints: [],
    spring: null,
  };
  if (!v.teeSaysNothing) tee["test_only"] = true;
  return {
    format: "animation-tool/character-package",
    version: v.version ?? 1,
    name: "human-base-male",
    body: { file: "body.glb", sha256: HASH, shapes: ["blink_l", "blink_r", "mouth_open"] },
    colliders: [
      { name: "head", joint: "head", sphere: { centre: [0, 1.6, 0], radius: v.headRadius ?? 0.085 } },
      { name: "neck_01", joint: "neck_01", capsule: { from: [0, 1.45, 0], to: [0, 1.52, 0], radius: 0.05 } },
    ],
    pieces: [
      tee,
      {
        name: "crop_tail",
        slot: "hair",
        file: "crop_tail.glb",
        sha256: HASH,
        hide_mask: null,
        test_only: true,
        joints: [
          { name: "hair_tail_01", parent: "head" },
          { name: "hair_tail_02", parent: "hair_tail_01" },
        ],
        spring: {
          joints: v.springJoints ?? ["hair_tail_01", "hair_tail_02"],
          settings: { stiffness: null, gravityPower: null, dragForce: null, hitRadius: null },
          colliders: v.springColliders ?? ["head", "neck_01"],
        },
      },
    ],
  };
}

describe("character packages", () => {
  it("reads a manifest: body, colliders, pieces with their slots, masks, own joints and springs", () => {
    const pkg = readPackage(manifest());
    expect(pkg.body.shapes).toEqual(["blink_l", "blink_r", "mouth_open"]);
    expect(pkg.colliders.map((c) => c.name)).toEqual(["head", "neck_01"]);
    expect(pkg.pieces.map((p) => [p.name, p.slot, p.hideMask, p.testOnly])).toEqual([
      ["tee", "top", "tee-hide.png", true],
      ["crop_tail", "hair", null, true],
    ]);
    expect(pkg.pieces.map((p) => p.spring?.settings.stiffness)).toEqual([undefined, null]);
  });

  it("gives a project the catalogue it needs to check edits", () => {
    expect(catalogueOf(readPackage(manifest()))).toEqual({
      pieces: { tee: { slot: "top" }, crop_tail: { slot: "hair" } },
      shapes: ["blink_l", "blink_r", "mouth_open"],
    });
  });

  it("refuses a file name that is a path, naming the piece", () => {
    expect(() => readPackage(manifest({ teeFile: "../projects/x.glb" }))).toThrow(
      /piece 0's file is not a package file name/,
    );
  });

  it("refuses a spring on joints the piece doesn't own, or colliders the package doesn't have", () => {
    const bad = manifest({ springJoints: ["head", "hair_tail_02"], springColliders: ["chest"] });
    expect(() => readPackage(bad)).toThrow(/names collider "chest".*names joint "head", not one of its own/);
  });

  it("refuses a piece that doesn't say whether it is test-only", () => {
    expect(() => readPackage(manifest({ teeSaysNothing: true }))).toThrow(
      /piece 0 doesn't say whether it is test-only/,
    );
  });

  it("refuses a collider with no size and a manifest of another version", () => {
    expect(() => readPackage(manifest({ headRadius: 0 }))).toThrow(/collider 0 is neither a sphere/);
    expect(() => readPackage(manifest({ version: 2 }))).toThrow(/package version 2 — this tool reads version 1/);
  });
});
