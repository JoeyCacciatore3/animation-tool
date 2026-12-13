import { TOOL_HEADER as SERVER_HEADER } from "@anim/server";
import { expect, it } from "vitest";
import { TOOL_HEADER } from "./api.ts";

it("sends the header the server requires on changes", () => {
  expect(TOOL_HEADER).toBe(SERVER_HEADER);
});
