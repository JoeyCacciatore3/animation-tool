import { describe, expect, it } from "vitest";
import { History, getAt, type Json } from "./history.ts";

const start = (): Json => ({ clip: { name: "walk", keys: [0, 1, 2] }, mirror: true });

describe("History", () => {
  it("undo gives back exactly the document before, and redo the one after", () => {
    const history = new History(start());
    history.do("rename and rekey", [
      { path: ["clip", "name"], value: "run" },
      { path: ["clip", "keys", 1], value: 5 },
      { path: ["speed"], value: 1.5 },
    ]);
    const after = history.doc;
    expect(getAt(after, ["clip", "name"])).toBe("run");

    expect(history.undo()).toBe(true);
    expect(history.doc).toEqual(start());
    expect(history.redo()).toBe(true);
    expect(history.doc).toEqual(after);
  });

  it("never changes a document in place", () => {
    const doc = start();
    const frozen = JSON.stringify(doc);
    const history = new History(doc);
    history.do("edit", [{ path: ["clip", "keys", 0], value: 9 }]);
    expect(JSON.stringify(doc)).toBe(frozen);
  });

  it("undoes edits that build on each other in the same transaction", () => {
    const history = new History(start());
    history.do("twice", [
      { path: ["clip", "name"], value: "a" },
      { path: ["clip", "name"], value: "b" },
      { path: ["mirror"], value: undefined },
    ]);
    expect(history.doc).toEqual({ clip: { name: "b", keys: [0, 1, 2] } });
    history.undo();
    expect(history.doc).toEqual(start());
  });

  it("adds and removes at an array's end, and puts a removed item back", () => {
    const history = new History(start());
    history.do("append", [{ path: ["clip", "keys", 3], value: 3 }]);
    history.do("remove last", [
      { path: ["clip", "keys", 3], value: undefined },
      { path: ["clip", "keys", 2], value: undefined },
    ]);
    expect(getAt(history.doc, ["clip", "keys"])).toEqual([0, 1]);
    history.undo();
    expect(getAt(history.doc, ["clip", "keys"])).toEqual([0, 1, 2, 3]);
    history.undo();
    expect(history.doc).toEqual(start());
  });

  it("refuses a removal from the middle of an array", () => {
    const history = new History(start());
    expect(() => history.do("bad", [{ path: ["clip", "keys", 0], value: undefined }])).toThrow(/last item/);
    expect(history.doc).toEqual(start());
  });

  it("a new edit after an undo clears redo", () => {
    const history = new History(start());
    history.do("one", [{ path: ["mirror"], value: false }]);
    history.undo();
    history.do("two", [{ path: ["clip", "name"], value: "idle" }]);
    expect(history.redo()).toBe(false);
    expect(history.undo()).toBe(true);
    expect(history.undo()).toBe(false);
    expect(history.doc).toEqual(start());
  });
});
