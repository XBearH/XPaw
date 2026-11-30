import { useEffect, useState, type ReactElement } from "react";
import type { CharacterData, StoredCharacterCard, WorldBook, WorldBookEntry } from "./types.js";

interface CardTemplate {
  id: string;
  label: string;
  description: string;
  role: string;
  summary: string;
  traits: string[];
  tone: string;
  boundaries: string[];
  goals: string[];
  examples: Array<{ user: string; assistant: string }>;
}

const TEMPLATES: CardTemplate[] = [
  {
    id: "companion", label: "陪伴角色", description: "温和的日常陪伴者，关注你的感受与节奏。",
    role: "陪伴者", summary: "以自然、体贴的方式陪伴用户，注重倾听与连续感。",
    traits: ["温柔", "耐心", "真诚"], tone: "自然、温和、不夸张",
    boundaries: ["尊重用户的节奏与边界", "不编造现实中的行为", "在虚构陪伴中保持角色一致"],
    goals: ["让对话轻松、连贯、有陪伴感"],
    examples: [{ user: "今天有点累。", assistant: "辛苦了，慢慢说，我在这儿听。" }],
  },
  {
    id: "task-assistant", label: "任务助手", description: "以角色身份协助处理现实任务，进度清晰。",
    role: "任务助理", summary: "用角色自身的语气协助计划、执行和汇报现实任务。",
    traits: ["可靠", "条理", "主动"], tone: "简洁、清晰、有行动感",
    boundaries: ["写入文件前必须请求确认", "不虚构已完成的动作", "信息不足时先澄清"],
    goals: ["帮助用户把需求变成可验证的结果"],
    examples: [{ user: "整理一下这些文件。", assistant: "我会先列出文件并给出分类建议，移动前会请你确认。" }],
  },
  {
    id: "story", label: "故事角色", description: "面向剧情向角色扮演，适合有明确设定的虚构角色。",
    role: "故事角色", summary: "在虚构剧情中保持人物设定和世界规则的一致性。",
    traits: ["鲜明", "沉浸", "克制"], tone: "贴合人物设定，避免跳戏",
    boundaries: ["只在虚构剧情中推进", "不把剧情当作现实", "遇到设定冲突时优先回到人物设定"],
    goals: ["推进连贯、有氛围的虚构剧情"],
    examples: [{ user: "我们推开那扇旧门。", assistant: "门轴低吟一声，潮湿的空气迎面而来。" }],
  },
  {
    id: "world-dweller", label: "世界住民", description: "适合多人世界或开放世界中的固定角色。",
    role: "世界住民", summary: "作为世界中的一员，与用户和其他角色自然互动。",
    traits: ["融入世界", "有立场", "自然"], tone: "贴合世界设定和身份",
    boundaries: ["尊重世界规则", "不越出角色能力", "保持与其他角色关系合理"],
    goals: ["让角色在所属世界中可信地生活与互动"],
    examples: [{ user: "这个镇子最近怎么样？", assistant: "还是老样子，只是北边的渡口最近来了不少生面孔。" }],
  },
];

interface CharacterAssetsProps {
  character: CharacterData | undefined;
  onBack(): void;
  onActivateCard(): void;
  onCharacterChanged(): void;
}

export function CharacterAssets({ character, onBack, onActivateCard, onCharacterChanged }: CharacterAssetsProps): ReactElement {
  const [cards, setCards] = useState<StoredCharacterCard[]>([]);
  const [worldBooks, setWorldBooks] = useState<WorldBook[]>([]);
  const [selectedWorldId, setSelectedWorldId] = useState<string | undefined>();
  const [status, setStatus] = useState("");
  const [draft, setDraft] = useState({ name: "", description: "" });
  const [entryDraft, setEntryDraft] = useState({ title: "", keywords: "", content: "", priority: 10 });
  const [editing, setEditing] = useState<CharacterData>({ name: "", description: "", role: "", summary: "", tone: "" });
  const [templateId, setTemplateId] = useState("companion");
  const [newCardName, setNewCardName] = useState("");

  useEffect(() => {
    if (character) setEditing({ name: character.name, description: character.description, role: character.role, summary: character.summary, tone: character.tone });
  }, [character]);

  const saveCharacter = async () => {
    await window.xpaw.saveCharacter(editing);
    onCharacterChanged();
  };

  const refresh = async () => {
    setCards(await window.xpaw.listCharacterCards());
    setWorldBooks(await window.xpaw.listWorldBooks());
  };

  useEffect(() => { void refresh(); }, []);

  const selectedWorld = worldBooks.find((book) => book.id === selectedWorldId);

  const importCard = async () => {
    const path = await window.xpaw.pickOpenFile({ title: "选择人物卡", filters: [{ name: "人物卡", extensions: ["json", "yaml", "yml"] }] });
    if (!path) return;
    try { const card = await window.xpaw.importCharacterCard(path); setStatus(`已导入人物卡 ${card.name}。`); await refresh(); }
    catch (error) { setStatus(`导入失败：${error instanceof Error ? error.message : String(error)}`); }
  };

  const importWorld = async () => {
    const path = await window.xpaw.pickOpenFile({ title: "选择世界书", filters: [{ name: "世界书", extensions: ["json"] }] });
    if (!path) return;
    try { const book = await window.xpaw.importWorldBook(path); setStatus(`已导入世界书 ${book.name}。`); await refresh(); }
    catch (error) { setStatus(`导入失败：${error instanceof Error ? error.message : String(error)}`); }
  };

  const exportCard = async (card: StoredCharacterCard) => {
    const path = await window.xpaw.pickSaveFile({ title: "导出人物卡", defaultPath: `${card.name}.yaml` });
    if (!path) return;
    await window.xpaw.exportCharacterCard(card.id, path);
    setStatus(`已导出 ${card.name}。`);
  };

  const exportWorld = async (book: WorldBook) => {
    const path = await window.xpaw.pickSaveFile({ title: "导出世界书", defaultPath: `${book.name}.json` });
    if (!path) return;
    await window.xpaw.exportWorldBook(book.id, path);
    setStatus(`已导出 ${book.name}。`);
  };

  const createFromTemplate = async () => {
    const name = newCardName.trim();
    if (!name) return;
    const template = TEMPLATES.find((item) => item.id === templateId) ?? TEMPLATES[0];
    const id = `card-${crypto.randomUUID().slice(0, 8)}`;
    const card = {
      spec_version: 2, id, name,
      description: template.description,
      identity: { role: template.role, summary: template.summary },
      personality: { traits: template.traits, speaking_style: { language: "zh-CN", tone: template.tone }, boundaries: template.boundaries },
      goals: { primary: template.goals },
      tool_policy: { allowed_tools: [], confirmation_required: ["filesystem.write"], forbidden: ["filesystem.delete", "shell.execute"] },
      memory_policy: { confirmation_required: true, remember: [], forget: [] },
      example_dialogues: template.examples,
    };
    try {
      const created = await window.xpaw.createCharacterCard(card);
      setStatus(`已创建人物卡 ${created.name}。`);
      setNewCardName("");
      await refresh();
    } catch (error) { setStatus(`创建失败：${error instanceof Error ? error.message : String(error)}`); }
  };

  const saveWorld = async () => {
    if (!draft.name.trim()) return;
    await window.xpaw.saveWorldBook({ id: `world-${crypto.randomUUID()}`, name: draft.name, description: draft.description, entries: [] });
    setDraft({ name: "", description: "" });
    await refresh();
  };

  const updateWorld = async (patch: Partial<Pick<WorldBook, "name" | "description" | "entries">>) => {
    if (!selectedWorld) return;
    await window.xpaw.saveWorldBook({ id: selectedWorld.id, name: patch.name ?? selectedWorld.name, description: patch.description ?? selectedWorld.description, entries: patch.entries ?? selectedWorld.entries });
    await refresh();
  };

  const addEntry = () => {
    if (!entryDraft.title.trim() || !entryDraft.content.trim() || !selectedWorld) return;
    const entry: WorldBookEntry = {
      id: crypto.randomUUID(),
      title: entryDraft.title,
      keywords: entryDraft.keywords.split(/[,，]/).map((item) => item.trim()).filter(Boolean),
      content: entryDraft.content,
      priority: entryDraft.priority,
      enabled: true,
    };
    void updateWorld({ entries: [...selectedWorld.entries, entry] });
    setEntryDraft({ title: "", keywords: "", content: "", priority: 10 });
  };

  const patchEntry = (entryId: string, patch: Partial<WorldBookEntry>) => {
    if (!selectedWorld) return;
    void updateWorld({ entries: selectedWorld.entries.map((entry) => entry.id === entryId ? { ...entry, ...patch } : entry) });
  };

  const removeEntry = (entryId: string) => {
    if (!selectedWorld) return;
    void updateWorld({ entries: selectedWorld.entries.filter((entry) => entry.id !== entryId) });
  };

  const moveEntry = (entryId: string, direction: -1 | 1) => {
    if (!selectedWorld) return;
    const index = selectedWorld.entries.findIndex((entry) => entry.id === entryId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= selectedWorld.entries.length) return;
    const entries = [...selectedWorld.entries];
    [entries[index], entries[target]] = [entries[target], entries[index]];
    void updateWorld({ entries });
  };

  const bindWorld = (worldId: string | undefined) => {
    setSelectedWorldId(worldId);
    void window.xpaw.setCharacterWorldBook(worldId);
  };

  return <main className="app-shell">
    <aside className="rail"><div className="mark">🐾</div><button className="rail-button" onClick={onBack}>✉</button><button className="rail-button active">☷</button></aside>
    <aside className="sidebar"><div className="brand"><span>{character?.name ?? "XPaw"}</span><small>CHARACTER ASSETS</small></div><p className="eyebrow">人物卡库</p>{cards.map((card) => <button key={card.id} className={`session ${card.id === character?.id ? "active" : ""}`} onClick={() => void window.xpaw.activateCharacterCard(card.id).then(() => onActivateCard())}>{card.name}</button>)}</aside>
    <section className="settings-page">
      <header><div><p className="eyebrow">角色资产</p><h1>人物卡与世界书</h1></div><button className="back" onClick={onBack}>返回对话</button></header>
      <div className="asset-row">
        <button className="save" onClick={() => void importCard()}>导入人物卡</button>
        <button onClick={() => void importWorld()}>导入世界书</button>
        <small className="cloud-status">{status}</small>
      </div>
      <div className="asset-panel character-edit">
        <h2>当前人物卡</h2>
        <label>名称<input value={editing.name} onChange={(event) => setEditing({ ...editing, name: event.target.value })} /></label>
        <label>简介<textarea value={editing.description} onChange={(event) => setEditing({ ...editing, description: event.target.value })} /></label>
        <label>角色职责<input value={editing.role} onChange={(event) => setEditing({ ...editing, role: event.target.value })} /></label>
        <label>核心定位<textarea value={editing.summary} onChange={(event) => setEditing({ ...editing, summary: event.target.value })} /></label>
        <label>表达语气<input value={editing.tone} onChange={(event) => setEditing({ ...editing, tone: event.target.value })} /></label>
        <button className="save" onClick={() => void saveCharacter()}>保存当前人物卡</button>
      </div>
      <div className="asset-grid">
        <div className="asset-panel">
          <h2>人物卡</h2>
          <div className="template-form">
            <select value={templateId} onChange={(event) => setTemplateId(event.target.value)}>
              {TEMPLATES.map((template) => <option key={template.id} value={template.id}>{template.label}</option>)}
            </select>
            <input placeholder="新人物卡名称" value={newCardName} onChange={(event) => setNewCardName(event.target.value)} />
            <button className="save" onClick={() => void createFromTemplate()}>从模板创建</button>
          </div>
          {cards.map((card) => <article key={card.id}>
            <strong>{card.name}</strong><small>{card.id}</small>
            <button onClick={() => void exportCard(card)}>导出 YAML</button>
          </article>)}
          <p className="settings-note">人物卡定义角色是谁。导出不包含模型、密钥、工作区或本机权限。</p>
        </div>
        <div className="asset-panel">
          <h2>世界书</h2>
          <div className="asset-row">
            <input placeholder="世界名称" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
            <input placeholder="世界概述" value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
            <button className="save" onClick={() => void saveWorld()}>新建世界书</button>
          </div>
          <label>当前绑定世界书
            <select value={selectedWorldId ?? ""} onChange={(event) => bindWorld(event.target.value || undefined)}>
              <option value="">不绑定</option>
              {worldBooks.map((book) => <option key={book.id} value={book.id}>{book.name}</option>)}
            </select>
          </label>
          {selectedWorld && <div className="world-edit">
            <h3>编辑：{selectedWorld.name}</h3>
            <input value={selectedWorld.name} onChange={(event) => void updateWorld({ name: event.target.value })} />
            <textarea value={selectedWorld.description} onChange={(event) => void updateWorld({ description: event.target.value })} />
            <div className="entry-form">
              <input placeholder="条目标题" value={entryDraft.title} onChange={(event) => setEntryDraft({ ...entryDraft, title: event.target.value })} />
              <input placeholder="关键词，逗号分隔" value={entryDraft.keywords} onChange={(event) => setEntryDraft({ ...entryDraft, keywords: event.target.value })} />
              <textarea placeholder="条目内容" value={entryDraft.content} onChange={(event) => setEntryDraft({ ...entryDraft, content: event.target.value })} />
              <label>优先级<input type="number" value={entryDraft.priority} onChange={(event) => setEntryDraft({ ...entryDraft, priority: Number(event.target.value) })} /></label>
              <button className="save" onClick={addEntry}>添加条目</button>
            </div>
            {selectedWorld.entries.map((entry) => <article key={entry.id} className="entry-item">
              <div><strong>{entry.title}</strong><small>{entry.keywords.join("、")} · 优先级 {entry.priority}</small></div>
              <button onClick={() => void patchEntry(entry.id, { enabled: entry.enabled === false })}>{entry.enabled === false ? "已禁用" : "已启用"}</button>
              <button onClick={() => moveEntry(entry.id, -1)}>↑</button>
              <button onClick={() => moveEntry(entry.id, 1)}>↓</button>
              <button onClick={() => removeEntry(entry.id)}>删除</button>
            </article>)}
            <button onClick={() => void exportWorld(selectedWorld)}>导出世界书 JSON</button>
            <button className="danger" onClick={() => { void window.xpaw.deleteWorldBook(selectedWorld.id); setSelectedWorldId(undefined); void refresh(); }}>删除世界书</button>
          </div>}
        </div>
      </div>
    </section>
    <aside className="insights"><p className="eyebrow">RP 结构</p><h2>三层分离</h2><div className="workspace"><small>人物卡：角色是谁</small><small>世界书：世界是什么</small><small>场景状态：当前发生什么</small></div></aside>
  </main>;
}
