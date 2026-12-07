import "dotenv/config";
import { app, BrowserWindow, dialog, ipcMain } from "electron";
import { fileURLToPath } from "node:url";
import { basename, dirname, extname, join, resolve } from "node:path";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { Agent } from "../agent.js";
import { compileSystemPrompt, loadCharacterCard, migrateCharacterCard, serializeCharacterCard, type CharacterCard } from "../character-card.js";
import { XPawDatabase } from "../database.js";
import { OpenAiCompatibleClient } from "../ollama.js";
import { WorkspaceTools } from "../tools.js";
import type { CompanionState, ImportReport, InteractionMode, McpServerProfile, McpToolInfo, MemoryItem, ModelCapabilities, ModelProfile, PluginProfile, PluginToolInfo, UserProfile, WorldBook } from "../types.js";
import { SecretVault } from "./secret-vault.js";
import { McpClientManager } from "./mcp-client.js";
import { PluginHost } from "./plugin-host.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const workspacePath = resolve(process.env.XPAW_WORKSPACE || join(root, "workspace"));
app.setPath("userData", join(root, "data", "electron"));
const provider = process.env.XPAW_MODEL_PROVIDER || "ollama";
const baseUrl = process.env.XPAW_MODEL_BASE_URL || "http://127.0.0.1:11434/v1";
let modelId = process.env.XPAW_MODEL_NAME || "qwen2.5:3b";
const apiKey = process.env.XPAW_MODEL_API_KEY;

let database: XPawDatabase;
let agent: Agent;
let conversationId: number;
let activeProfile: ModelProfile;
let character: CharacterCard;
const vault = new SecretVault(join(root, "data", "secrets.json"));
const activeRequests = new Map<string, AbortController>();
const mcp = new McpClientManager();
const plugins = new PluginHost();
const pluginTools = new Map<string, PluginToolInfo[]>();
let ollamaProcess: ChildProcess | undefined;
let interactionMode: InteractionMode = "conversation";

function startTaskStream(sender: { send(channel: string, ...args: unknown[]): void }, input: { requestId: string; message: string }, saveUser = true): void {
  if (activeRequests.has(input.requestId)) throw new Error("This request is already active.");
  const controller = new AbortController();
  activeRequests.set(input.requestId, controller);
  const taskId = database.createTask(conversationId, input.message);
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 5 * 60_000);
  void (async () => {
    try {
      sender.send("xpaw:stream-event", { requestId: input.requestId, type: "task", taskId });
      const requestAgent = createAgentForRequest(input.message);
      for await (const streamEvent of requestAgent.streamRespond(conversationId, input.message, controller.signal, taskId, saveUser)) {
        sender.send("xpaw:stream-event", { requestId: input.requestId, taskId, ...streamEvent });
      }
      await summarizeConversationIfNeeded();
    } finally {
      clearTimeout(timeout);
      if (timedOut) {
        database.updateTask(taskId, "failed", { error: "任务超过 5 分钟总时限。" });
        database.addTaskEvent(taskId, "timeout", "任务超过 5 分钟总时限，已停止。");
      }
      activeRequests.delete(input.requestId);
    }
  })();
}

async function bootstrapRuntime(): Promise<void> {
  await mkdir(workspacePath, { recursive: true });
  character = await loadCharacterCard(join(root, "characters", "default.yaml"));
  database = new XPawDatabase(join(root, "data", "xpaw.sqlite"));
  if (database.getSetting("ollama_autostart") === undefined) database.setSetting("ollama_autostart", "true");
  if (database.getSetting("ollama_autostart") === "true") await ensureOllamaRunning();
  const profileId = "local-ollama-default";
  const existingProfile = database.listModelProfiles().find((profile) => profile.id === profileId);
  if (!existingProfile) database.upsertModelProfile({ id: profileId, name: "本地 Ollama", provider: "ollama", baseUrl, modelId, temperature: 0.35, maxTokens: 384, toolsEnabled: true, local: true });
  activeProfile = database.listModelProfiles().find((profile) => profile.id === profileId)!;
  applyCharacterOverride();
  conversationId = database.createConversation(character.id, "Desktop session");
  agent = createAgent(character);
}

async function isOllamaAvailable(): Promise<boolean> {
  try { return (await fetch(`${baseUrl.replace(/\/v1$/, "")}/api/tags`, { signal: AbortSignal.timeout(2_000) })).ok; }
  catch { return false; }
}

async function buildDiagnostics() {
  return {
    version: "1.0.0-beta",
    schemaVersion: 1,
    ollama: { available: await isOllamaAvailable(), autostart: database.getSetting("ollama_autostart") !== "false" },
    model: { provider: activeProfile.provider, modelId: activeProfile.modelId, local: activeProfile.local },
    workspacePath,
    databasePath: join(root, "data", "xpaw.sqlite"),
    counts: {
      conversations: database.listConversations().length,
      tasks: database.listTasks().length,
      memories: database.listMemories().length,
      knowledgeDocuments: database.listKnowledgeDocuments().length,
      modelProfiles: database.listModelProfiles().length,
      plugins: database.listPlugins().length,
      mcpServers: database.listMcpServers().length,
      worldBooks: database.listWorldBooks().length,
      characterCards: database.listCharacterCards().length,
    },
    recentFailures: database.listTasks().filter((task) => task.status === "failed" || task.status === "cancelled" || task.status === "interrupted").slice(0, 10).map((task) => ({ id: task.id, objective: task.objective, status: task.status, error: task.error, updatedAt: task.updatedAt })),
  };
}

async function ensureOllamaRunning(): Promise<boolean> {
  if (await isOllamaAvailable()) return true;
  const executable = process.env.OLLAMA_EXECUTABLE || "D:\\Ollama\\ollama.exe";
  try {
    ollamaProcess = spawn(executable, ["serve"], {
      windowsHide: true,
      env: { ...process.env, OLLAMA_MODELS: process.env.OLLAMA_MODELS || "D:\\OllamaModels", HTTPS_PROXY: process.env.HTTPS_PROXY || "http://127.0.0.1:7890", NO_PROXY: "127.0.0.1,localhost,::1" },
      stdio: "ignore",
    });
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await new Promise((resolveWait) => setTimeout(resolveWait, 1_000));
      if (await isOllamaAvailable()) return true;
    }
  } catch { /* The desktop UI will show model connection failures normally. */ }
  return false;
}

function applyCharacterOverride(): void {
  const override = database.getCharacterOverride(character.id);
  if (!override) return;
  character = {
    ...character,
    name: override.name,
    description: override.description,
    identity: { ...character.identity, role: override.role, summary: override.summary },
    personality: { ...character.personality, speaking_style: { ...character.personality.speaking_style, tone: override.tone } },
  };
}

function createAgent(character: Awaited<ReturnType<typeof loadCharacterCard>>): Agent {
  const mcpProfiles = database.listMcpServers();
  const externalTools = [...mcp.getAuthorizedToolDefinitions(mcpProfiles, (serverId, toolName) => database.getMcpToolAuthorization(serverId, toolName)), ...plugins.getToolDefinitions(database.listPlugins(), pluginTools)];
  const contextWindow = database.getModelCapabilities(activeProfile.id).contextWindow;
  return new Agent(
    new OpenAiCompatibleClient(activeProfile.baseUrl, activeProfile, activeProfile.id === "local-ollama-default" ? apiKey : vault.get(activeProfile.id)),
    database,
    new WorkspaceTools(workspacePath),
    async (question) => {
      const result = await dialog.showMessageBox({
        type: "warning",
        title: "Confirm file write",
        message: "XPaw requests permission to write a file.",
        detail: question,
        buttons: ["Approve", "Deny"],
        defaultId: 1,
        cancelId: 1,
      });
      return result.response === 0;
    },
    compileSystemPrompt(character, workspacePath, database.getUserProfile()),
    { provider: activeProfile.provider, modelId: activeProfile.modelId },
    externalTools,
    async (name, args) => executeExternalTool(name, args),
    interactionMode !== "roleplay",
    contextWindow,
  );
}

function createAgentForRequest(userInput: string): Agent {
  const profile = database.getUserProfile();
  const memories = database.searchMemories(userInput);
  const summary = database.getConversationSummary(conversationId)?.content;
  const knowledge = database.searchKnowledge(userInput);
  const mcpProfiles = database.listMcpServers();
  const companion = database.getCompanionState(character.id);
  const externalTools = interactionMode === "roleplay" ? [] : [...mcp.getAuthorizedToolDefinitions(mcpProfiles, (serverId, toolName) => database.getMcpToolAuthorization(serverId, toolName)), ...plugins.getToolDefinitions(database.listPlugins(), pluginTools)];
  const worldBook = interactionMode === "roleplay" && character.world_book_id ? database.listWorldBooks().find((book) => book.id === character.world_book_id) : undefined;
  const worldContext = worldBook ? buildWorldContext(worldBook, userInput) : "";
  const contextWindow = database.getModelCapabilities(activeProfile.id).contextWindow;
  const companionContext = interactionMode === "roleplay" ? `\nRoleplay mode:\n- Relationship: ${companion.relationshipLabel}\n- Boundaries: ${companion.boundaries || "not set"}\n- Scene: ${companion.sceneTitle || "not set"}\n- Setting: ${companion.sceneSetting || "not set"}\n- Scene summary: ${companion.sceneSummary || "not set"}\n${worldContext}- Stay in fictional roleplay. Do not call real tools in this mode.\n` : interactionMode === "task" ? "\nTask mode: respond in your character's voice while prioritizing plans, explicit tool results, and concise progress updates.\n" : "\nConversation mode: respond naturally; only use real tools for explicit real-world requests.\n";
  return new Agent(
    new OpenAiCompatibleClient(activeProfile.baseUrl, activeProfile, activeProfile.id === "local-ollama-default" ? apiKey : vault.get(activeProfile.id)),
    database,
    new WorkspaceTools(workspacePath),
    async (question) => (await dialog.showMessageBox({ type: "warning", title: "Confirm file write", message: "XPaw requests permission to write a file.", detail: question, buttons: ["Approve", "Deny"], defaultId: 1, cancelId: 1 })).response === 0,
    compileSystemPrompt(character, workspacePath, profile, memories, summary, knowledge) + companionContext,
    { provider: activeProfile.provider, modelId: activeProfile.modelId },
    externalTools,
    async (name, args) => executeExternalTool(name, args),
    true,
    contextWindow,
  );
}

function buildWorldContext(book: WorldBook, input: string): string {
  const lowered = input.toLowerCase();
  const entries = book.entries.filter((entry) => entry.enabled !== false && (entry.keywords.length === 0 || entry.keywords.some((keyword) => lowered.includes(keyword.toLowerCase())))).sort((a, b) => b.priority - a.priority).slice(0, 5);
  const text = entries.map((entry) => `- ${entry.title}: ${entry.content}`).join("\n");
  return `- World: ${book.name}. ${book.description}\n${text ? `- Relevant world entries:\n${text}\n` : ""}`;
}

async function importCharacterCard(filePath: string): Promise<CharacterCard> {
  const extension = extname(filePath).toLowerCase();
  if (![".json", ".yaml", ".yml"].includes(extension)) throw new Error("角色卡只支持 JSON 或 YAML 文件。");
  const raw = await readFile(filePath, "utf8");
  const parsed = extension === ".json" ? JSON.parse(raw) : (await import("js-yaml")).default.load(raw);
  const card = migrateCharacterCard(parsed);
  database.upsertCharacterCard({ id: card.id, name: card.name, card: card as unknown as Record<string, unknown> });
  return card;
}

async function importPortableData(filePath: string, mode: "merge" | "skip-existing" | "duplicate" = "merge"): Promise<ImportReport> {
  const raw = JSON.parse(await readFile(filePath, "utf8")) as { schemaVersion?: unknown; memories?: unknown; worldBooks?: unknown; characterCards?: unknown; companionState?: unknown; sceneCheckpoints?: unknown };
  const report: ImportReport = { imported: [], skipped: [], warnings: [] };
  if (raw.schemaVersion !== 1) throw new Error("不支持的数据导入版本。请使用 XPaw v0.9 导出的 JSON 文件。");
  if (Array.isArray(raw.characterCards)) {
    for (const item of raw.characterCards) {
      try {
        const stored = item as { card_json?: string; cardJson?: string };
        const card = migrateCharacterCard(JSON.parse(stored.card_json ?? stored.cardJson ?? "{}"));
        const existing = database.getCharacterCard(card.id);
        if (mode === "skip-existing" && existing) { report.skipped.push(`人物卡（已存在）：${card.name}`); continue; }
        const targetId = mode === "duplicate" ? `card-${crypto.randomUUID().slice(0, 8)}` : card.id;
        database.upsertCharacterCard({ id: targetId, name: card.name, card: { ...(card as unknown as Record<string, unknown>), id: targetId } });
        report.imported.push(`人物卡：${card.name}${mode === "duplicate" ? "（复制）" : ""}`);
      } catch { report.skipped.push("一张无效人物卡"); }
    }
  }
  if (Array.isArray(raw.worldBooks)) {
    for (const item of raw.worldBooks) {
      const book = item as { id?: string; name?: string; description?: string; entries_json?: string; entries?: unknown[] };
      if (!book.id || !book.name) { report.skipped.push("一个无效世界书"); continue; }
      const entries = Array.isArray(book.entries) ? book.entries : JSON.parse(book.entries_json ?? "[]");
      const existing = database.listWorldBooks().some((world) => world.id === book.id);
      if (mode === "skip-existing" && existing) { report.skipped.push(`世界书（已存在）：${book.name}`); continue; }
      const targetId = mode === "duplicate" ? `world-${crypto.randomUUID().slice(0, 8)}` : book.id;
      database.upsertWorldBook({ id: targetId, name: book.name, description: book.description ?? "", entries: entries as WorldBook["entries"] });
      report.imported.push(`世界书：${book.name}${mode === "duplicate" ? "（复制）" : ""}`);
    }
  }
  if (Array.isArray(raw.memories)) {
    for (const item of raw.memories) {
      const memory = item as { category?: MemoryItem["category"]; content?: string; source?: string };
      if (!memory.category || !memory.content) { report.skipped.push("一条无效记忆"); continue; }
      const existing = database.listMemories().some((entry) => entry.content === memory.content && entry.category === memory.category);
      if (mode === "skip-existing" && existing) { report.skipped.push("一条长期记忆（已存在）"); continue; }
      database.addMemory({ category: memory.category, content: memory.content, source: memory.source ?? "import" });
      report.imported.push("一条长期记忆");
    }
  }
  report.warnings.push("API Key、加密密钥、MCP/插件权限、工作区文件和会话原文不会导入。");
  return report;
}

function parseWorldBook(value: unknown): WorldBook {
  if (typeof value !== "object" || value === null) throw new Error("世界书格式无效。");
  const book = value as { id?: unknown; name?: unknown; description?: unknown; entries?: unknown };
  if (typeof book.id !== "string" || !book.id || typeof book.name !== "string" || !book.name) throw new Error("世界书缺少 id 或名称。");
  const entries = Array.isArray(book.entries) ? book.entries : [];
  const parsedEntries = entries.map((entry) => {
    const item = entry as { id?: unknown; title?: unknown; keywords?: unknown; content?: unknown; priority?: unknown; enabled?: unknown };
    if (typeof item.id !== "string" || typeof item.title !== "string" || typeof item.content !== "string") throw new Error("世界书条目格式无效。");
    return {
      id: item.id, title: item.title,
      keywords: Array.isArray(item.keywords) ? item.keywords.filter((keyword): keyword is string => typeof keyword === "string") : [],
      content: item.content,
      priority: typeof item.priority === "number" ? item.priority : 10,
      enabled: item.enabled !== false,
    };
  });
  return { id: book.id, name: book.name, description: typeof book.description === "string" ? book.description : "", entries: parsedEntries, createdAt: "", updatedAt: "" };
}

async function importWorldBookFile(filePath: string): Promise<WorldBook> {
  if (extname(filePath).toLowerCase() !== ".json") throw new Error("世界书只支持 JSON 文件。");
  const parsed = JSON.parse(await readFile(filePath, "utf8")) as unknown;
  const book = parseWorldBook(parsed);
  database.upsertWorldBook({ id: book.id, name: book.name, description: book.description, entries: book.entries });
  return book;
}

function applyModeProfile(mode: InteractionMode): void {
  const configuredId = database.getModeProfileId(mode);
  const profile = configuredId ? database.listModelProfiles().find((item) => item.id === configuredId) : undefined;
  if (profile) {
    activeProfile = profile;
    modelId = profile.modelId;
  }
}

async function executeExternalTool(name: string, args: Record<string, unknown>): Promise<{ content: string; summary: string }> {
  if (name.startsWith("mcp_")) return executeMcpTool(name, args);
  const resolved = plugins.resolveTool(name);
  if (!resolved) throw new Error("外部工具映射不存在，请重新发现工具。 ");
  const profile = database.listPlugins().find((item) => item.id === resolved.pluginId);
  if (!profile || !profile.enabled) throw new Error("插件已禁用或不存在。");
  const authorization = database.getPluginToolAuthorization(profile.id, resolved.toolName);
  if (authorization === "deny") throw new Error("该插件工具已被拒绝。");
  if (authorization === "ask") {
    const result = await dialog.showMessageBox({ type: "warning", title: "Confirm plugin tool", message: `XPaw requests permission to call plugin tool: ${resolved.toolName}`, detail: `Plugin: ${profile.name}\nArguments: ${JSON.stringify(args, null, 2)}`, buttons: ["Approve once", "Deny"], defaultId: 1, cancelId: 1 });
    if (result.response !== 0) throw new Error("用户拒绝了插件工具调用。");
  }
  const content = await plugins.callTool(profile, resolved.toolName, args);
  return { content, summary: `Plugin ${profile.name}/${resolved.toolName} 已完成。` };
}

async function executeMcpTool(key: string, args: Record<string, unknown>): Promise<{ content: string; summary: string }> {
  const resolved = mcp.resolveTool(key);
  if (!resolved) throw new Error("MCP 工具映射不存在，请重新发现工具。 ");
  const profile = database.listMcpServers().find((server) => server.id === resolved.serverId);
  if (!profile || !profile.enabled) throw new Error("MCP Server 已禁用或不存在。");
  const authorization = database.getMcpToolAuthorization(resolved.serverId, resolved.toolName);
  if (authorization === "deny") throw new Error("该 MCP 工具已被拒绝。");
  if (authorization === "ask") {
    const result = await dialog.showMessageBox({ type: "warning", title: "Confirm MCP tool", message: `XPaw requests permission to call MCP tool: ${resolved.toolName}`, detail: `Server: ${profile.name}\nArguments: ${JSON.stringify(args, null, 2)}`, buttons: ["Approve once", "Deny"], defaultId: 1, cancelId: 1 });
    if (result.response !== 0) throw new Error("用户拒绝了 MCP 工具调用。");
  }
  const content = await mcp.callTool(profile, resolved.toolName, args);
  return { content, summary: `MCP ${profile.name}/${resolved.toolName} 已完成。` };
}

async function summarizeConversationIfNeeded(): Promise<void> {
  const messages = database.getMessages(conversationId, 100);
  const existing = database.getConversationSummary(conversationId);
  if (messages.length < 20 || messages.length <= (existing?.sourceMessageCount ?? 0) + 8) return;
  const transcript = messages.slice(-40).map((message) => `${message.role}: ${message.content}`).join("\n").slice(0, 20_000);
  try {
    const client = new OpenAiCompatibleClient(activeProfile.baseUrl, { ...activeProfile, maxTokens: 384, toolsEnabled: false, temperature: 0.2 }, activeProfile.id === "local-ollama-default" ? apiKey : vault.get(activeProfile.id));
    const result = await client.chat([{ role: "system", content: "Summarize this conversation in concise Chinese. Keep stable facts, decisions, preferences, unresolved tasks, and roleplay context. Do not invent facts." }, { role: "user", content: transcript }], []);
    if (result.content?.trim()) database.saveConversationSummary(conversationId, result.content.trim(), messages.length);
  } catch { /* Optional compression must never block a user task. */ }
}

async function importKnowledgeFile(filePath: string): Promise<void> {
  const allowed = new Set([".txt", ".md", ".json", ".csv", ".yaml", ".yml"]);
  if (!allowed.has(extname(filePath).toLowerCase())) throw new Error("当前只支持 TXT、Markdown、JSON、CSV 和 YAML 文本文件。");
  if ((await stat(filePath)).size > 5 * 1024 * 1024) throw new Error("单个知识库文件不能超过 5 MB。");
  const content = await readFile(filePath, "utf8");
  const lines = content.split(/\r?\n/);
  const chunks: Array<{ startLine: number; endLine: number; content: string }> = [];
  for (let start = 0; start < lines.length; start += 80) {
    const end = Math.min(lines.length, start + 80);
    const chunk = lines.slice(start, end).join("\n").trim();
    if (chunk) chunks.push({ startLine: start + 1, endLine: end, content: chunk });
  }
  database.upsertKnowledgeDocument({ path: resolve(filePath), name: basename(filePath), contentHash: createHash("sha256").update(content).digest("hex"), chunks });
}

async function listLocalModels(): Promise<string[]> {
  if (provider !== "ollama") return [modelId];
  const response = await fetch(`${baseUrl.replace(/\/v1$/, "")}/api/tags`, { signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw new Error(`Ollama model discovery failed with status ${response.status}.`);
  const data = await response.json() as { models?: Array<{ name?: string }> };
  return data.models?.flatMap((model) => model.name ? [model.name] : []) ?? [];
}

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 980,
    minHeight: 680,
    backgroundColor: "#111416",
    title: "XPaw",
    webPreferences: {
      preload: join(dirname(fileURLToPath(import.meta.url)), "../preload/index.mjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  if (process.env.ELECTRON_RENDERER_URL) window.loadURL(process.env.ELECTRON_RENDERER_URL);
  else window.loadFile(join(dirname(fileURLToPath(import.meta.url)), "../renderer/index.html"));
}

app.whenReady().then(async () => {
  await bootstrapRuntime();
  database.markRunningTasksInterrupted();
  ipcMain.handle("xpaw:start-stream", async (event, input: { requestId: string; message: string }) => {
    if (!input?.requestId || !input.message?.trim()) throw new Error("A request ID and message are required.");
    startTaskStream(event.sender, input);
    return { started: true };
  });
  ipcMain.handle("xpaw:regenerate", (event, requestId: string) => {
    const userMessage = database.getLatestUserMessage(conversationId);
    if (!userMessage) throw new Error("没有可重新生成的上一条用户消息。");
    database.deleteLatestAssistantMessage(conversationId);
    startTaskStream(event.sender, { requestId, message: userMessage }, false);
    return { started: true, message: userMessage };
  });
  ipcMain.handle("xpaw:cancel-stream", (_event, requestId: string) => activeRequests.get(requestId)?.abort());
  ipcMain.handle("xpaw:new-conversation", async () => {
    const character = await loadCharacterCard(join(root, "characters", "default.yaml"));
    conversationId = database.createConversation(character.id, "Desktop session");
    return { conversationId };
  });
  ipcMain.handle("xpaw:list-conversations", () => database.listConversations());
  ipcMain.handle("xpaw:search-conversations", (_event, query: string) => query.trim() ? database.searchConversations(query) : database.listConversations());
  ipcMain.handle("xpaw:select-conversation", (_event, id: number) => {
    if (!Number.isInteger(id)) throw new Error("无效会话。 ");
    conversationId = id;
    return { conversationId, messages: database.getMessages(id, 100).filter((message) => message.role !== "tool") };
  });
  ipcMain.handle("xpaw:rename-conversation", (_event, id: number, title: string) => database.renameConversation(id, title.trim().slice(0, 80) || "未命名对话"));
  ipcMain.handle("xpaw:delete-conversation", (_event, id: number) => database.deleteConversation(id));
  ipcMain.handle("xpaw:set-conversation-pinned", (_event, id: number, pinned: boolean) => database.setConversationPinned(id, pinned));
  ipcMain.handle("xpaw:get-config", () => ({ provider: activeProfile.provider, modelId: activeProfile.modelId, workspacePath, local: activeProfile.local }));
  ipcMain.handle("xpaw:export-data", async (_event, targetPath: string) => {
    if (!targetPath.toLowerCase().endsWith(".json")) throw new Error("导出文件必须使用 .json 扩展名。");
    await writeFile(targetPath, JSON.stringify(database.exportPortableData(), null, 2), "utf8");
  });
  ipcMain.handle("xpaw:import-data", async (_event, path: string, mode: "merge" | "skip-existing" | "duplicate") => importPortableData(path, mode));
  ipcMain.handle("xpaw:get-mode-profiles", () => ({ conversation: database.getModeProfileId("conversation"), roleplay: database.getModeProfileId("roleplay"), task: database.getModeProfileId("task") }));
  ipcMain.handle("xpaw:set-mode-profile", (_event, mode: InteractionMode, profileId: string) => database.setModeProfileId(mode, profileId));
  ipcMain.handle("xpaw:get-ollama-status", async () => ({ available: await isOllamaAvailable(), autostart: database.getSetting("ollama_autostart") !== "false" }));
  ipcMain.handle("xpaw:get-diagnostics", async () => buildDiagnostics());
  ipcMain.handle("xpaw:export-support-bundle", async (_event, targetPath: string) => {
    const failures = database.listTasks().filter((task) => task.status === "failed" || task.status === "cancelled").slice(0, 20).map((task) => ({ id: task.id, objective: task.objective, status: task.status, error: task.error, updatedAt: task.updatedAt }));
    const profiles = database.listModelProfiles().map((profile) => ({ name: profile.name, provider: profile.provider, modelId: profile.modelId, toolsEnabled: profile.toolsEnabled, local: profile.local }));
    await writeFile(targetPath, JSON.stringify({ diagnostics: await buildDiagnostics(), recentFailures: failures, modelProfiles: profiles }, null, 2), "utf8");
  });
  ipcMain.handle("xpaw:set-ollama-autostart", (_event, enabled: boolean) => database.setSetting("ollama_autostart", enabled ? "true" : "false"));
  ipcMain.handle("xpaw:start-ollama", async () => ({ available: await ensureOllamaRunning(), autostart: database.getSetting("ollama_autostart") !== "false" }));
  ipcMain.handle("xpaw:get-companion-state", () => database.getCompanionState(character.id));
  ipcMain.handle("xpaw:save-companion-state", (_event, state: Omit<CompanionState, "updatedAt">) => database.saveCompanionState(character.id, state));
  ipcMain.handle("xpaw:set-interaction-mode", (_event, mode: InteractionMode) => { interactionMode = mode; applyModeProfile(mode); agent = createAgent(character); });
  ipcMain.handle("xpaw:list-scene-checkpoints", () => database.listSceneCheckpoints(character.id));
  ipcMain.handle("xpaw:add-scene-checkpoint", (_event, title: string, summary: string, state: Omit<CompanionState, "updatedAt">) => database.addSceneCheckpoint(character.id, title, summary, state));
  ipcMain.handle("xpaw:delete-scene-checkpoint", (_event, id: number) => database.deleteSceneCheckpoint(id));
  ipcMain.handle("xpaw:restore-scene-checkpoint", (_event, id: number) => {
    const state = database.restoreSceneCheckpoint(id);
    if (!state) throw new Error("场景检查点不存在。");
    database.saveCompanionState(character.id, state);
    return database.getCompanionState(character.id);
  });
  ipcMain.handle("xpaw:list-scene-branches", () => database.listSceneBranches(character.id));
  ipcMain.handle("xpaw:create-scene-branch", (_event, name: string) => database.createSceneBranch(character.id, name, database.getCompanionState(character.id)));
  ipcMain.handle("xpaw:restore-scene-branch", (_event, id: number) => {
    const state = database.restoreSceneBranch(id);
    if (!state) throw new Error("场景分支不存在。");
    database.saveCompanionState(character.id, state);
    return database.getCompanionState(character.id);
  });
  ipcMain.handle("xpaw:delete-scene-branch", (_event, id: number) => database.deleteSceneBranch(id));
  ipcMain.handle("xpaw:get-usage", (_event, filter?: { modelId?: string; days?: number }) => database.getUsageSummary(filter?.modelId, filter?.days));
  ipcMain.handle("xpaw:get-memory", () => ({ profile: database.getUserProfile(), memories: database.listMemories() }));
  ipcMain.handle("xpaw:save-user-profile", (_event, profile: UserProfile) => database.saveUserProfile(profile));
  ipcMain.handle("xpaw:add-memory", (_event, memory: Omit<MemoryItem, "id" | "createdAt" | "updatedAt">) => database.addMemory(memory));
  ipcMain.handle("xpaw:update-memory", (_event, id: number, memory: Pick<MemoryItem, "category" | "content">) => database.updateMemory(id, memory));
  ipcMain.handle("xpaw:delete-memory", (_event, id: number) => database.deleteMemory(id));
  ipcMain.handle("xpaw:get-conversation-summary", (_event, id: number) => database.getConversationSummary(id));
  ipcMain.handle("xpaw:delete-conversation-summary", (_event, id: number) => database.deleteConversationSummary(id));
  ipcMain.handle("xpaw:list-knowledge", () => database.listKnowledgeDocuments());
  ipcMain.handle("xpaw:import-knowledge", (_event, filePath: string) => importKnowledgeFile(filePath));
  ipcMain.handle("xpaw:delete-knowledge", (_event, id: number) => database.deleteKnowledgeDocument(id));
  ipcMain.handle("xpaw:search-knowledge", (_event, query: string) => database.searchKnowledge(query));
  ipcMain.handle("xpaw:list-mcp-servers", () => database.listMcpServers());
  ipcMain.handle("xpaw:save-mcp-server", (_event, profile: Omit<McpServerProfile, "createdAt" | "updatedAt">) => database.upsertMcpServer(profile));
  ipcMain.handle("xpaw:delete-mcp-server", async (_event, id: string) => { await mcp.disconnect(id); database.deleteMcpServer(id); });
  ipcMain.handle("xpaw:list-mcp-tools", async (_event, id: string) => {
    const profile = database.listMcpServers().find((server) => server.id === id);
    if (!profile) throw new Error("MCP Server 不存在。");
    return mcp.listTools(profile, (toolName) => database.getMcpToolAuthorization(id, toolName));
  });
  ipcMain.handle("xpaw:set-mcp-tool-authorization", (_event, serverId: string, toolName: string, authorization: McpToolInfo["authorization"]) => database.setMcpToolAuthorization(serverId, toolName, authorization));
  ipcMain.handle("xpaw:test-mcp-tool", async (_event, serverId: string, toolName: string, args: Record<string, unknown>) => {
    const profile = database.listMcpServers().find((server) => server.id === serverId);
    if (!profile) throw new Error("MCP Server 不存在。");
    if (database.getMcpToolAuthorization(serverId, toolName) === "deny") throw new Error("该 MCP 工具已被拒绝。");
    return mcp.callTool(profile, toolName, args);
  });
  ipcMain.handle("xpaw:list-plugins", () => database.listPlugins());
  ipcMain.handle("xpaw:add-plugin", async (_event, path: string) => {
    const loaded = await plugins.loadManifest(path);
    database.upsertPlugin({ id: loaded.manifest.id, name: loaded.manifest.name, version: loaded.manifest.version, path: loaded.path, permissions: loaded.manifest.permissions, enabled: true });
  });
  ipcMain.handle("xpaw:delete-plugin", async (_event, id: string) => { await plugins.disconnect(id); database.deletePlugin(id); pluginTools.delete(id); });
  ipcMain.handle("xpaw:list-plugin-tools", async (_event, id: string) => {
    const profile = database.listPlugins().find((item) => item.id === id);
    if (!profile) throw new Error("插件不存在。");
    const tools = await plugins.listTools(profile, (toolName) => database.getPluginToolAuthorization(id, toolName));
    pluginTools.set(id, tools);
    return tools;
  });
  ipcMain.handle("xpaw:set-plugin-tool-authorization", (_event, pluginId: string, toolName: string, authorization: PluginToolInfo["authorization"]) => database.setPluginToolAuthorization(pluginId, toolName, authorization));
  ipcMain.handle("xpaw:list-tasks", () => database.listTasks());
  ipcMain.handle("xpaw:get-task-events", (_event, taskId: number) => database.getTaskEvents(taskId));
  ipcMain.handle("xpaw:rerun-task", async (_event, taskId: number) => {
    const task = database.listTasks().find((item) => item.id === taskId);
    if (!task) throw new Error("任务不存在。");
    return { objective: task.objective };
  });
  ipcMain.handle("xpaw:list-models", () => listLocalModels());
  ipcMain.handle("xpaw:list-profiles", () => database.listModelProfiles());
  ipcMain.handle("xpaw:get-model-capabilities", (_event, profileId: string) => database.getModelCapabilities(profileId));
  ipcMain.handle("xpaw:save-model-capabilities", (_event, profileId: string, capabilities: ModelCapabilities) => database.saveModelCapabilities(profileId, capabilities));
  ipcMain.handle("xpaw:save-profile", async (_event, input: { profile: Omit<ModelProfile, "createdAt" | "updatedAt">; apiKey?: string }) => {
    const { profile } = input;
    if (!profile?.id || !profile.name || !profile.baseUrl || !profile.modelId) throw new Error("模型档案字段不完整。");
    database.upsertModelProfile(profile);
    if (profile.provider === "openai-compatible" && input.apiKey !== undefined) vault.set(profile.id, input.apiKey);
    if (profile.id === activeProfile.id) {
      activeProfile = database.listModelProfiles().find((item) => item.id === profile.id)!;
      agent = createAgent(character);
    }
    return database.listModelProfiles();
  });
  ipcMain.handle("xpaw:select-profile", async (_event, id: string) => {
    const selected = database.listModelProfiles().find((profile) => profile.id === id);
    if (!selected) throw new Error("模型档案不存在。");
    if (!selected.local && !vault.get(selected.id)) throw new Error("该云端模型档案尚未配置 API Key。");
    activeProfile = selected;
    modelId = selected.modelId;
    agent = createAgent(character);
    conversationId = database.createConversation(character.id, "Desktop session");
    return { profileId: activeProfile.id };
  });
  ipcMain.handle("xpaw:test-profile", async (_event, input: { baseUrl: string; modelId: string; provider: string; apiKey?: string }) => {
    const client = new OpenAiCompatibleClient(input.baseUrl, { modelId: input.modelId, temperature: 0, maxTokens: 8, toolsEnabled: false }, input.apiKey);
    await client.chat([{ role: "user", content: "Reply with OK." }], []);
    return { ok: true };
  });
  ipcMain.handle("xpaw:select-model", async (_event, requestedModelId: string) => {
    if (!requestedModelId || typeof requestedModelId !== "string") throw new Error("A model name is required.");
    const models = await listLocalModels();
    if (!models.includes(requestedModelId)) throw new Error("The selected model is not installed in Ollama.");
    modelId = requestedModelId;
    database.upsertModelProfile({ ...activeProfile, modelId, name: `本地 ${modelId}` });
    activeProfile = database.listModelProfiles().find((profile) => profile.id === activeProfile.id)!;
    agent = createAgent(character);
    conversationId = database.createConversation(character.id, "Desktop session");
    return { modelId: activeProfile.modelId };
  });
  ipcMain.handle("xpaw:get-character", () => ({ id: character.id, name: character.name, description: character.description, role: character.identity.role, summary: character.identity.summary, tone: character.personality.speaking_style.tone }));
  ipcMain.handle("xpaw:list-character-cards", () => database.listCharacterCards());
  ipcMain.handle("xpaw:import-character-card", async (_event, path: string) => importCharacterCard(path));
  ipcMain.handle("xpaw:export-character-card", async (_event, id: string, targetPath: string) => {
    const stored = database.getCharacterCard(id);
    if (!stored) throw new Error("角色卡不存在。");
    const card = migrateCharacterCard(stored.card);
    await writeFile(targetPath, targetPath.toLowerCase().endsWith(".json") ? JSON.stringify(card, null, 2) : serializeCharacterCard(card), "utf8");
  });
  ipcMain.handle("xpaw:activate-character-card", (_event, id: string) => {
    const stored = database.getCharacterCard(id);
    if (!stored) throw new Error("角色卡不存在。");
    character = migrateCharacterCard(stored.card);
    applyCharacterOverride();
    agent = createAgent(character);
    conversationId = database.createConversation(character.id, "Desktop session");
    return { id: character.id, name: character.name };
  });
  ipcMain.handle("xpaw:create-character-card", (_event, card: unknown) => {
    const validated = migrateCharacterCard(card);
    database.upsertCharacterCard({ id: validated.id, name: validated.name, card: validated as unknown as Record<string, unknown> });
    return { id: validated.id, name: validated.name };
  });
  ipcMain.handle("xpaw:list-world-books", () => database.listWorldBooks());
  ipcMain.handle("xpaw:save-world-book", (_event, book: Omit<WorldBook, "createdAt" | "updatedAt">) => database.upsertWorldBook(book));
  ipcMain.handle("xpaw:delete-world-book", (_event, id: string) => database.deleteWorldBook(id));
  ipcMain.handle("xpaw:import-world-book", async (_event, path: string) => importWorldBookFile(path));
  ipcMain.handle("xpaw:export-world-book", async (_event, id: string, targetPath: string) => {
    const book = database.listWorldBooks().find((item) => item.id === id);
    if (!book) throw new Error("世界书不存在。");
    await writeFile(targetPath, JSON.stringify({ id: book.id, name: book.name, description: book.description, entries: book.entries }, null, 2), "utf8");
  });
  ipcMain.handle("xpaw:pick-open-file", async (_event, options?: { title?: string; filters?: Array<{ name: string; extensions: string[] }> }) => {
    const result = await dialog.showOpenDialog({ title: options?.title, filters: options?.filters, properties: ["openFile"] });
    return result.canceled || result.filePaths.length === 0 ? undefined : result.filePaths[0];
  });
  ipcMain.handle("xpaw:pick-save-file", async (_event, options?: { title?: string; defaultPath?: string }) => {
    const result = await dialog.showSaveDialog({ title: options?.title, defaultPath: options?.defaultPath });
    return result.canceled || !result.filePath ? undefined : result.filePath;
  });
  ipcMain.handle("xpaw:save-character", (_event, input: { name: string; description: string; role: string; summary: string; tone: string }) => {
    database.saveCharacterOverride({ characterId: character.id, ...input });
    character = { ...character, name: input.name, description: input.description, identity: { ...character.identity, role: input.role, summary: input.summary }, personality: { ...character.personality, speaking_style: { ...character.personality.speaking_style, tone: input.tone } } };
    agent = createAgent(character);
    return { id: character.id, ...input };
  });
  ipcMain.handle("xpaw:set-character-world-book", (_event, worldBookId: string | undefined) => {
    character = { ...character, world_book_id: worldBookId || undefined };
    database.upsertCharacterCard({ id: character.id, name: character.name, card: character as unknown as Record<string, unknown> });
    agent = createAgent(character);
  });
  createWindow();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
app.on("before-quit", () => database?.close());
