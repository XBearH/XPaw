import { useEffect, useState, type ReactElement } from "react";
import type { CharacterData, StoredCharacterCard, WorldBook, WorldBookEntry } from "./types.js";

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
