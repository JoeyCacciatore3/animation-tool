// The one list of commands (docs/DESIGN.md §2): every edit has a name, a one-line summary, and a function from the
// document and JSON arguments to the edits it makes. A menu, a shortcut, a drag and the agent all run commands from
// this list, so the same edit is reachable by every hand and nothing changes the document any other way. Arguments
// are JSON so the agent can send them as they are; each command checks its own and refuses with a reason.
import type { Edit, History, Json, Transaction } from "./history.ts";

export type CommandSpec = {
  readonly name: string;
  readonly summary: string;
  /** The edits the command makes on `doc`, or a thrown Error saying why it can't. */
  readonly run: (doc: Json, args: Json) => readonly Edit[];
};

export class Commands {
  readonly #history: History;
  readonly #specs = new Map<string, CommandSpec>();

  constructor(history: History, specs: readonly CommandSpec[]) {
    this.#history = history;
    for (const spec of specs) {
      if (this.#specs.has(spec.name)) throw new Error(`command "${spec.name}" is listed twice`);
      this.#specs.set(spec.name, spec);
    }
  }

  /** Every command's name and summary — what a menu or the agent is shown. */
  list(): { name: string; summary: string }[] {
    return [...this.#specs.values()].map(({ name, summary }) => ({ name, summary }));
  }

  /** Runs `name` with `args` as one transaction; throws, changing nothing, when the command is unknown or refuses. */
  run(name: string, args: Json = null): Transaction {
    const spec = this.#specs.get(name);
    if (!spec) throw new Error(`no command "${name}"`);
    return this.#history.do(name, spec.run(this.#history.doc, args));
  }
}
