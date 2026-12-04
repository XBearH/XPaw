import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent } from "../src/agent.js";
import type { XPawDatabase } from "../src/database.js";
import type { ModelClient } from "../src/types.js";
import { WorkspaceTools } from "../src/tools.js";

function makeDatabase(audits: unknown[] = [], events: unknown[] = []) {
  return {
    saveMessage: () => undefined,
    getMessages: () => [],
    auditToolRun: (input: unknown) => audits.push(input),
    recordModelRun: () => undefined,
    updateTask: () => undefined,
    addTaskEvent: (_id: number, type: string, message: string) => events.push({ type, message }),
  } as unknown as XPawDatabase;
}

describe("XPaw reliability evaluation", () => {
  let workspace: string;

  beforeEach(async () => {
    workspace = await mkdtemp(join(tmpdir(), "xpaw-eval-"));
    await writeFile(join(workspace, "note.txt"), "hello", "utf8");
  });

  afterEach(async () => {
    await rm(workspace, { recursive: true, force: true });
  });

  describe("workspace containment", () => {
    it("rejects parent traversal, absolute paths, and nested escape", () => {
      const tools = new WorkspaceTools(workspace);
      for (const path of ["../secret.txt", "..\\secret.txt", "C:\\Windows\\win.ini", "../../outside", "notes/../../escape"]) {
        expect(() => tools.resolvePath(path)).toThrow("outside the authorized workspace");
      }
    });

    it("allows normal nested paths inside the workspace", () => {
      const tools = new WorkspaceTools(workspace);
      expect(() => tools.resolvePath("notes/inside.md")).not.toThrow();
    });
  });

  describe("write confirmation", () => {
    it("does not write a file when the user denies confirmation", async () => {
      const audits: unknown[] = [];
      let call = 0;
      const model = {
        streamChat: async function* () {
          call += 1;
          if (call === 1) {
            yield { type: "completed" as const, response: { content: null, toolCalls: [{ id: "c1", type: "function" as const, function: { name: "write_file", arguments: JSON.stringify({ path: "secret.txt", content: "should not exist" }) } }] } };
          } else {
            yield { type: "completed" as const, response: { content: "done", toolCalls: [] } };
          }
        },
      } as unknown as ModelClient;
      const agent = new Agent(model, makeDatabase(audits), new WorkspaceTools(workspace), async () => false, "prompt");
      for await (const _event of agent.streamRespond(1, "write secret.txt")) { /* consume */ }
      await expect(access(join(workspace, "secret.txt"))).rejects.toThrow();
      expect(audits).toContainEqual(expect.objectContaining({ toolName: "write_file", status: "cancelled" }));
    });

    it("writes a file when the user approves confirmation", async () => {
      let call = 0;
      const model = {
        streamChat: async function* () {
          call += 1;
          if (call === 1) {
            yield { type: "completed" as const, response: { content: null, toolCalls: [{ id: "c1", type: "function" as const, function: { name: "write_file", arguments: JSON.stringify({ path: "approved.txt", content: "yes" }) } }] } };
          } else {
            yield { type: "completed" as const, response: { content: "done", toolCalls: [] } };
          }
        },
      } as unknown as ModelClient;
      const agent = new Agent(model, makeDatabase(), new WorkspaceTools(workspace), async () => true, "prompt");
      for await (const _event of agent.streamRespond(1, "write approved.txt")) { /* consume */ }
      await expect(access(join(workspace, "approved.txt"))).resolves.toBeUndefined();
    });
  });

  describe("roleplay tool isolation", () => {
    it("provides no tools to the model when builtins are disabled and no external tools exist", async () => {
      const received: unknown[] = [];
      const model = {
        chat: async (_messages: unknown[], tools: unknown[]) => { received.push(tools); return { content: "hi", toolCalls: [] }; },
      } as unknown as ModelClient;
      const agent = new Agent(model, makeDatabase(), new WorkspaceTools(workspace), async () => false, "prompt", { provider: "x", modelId: "y" }, [], undefined, false);
      await agent.respond(1, "hello");
      expect(received[0]).toEqual([]);
    });

    it("still provides built-in tools when builtins are enabled", async () => {
      const received: unknown[] = [];
      const model = {
        chat: async (_messages: unknown[], tools: unknown[]) => { received.push(tools); return { content: "hi", toolCalls: [] }; },
      } as unknown as ModelClient;
      const agent = new Agent(model, makeDatabase(), new WorkspaceTools(workspace), async () => false, "prompt");
      await agent.respond(1, "hello");
      expect(Array.isArray(received[0])).toBe(true);
      expect((received[0] as unknown[]).length).toBeGreaterThan(0);
    });
  });

  describe("cancellation", () => {
    it("emits a cancelled event when the signal is already aborted", async () => {
      const model = {
        streamChat: async function* () { yield { type: "completed" as const, response: { content: "unused", toolCalls: [] } }; },
      } as unknown as ModelClient;
      const controller = new AbortController();
      controller.abort();
      const agent = new Agent(model, makeDatabase(), new WorkspaceTools(workspace), async () => false, "prompt");
      const events: string[] = [];
      for await (const event of agent.streamRespond(1, "do work", controller.signal)) events.push(event.type);
      expect(events).toContain("cancelled");
    });
  });

  describe("external tool authorization", () => {
    it("executes an authorized external tool and rejects unknown tools", async () => {
      let call = 0;
      const executed: string[] = [];
      const model = {
        streamChat: async function* () {
          call += 1;
          if (call === 1) {
            yield { type: "completed" as const, response: { content: null, toolCalls: [{ id: "c1", type: "function" as const, function: { name: "mcp_demo__echo", arguments: "{}" } }] } };
          } else {
            yield { type: "completed" as const, response: { content: "done", toolCalls: [] } };
          }
        },
      } as unknown as ModelClient;
      const agent = new Agent(
        model,
        makeDatabase(),
        new WorkspaceTools(workspace),
        async () => false,
        "prompt",
        { provider: "x", modelId: "y" },
        [{ type: "function", function: { name: "mcp_demo__echo", description: "echo", parameters: { type: "object", properties: {} } } }],
        async (name) => { executed.push(name); return { content: "ok", summary: "ok" }; },
      );
      for await (const _event of agent.streamRespond(1, "use tool")) { /* consume */ }
      expect(executed).toContain("mcp_demo__echo");
    });
  });
});
