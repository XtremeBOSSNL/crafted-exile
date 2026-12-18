import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  deleteSave, gd, item, loadShareCode, newSession, notify, pasteText, saveCurrent, saves, session, shareLink, showTiers, save, tick, title,
} from '../state';

export function TopBar({ onPanel }: { onPanel: (p: string) => void }) {
  tick.value;
  const g = gd.value!;
  const it = item.value!;
  const classes = useMemo(() => [...new Set(g.bases.map((b) => b.c))].sort(), [g]);
  const [cls, setCls] = useState(g.bases[it.base].c);
  const [baseName, setBaseName] = useState(g.bases[it.base].n);
  const [ilvl, setIlvl] = useState(it.ilvl);
  useEffect(() => {
    setCls(g.bases[it.base].c); setBaseName(g.bases[it.base].n); setIlvl(it.ilvl);
  }, [it.base, it.ilvl]);
  const list = useMemo(() => g.bases.filter((b) => b.c === cls).sort((a, b) => b.dl - a.dl), [cls, g]);
  const create = (name = baseName, lvl = ilvl) => {
    const b = g.findBase(name);
    if (b === undefined) { notify('Pick a base from the list', 'error'); return; }
    newSession(b, Math.max(1, Math.min(100, lvl || 82)));
  };
  return (
    <header class="topbar">
      <div class="brand"><span class="logo">◆</span> Crafted<span>Exile</span></div>
      <div class="base-pick">
        <select value={cls} onChange={(e) => {
          const c = (e.target as HTMLSelectElement).value; setCls(c);
          const first = g.bases.filter((b) => b.c === c).sort((a, b) => b.dl - a.dl)[0];
          if (first) { setBaseName(first.n); create(first.n); }
        }}>
          {classes.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <input list="bases" value={baseName} onInput={(e) => setBaseName((e.target as HTMLInputElement).value)}
          onChange={(e) => { const v = (e.target as HTMLInputElement).value; if (g.findBase(v) !== undefined) create(v); }} placeholder="Base type" />
        <datalist id="bases">{list.map((b) => <option key={b.id} value={b.n}>{`lvl ${b.dl}`}</option>)}</datalist>
        <label class="ilvl">ilvl <input type="number" min={1} max={100} value={ilvl} onInput={(e) => setIlvl(+(e.target as HTMLInputElement).value)} onChange={() => create()} /></label>
        <button onClick={() => create()} title="Start over with a fresh normal item">New</button>
      </div>
      <div class="actions">
        <button onClick={async () => {
          try {
            const t = await navigator.clipboard.readText();
            if (!pasteText(t)) onPanel('paste');
          } catch { onPanel('paste'); }
        }} title="Copy an item in game with Ctrl+C (or Ctrl+Alt+C), then press Ctrl+V anywhere here">Paste item</button>
        <label class="toggle" title="Show prefix/suffix, tier and roll ranges (like holding Alt in game)">
          <input type="checkbox" checked={showTiers.value} onChange={(e) => { showTiers.value = (e.target as HTMLInputElement).checked; save('ce.showTiers', showTiers.value); }} /> Tiers
        </label>
        <button onClick={async () => {
          const url = await shareLink();
          history.replaceState(null, '', url);
          try { await navigator.clipboard.writeText(url); notify('Share link copied — it replays this exact craft'); } catch { prompt('Share link', url); }
        }}>Share</button>
        <button onClick={() => onPanel('saves')}>Saves</button>
        <button class="primary" onClick={() => onPanel('plan')} title="Find the cheapest way to craft target modifiers">Planner</button>
        <button onClick={() => onPanel('sim')} title="Monte-Carlo simulate your own crafting strategy">Simulate</button>
        <button onClick={() => onPanel('help')}>?</button>
      </div>
    </header>
  );
}

export function PastePanel({ close }: { close: () => void }) {
  const [t, setT] = useState('');
  return (
    <div class="panel-body">
      <p class="muted">Copy an item in game (hover it, <kbd>Ctrl</kbd>+<kbd>C</kbd>; <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>C</kbd> gives exact tiers) and paste it here — or just press <kbd>Ctrl</kbd>+<kbd>V</kbd> anywhere on the page. Share links work too.</p>
      <textarea rows={14} value={t} onInput={(e) => setT((e.target as HTMLTextAreaElement).value)} placeholder={'Item Class: Rings\nRarity: Rare\n...'} />
      <div class="row-end"><button class="primary" onClick={() => { if (pasteText(t)) close(); else notify('That does not look like an item or a share link', 'error'); }}>Load</button></div>
    </div>
  );
}

export function SavesPanel({ close }: { close: () => void }) {
  tick.value;
  const [name, setName] = useState(title.value);
  const s = session.value!;
  return (
    <div class="panel-body">
      <div class="save-row">
        <input value={name} placeholder="Name this craft" onInput={(e) => setName((e.target as HTMLInputElement).value)} />
        <button class="primary" onClick={() => { title.value = name; void saveCurrent(name); }}>Save current ({s.steps.length} steps)</button>
      </div>
      <p class="muted small">Saved in this browser only (localStorage) — no account. Use Share to send a craft to someone.</p>
      <div class="saves">
        {saves.value.length === 0 && <div class="muted">No saved crafts yet.</div>}
        {saves.value.map((sv) => (
          <div class="save-item" key={sv.id}>
            <div class="sv-main" onClick={() => { void loadShareCode(sv.code); close(); }}>
              <b>{sv.title}</b>
              <span class="muted small">{sv.base} · {sv.steps} steps · {new Date(sv.date).toLocaleString()}</span>
            </div>
            <button onClick={() => { const u = new URL(location.href); u.hash = 'c=' + sv.code; navigator.clipboard?.writeText(u.toString()); notify('Link copied'); }}>Link</button>
            <button class="danger" onClick={() => deleteSave(sv.id)}>✕</button>
          </div>
        ))}
      </div>
    </div>
  );
}
