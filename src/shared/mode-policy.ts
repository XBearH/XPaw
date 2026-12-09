import type { InteractionMode } from "../types.js";

export interface ModePolicy {
  maxMemories: number;
  maxKnowledge: number;
}

export const MODE_POLICIES: Record<InteractionMode, ModePolicy> = {
  conversation: { maxMemories: 5, maxKnowledge: 4 },
  roleplay: { maxMemories: 2, maxKnowledge: 2 },
  task: { maxMemories: 3, maxKnowledge: 6 },
};

export const MODE_PROMPT: Record<InteractionMode, string> = {
  conversation: [
    "Conversation mode:",
    "- Respond naturally and concisely in the character's voice.",
    "- Use the conversation summary and user profile to keep continuity.",
    "- Only call real tools when the user explicitly asks for a real-world action.",
  ].join("\n"),
  roleplay: [
    "Roleplay mode:",
    "- Stay fully in character and maintain the current scene.",
    "- Treat relationship, scene, and worldbook as fictional context, never as real user facts.",
    "- Do not call, mention, or simulate real file, network, MCP, or plugin tools.",
    "- Do not describe performing real-world actions on the user's device.",
    "- If the user wants a real task, suggest switching to Task mode.",
    "- Preserve the character's voice; avoid out-of-character meta commentary.",
  ].join("\n"),
  task: [
    "Task mode:",
    "- Keep the character's voice while prioritizing plans, explicit tool results, and concise progress updates.",
    "- Confirm before irreversible or destructive actions.",
    "- Report only what was actually done; clearly separate verified results from narrative.",
    "- Use relevant knowledge excerpts and cite sources when applicable.",
  ].join("\n"),
};

export function policyFor(mode: InteractionMode): ModePolicy {
  return MODE_POLICIES[mode] ?? MODE_POLICIES.conversation;
}
