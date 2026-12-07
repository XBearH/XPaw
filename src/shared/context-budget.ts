import type { ChatMessage } from "../types.js";

const CJK_PATTERN = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff]/g;

export function estimateTokens(text: string): number {
  if (!text) return 0;
  const cjk = (text.match(CJK_PATTERN) || []).length;
  const rest = Math.max(0, text.length - cjk);
  return Math.ceil(cjk * 1.1 + rest / 4);
}

export function truncateToTokens(text: string, maxTokens: number): string {
  if (estimateTokens(text) <= maxTokens) return text;
  let low = 0;
  let high = text.length;
  let best = 0;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    if (estimateTokens(text.slice(0, mid)) <= maxTokens) {
      best = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return best <= 0 ? "" : `${text.slice(0, best)}…`;
}

export interface FitContextOptions {
  contextWindow: number;
  systemPrompt: string;
  history: ChatMessage[];
  reserveForReply?: number;
  minHistoryMessages?: number;
}

export interface FitContextResult {
  history: ChatMessage[];
  droppedMessages: number;
  estimatedPromptTokens: number;
  budgetTokens: number;
}

export function fitContext(options: FitContextOptions): FitContextResult {
  const reserveForReply = options.reserveForReply ?? 512;
  const minHistory = options.minHistoryMessages ?? 1;
  const systemTokens = estimateTokens(options.systemPrompt);
  const budget = Math.max(256, options.contextWindow - systemTokens - reserveForReply);

  const kept: ChatMessage[] = [];
  let used = 0;

  for (let index = options.history.length - 1; index >= 0; index -= 1) {
    const message = options.history[index];
    const cost = estimateTokens(message.content) + 4;

    if (kept.length >= minHistory && used + cost > budget) break;

    if (kept.length < minHistory && used + cost > budget) {
      const remaining = Math.max(32, budget - used - 4);
      kept.unshift({ ...message, content: truncateToTokens(message.content, remaining) });
      used += Math.min(cost, remaining) + 4;
      continue;
    }

    kept.unshift(message);
    used += cost;
  }

  return {
    history: kept,
    droppedMessages: options.history.length - kept.length,
    estimatedPromptTokens: systemTokens + used,
    budgetTokens: budget,
  };
}
