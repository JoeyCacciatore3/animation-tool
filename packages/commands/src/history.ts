// Every edit to a document is a transaction of small changes — a value at a path, from before to after — so undo is
// the same changes replayed in reverse with before and after swapped, and no feature writes its own undo (Guerrilla's
// editor for Horizon Zero Dawn, GDC 2017; three.js's editor `History.js` — docs/DESIGN.md §2). Joey's hand and the
// agent edit through the same `History`, so neither can change the document any other way. Documents are plain JSON,
// never changed in place: each edit returns a new document that shares every part it did not touch.

/** A JSON value — what a document is made of, so it saves and loads as it is. */
export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

/** Where a value sits in a document: object keys and array indices from the root. */
export type Path = readonly (string | number)[];

/** One small change. `undefined` means "not there": a key added has no before, a key removed no after. */
export interface Change {
  readonly path: Path;
  readonly before: Json | undefined;
  readonly after: Json | undefined;
}

/** One named step of work — what one undo takes back. */
export interface Transaction {
  readonly name: string;
  readonly changes: readonly Change[];
}

/** An edit asked for: put `value` at `path` (`undefined` removes the key). */
export interface Edit {
  readonly path: Path;
  readonly value: Json | undefined;
}

function isObject(value: Json | undefined): value is { readonly [key: string]: Json } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The value at `path`, or `undefined` where the path leads nowhere. */
export function getAt(doc: Json, path: Path): Json | undefined {
  let node: Json | undefined = doc;
  for (const key of path) {
    if (Array.isArray(node) && typeof key === "number") node = node[key];
    else if (isObject(node) && typeof key === "string") node = node[key];
    else return undefined;
  }
  return node;
}

/** A copy of `doc` with `value` at `path`, copying only the containers along the path. */
function setAt(doc: Json, path: Path, value: Json | undefined): Json {
  const [key, ...rest] = path;
  if (key === undefined) {
    if (value === undefined) throw new Error("the whole document cannot be removed");
    return value;
  }
  if (Array.isArray(doc) && typeof key === "number") {
    if (key < 0 || key > doc.length) throw new Error(`index ${key} is outside an array of ${doc.length}`);
    const copy = [...doc];
    // An array grows or shrinks through a path only at its end — set at its length, remove its last — so a removal's
    // undo puts the item back where it was. A change in the middle replaces the whole array (its own path).
    if (rest.length === 0 && value === undefined) {
      if (key !== doc.length - 1)
        throw new Error(`only an array's last item can be removed (asked for ${key} of ${doc.length})`);
      copy.pop();
    } else copy[key] = setAt(doc[key] ?? null, rest, value);
    return copy;
  }
  if (isObject(doc) && typeof key === "string") {
    const copy: { [key: string]: Json } = { ...doc };
    if (rest.length === 0 && value === undefined) delete copy[key];
    else copy[key] = setAt(doc[key] ?? {}, rest, value);
    return copy;
  }
  throw new Error(`path step ${JSON.stringify(key)} does not fit the value it reaches`);
}

/** Whether two documents hold the same values — the test for "changed since saved", since an undo back to the saved
 * state builds a new document equal to the saved one, not the same object. Object key order doesn't count. */
export function jsonEqual(a: Json | undefined, b: Json | undefined): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => jsonEqual(v, b[i]));
  if (isObject(a) && isObject(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((k) => k in b && jsonEqual(a[k], b[k]));
  }
  return false;
}

/** The document after `tx`: its changes in order. */
export function apply(doc: Json, tx: Transaction): Json {
  return tx.changes.reduce((d, change) => setAt(d, change.path, change.after), doc);
}

/** The document before `tx`: its changes in reverse, each put back to its before. */
export function revert(doc: Json, tx: Transaction): Json {
  return tx.changes.reduceRight((d, change) => setAt(d, change.path, change.before), doc);
}

/** A document with its undo and redo. */
export class History {
  #doc: Json;
  readonly #done: Transaction[] = [];
  readonly #undone: Transaction[] = [];

  constructor(doc: Json) {
    this.#doc = doc;
  }

  get doc(): Json {
    return this.#doc;
  }

  get canUndo(): boolean {
    return this.#done.length > 0;
  }

  get canRedo(): boolean {
    return this.#undone.length > 0;
  }

  /** Runs the edits as one transaction and returns it. Each edit sees the ones before it. A new transaction clears
   * redo: it no longer follows from what is undone. */
  do(name: string, edits: readonly Edit[]): Transaction {
    const changes: Change[] = [];
    let doc = this.#doc;
    for (const edit of edits) {
      changes.push({ path: edit.path, before: getAt(doc, edit.path), after: edit.value });
      doc = setAt(doc, edit.path, edit.value);
    }
    const tx: Transaction = { name, changes };
    this.#doc = doc;
    this.#done.push(tx);
    this.#undone.length = 0;
    return tx;
  }

  /** Takes back the last transaction; false when there is none. */
  undo(): boolean {
    const tx = this.#done.pop();
    if (!tx) return false;
    this.#doc = revert(this.#doc, tx);
    this.#undone.push(tx);
    return true;
  }

  /** Runs again the last transaction undone; false when there is none. */
  redo(): boolean {
    const tx = this.#undone.pop();
    if (!tx) return false;
    this.#doc = apply(this.#doc, tx);
    this.#done.push(tx);
    return true;
  }
}
