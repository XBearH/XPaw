import { describe, expect, it } from "vitest";
import { MODE_POLICIES, MODE_PROMPT, policyFor } from "../src/shared/mode-policy.js";

describe("mode policy", () => {
  it("limits roleplay memories more than conversation", () => {
    expect(MODE_POLICIES.roleplay.maxMemories).toBeLessThan(MODE_POLICIES.conversation.maxMemories);
  });

  it("allows more knowledge in task mode", () => {
    expect(MODE_POLICIES.task.maxKnowledge).toBeGreaterThanOrEqual(MODE_POLICIES.conversation.maxKnowledge);
  });

  it("roleplay prompt forbids real tools", () => {
    expect(MODE_PROMPT.roleplay).toContain("Do not call");
    expect(MODE_PROMPT.roleplay.toLowerCase()).toContain("fictional");
  });

  it("task prompt requires confirmation before irreversible actions", () => {
    expect(MODE_PROMPT.task.toLowerCase()).toContain("confirm");
  });

  it("falls back to conversation policy for unknown mode", () => {
    expect(policyFor("unknown" as never)).toBe(MODE_POLICIES.conversation);
  });
});
