import { describe, expect, it } from "vitest";
import { estimateTokens, fitContext, truncateToTokens } from "../src/shared/context-budget.js";

describe("context budget", () => {
  it("estimates tokens for english and CJK text", () => {
    expect(estimateTokens("hello world")).toBeGreaterThan(0);
    expect(estimateTokens("你好世界")).toBeGreaterThan(0);
    expect(estimateTokens("")).toBe(0);
  });

  it("keeps the most recent messages within budget", () => {
    const history = Array.from({ length: 50 }, (_, index) => ({ role: "user" as const, content: `message ${index} ${"x".repeat(200)}` }));
    const result = fitContext({ contextWindow: 1200, systemPrompt: "system", history });
    expect(result.history.length).toBeGreaterThan(0);
    expect(result.history.length).toBeLessThan(history.length);
    expect(result.history[result.history.length - 1].content).toContain("message 49");
    expect(result.estimatedPromptTokens).toBeLessThanOrEqual(1200);
  });

  it("always keeps at least one message even when it exceeds the budget", () => {
    const history = [{ role: "user" as const, content: "y".repeat(20_000) }];
    const result = fitContext({ contextWindow: 512, systemPrompt: "system", history });
    expect(result.history.length).toBe(1);
  });

  it("truncates text to a token limit", () => {
    const text = "a".repeat(4000);
    const truncated = truncateToTokens(text, 100);
    expect(truncated.length).toBeLessThan(text.length);
    expect(estimateTokens(truncated)).toBeLessThanOrEqual(101);
  });
});
