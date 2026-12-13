// A character package: one built body and the pieces made for that exact build — garments and hair, each worn in a
// slot — with what the runtime needs to dress it (hide masks, the body's colliders, springs) and the body build's hash
// every piece is tied to (skill blender-game-characters, garments reference §3 step 6). Packages are written by the
// build scripts (tools/characters/package_human_base.py) and only read here. The base defines no subject
// (docs/characters/human-base.md): a package is a test body or, later, a character.
import type { Vec3 } from "./rotation.ts";

export const PACKAGE_FORMAT = "animation-tool/character-package";
export const PACKAGE_VERSION = 1;
/** A file inside a package: a plain name, no folders, a GLB or a PNG. */
export const PACKAGE_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}\.(glb|png)$/;
/** A package's, piece's, slot's or shape's name. */
export const PACKAGE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const SHA256 = /^[0-9a-f]{64}$/;

/** VRMC_springBone 1.0 joint settings; null until tuned on running springs. */
export type SpringSettings = {
  readonly stiffness: number | null;
  readonly gravityPower: number | null;
  readonly dragForce: number | null;
  readonly hitRadius: number | null;
};

export type Spring = {
  /** The chain from its first joint to its end node (VRM: the last joint is only a tail). */
  readonly joints: readonly string[];
  readonly settings: SpringSettings;
  /** Names of the body's colliders this chain collides with. */
  readonly colliders: readonly string[];
};

export type Piece = {
  readonly name: string;
  readonly slot: string;
  readonly file: string;
  readonly sha256: string;
  /** White = hide the body triangle whose UV centre falls there; null when the piece hides nothing (hair). */
  readonly hideMask: string | null;
  /** A test fixture — never shipped in a game (Joey, 2026-12-13). */
  readonly testOnly: boolean;
  /** Joints the piece adds under the body's skeleton, each with its parent. */
  readonly joints: readonly { readonly name: string; readonly parent: string }[];
  readonly spring: Spring | null;
};

/** In the body's rest pose, glTF axes (metres, Y up). */
export type Collider =
  | {
      readonly name: string;
      readonly joint: string;
      readonly sphere: { readonly centre: Vec3; readonly radius: number };
    }
  | {
      readonly name: string;
      readonly joint: string;
      readonly capsule: { readonly from: Vec3; readonly to: Vec3; readonly radius: number };
    };

export type CharacterPackage = {
  readonly format: typeof PACKAGE_FORMAT;
  readonly version: typeof PACKAGE_VERSION;
  readonly name: string;
  readonly body: { readonly file: string; readonly sha256: string; readonly shapes: readonly string[] };
  readonly colliders: readonly Collider[];
  readonly pieces: readonly Piece[];
};

function isRecord(value: unknown): value is { readonly [key: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isVec3(value: unknown): value is Vec3 {
  return Array.isArray(value) && value.length === 3 && value.every((n) => Number.isFinite(n));
}

function isRadius(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((s) => typeof s === "string");
}

/** A package manifest read from JSON, checked whole; throws with every problem found. */
export function readPackage(value: unknown): CharacterPackage {
  if (!isRecord(value) || value["format"] !== PACKAGE_FORMAT) throw new Error("not a character package manifest");
  if (value["version"] !== PACKAGE_VERSION)
    throw new Error(`package version ${String(value["version"])} — this tool reads version ${PACKAGE_VERSION}`);
  const problems: string[] = [];
  const file = (v: unknown, what: string): string => {
    if (typeof v === "string" && PACKAGE_FILE_NAME.test(v)) return v;
    problems.push(`${what} is not a package file name`);
    return "";
  };
  const name = (v: unknown, what: string): string => {
    if (typeof v === "string" && PACKAGE_NAME.test(v)) return v;
    problems.push(`${what} is not a name (letters, digits, - and _)`);
    return "";
  };
  const hash = (v: unknown, what: string): string => {
    if (typeof v === "string" && SHA256.test(v)) return v;
    problems.push(`${what} is not a SHA-256`);
    return "";
  };

  const packageName = name(value["name"], "the package's name");
  const rawBody = value["body"];
  const body = isRecord(rawBody)
    ? {
        file: file(rawBody["file"], "the body's file"),
        sha256: hash(rawBody["sha256"], "the body's hash"),
        shapes: strings(rawBody["shapes"]) ? rawBody["shapes"].map((s, i) => name(s, `body shape ${i}`)) : [],
      }
    : (problems.push("the package has no body"), { file: "", sha256: "", shapes: [] });
  if (new Set(body.shapes).size !== body.shapes.length) problems.push("the body names a shape twice");

  const colliders: Collider[] = [];
  for (const [i, c] of (Array.isArray(value["colliders"]) ? value["colliders"] : []).entries()) {
    const what = `collider ${i}`;
    if (!isRecord(c)) {
      problems.push(`${what} is not an object`);
      continue;
    }
    const common = { name: name(c["name"], `${what}'s name`), joint: name(c["joint"], `${what}'s joint`) };
    const sphere = c["sphere"];
    const capsule = c["capsule"];
    if (isRecord(sphere) && isVec3(sphere["centre"]) && isRadius(sphere["radius"]))
      colliders.push({ ...common, sphere: { centre: [...sphere["centre"]], radius: sphere["radius"] } });
    else if (isRecord(capsule) && isVec3(capsule["from"]) && isVec3(capsule["to"]) && isRadius(capsule["radius"]))
      colliders.push({
        ...common,
        capsule: { from: [...capsule["from"]], to: [...capsule["to"]], radius: capsule["radius"] },
      });
    else problems.push(`${what} is neither a sphere (centre, radius) nor a capsule (from, to, radius)`);
  }
  if (!Array.isArray(value["colliders"])) problems.push("the package has no colliders list");
  const colliderNames = new Set(colliders.map((c) => c.name));
  if (colliderNames.size !== colliders.length) problems.push("two colliders share a name");

  const pieces: Piece[] = [];
  for (const [i, p] of (Array.isArray(value["pieces"]) ? value["pieces"] : []).entries()) {
    const what = `piece ${i}`;
    if (!isRecord(p)) {
      problems.push(`${what} is not an object`);
      continue;
    }
    const joints = (Array.isArray(p["joints"]) ? p["joints"] : []).map((j, k) =>
      isRecord(j)
        ? { name: name(j["name"], `${what}'s joint ${k}`), parent: name(j["parent"], `${what}'s joint ${k}'s parent`) }
        : (problems.push(`${what}'s joint ${k} is not an object`), { name: "", parent: "" }),
    );
    let spring: Spring | null = null;
    const s = p["spring"];
    if (isRecord(s)) {
      const settings = isRecord(s["settings"]) ? s["settings"] : {};
      const setting = (key: string): number | null => {
        const v = settings[key];
        if (v === null) return null;
        if (typeof v === "number" && Number.isFinite(v) && v >= 0) return v;
        problems.push(`${what}'s spring ${key} is neither null nor a number of 0 or more`);
        return null;
      };
      const chain = strings(s["joints"]) ? s["joints"] : (problems.push(`${what}'s spring has no joints`), []);
      const hits = strings(s["colliders"]) ? s["colliders"] : (problems.push(`${what}'s spring has no colliders`), []);
      for (const c of hits)
        if (!colliderNames.has(c)) problems.push(`${what}'s spring names collider "${c}", not in the package`);
      if (chain.length < 2) problems.push(`${what}'s spring needs at least two joints (a head and a tail)`);
      spring = {
        joints: chain,
        settings: {
          stiffness: setting("stiffness"),
          gravityPower: setting("gravityPower"),
          dragForce: setting("dragForce"),
          hitRadius: setting("hitRadius"),
        },
        colliders: hits,
      };
      const own = new Set(joints.map((j) => j.name));
      for (const j of chain) if (!own.has(j)) problems.push(`${what}'s spring names joint "${j}", not one of its own`);
    } else if (s !== null) problems.push(`${what}'s spring is neither null nor an object`);
    if (typeof p["test_only"] !== "boolean") problems.push(`${what} doesn't say whether it is test-only`);
    pieces.push({
      name: name(p["name"], `${what}'s name`),
      slot: name(p["slot"], `${what}'s slot`),
      file: file(p["file"], `${what}'s file`),
      sha256: hash(p["sha256"], `${what}'s hash`),
      hideMask: p["hide_mask"] === null ? null : file(p["hide_mask"], `${what}'s hide mask`),
      testOnly: p["test_only"] === true,
      joints,
      spring,
    });
  }
  if (!Array.isArray(value["pieces"])) problems.push("the package has no pieces list");
  if (new Set(pieces.map((p) => p.name)).size !== pieces.length) problems.push("two pieces share a name");

  if (problems.length > 0) throw new Error(problems.join("; "));
  return { format: PACKAGE_FORMAT, version: PACKAGE_VERSION, name: packageName, body, colliders, pieces };
}

/** What a project keeps of its package, so its commands can check an edit without the package at hand. */
export type Catalogue = {
  readonly pieces: { readonly [piece: string]: { readonly slot: string } };
  readonly shapes: readonly string[];
};

export function catalogueOf(pkg: CharacterPackage): Catalogue {
  return {
    pieces: Object.fromEntries(pkg.pieces.map((p) => [p.name, { slot: p.slot }])),
    shapes: [...pkg.body.shapes],
  };
}
