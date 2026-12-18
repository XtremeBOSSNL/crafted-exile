import { signal, computed } from '@preact/signals';
import {
  CraftEngine, CraftSession, DEFAULT_PRICES, GameData, Item, PriceTable, Unit, decodeShare, encodeShare, fromPayload,
  OMEN_BY_ID, newItem, parseItemText, toPayload,
} from '../engine';

export const gd = signal<GameData | null>(null);
export const eng = signal<CraftEngine | null>(null);
export const session = signal<CraftSession | null>(null);
export const tick = signal(0); // bump to re-render after session mutation
export const omens = signal<Set<string>>(new Set());
export const prices = signal<PriceTable>(DEFAULT_PRICES);
export const priceOverrides = signal<Record<string, number>>(load('ce.priceOverrides', {}));
export const unit = signal<Unit>(load('ce.unit', 'Exalted Orb'));
export const showTiers = signal<boolean>(load('ce.showTiers', true));
export const hoverPreview = signal<Item | null>(null);
export const toast = signal<{ msg: string; kind: 'info' | 'error' } | null>(null);
export const revealOpen = signal(false);
export const markMode = signal<string | null>(null); // forgemark currency waiting for a modifier choice
export const title = signal('');
export const leagueName = signal<string>('');

export const effectivePrices = computed<PriceTable>(() => ({
  ...prices.value,
  ex: { ...prices.value.ex, ...priceOverrides.value },
}));

export const item = computed(() => {
  tick.value;
  return session.value?.item ?? null;
});

export function load<T>(k: string, d: T): T {
  try {
    const v = localStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : d;
  } catch {
    return d;
  }
}
export function save(k: string, v: unknown) {
  try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ }
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function notify(msg: string, kind: 'info' | 'error' = 'info') {
  toast.value = { msg, kind };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.value = null), kind === 'error' ? 6000 : 2600);
}

export function bump() {
  tick.value++;
  persistCurrent();
}

// ---------------------------------------------------------------- session ops
export function newSession(base: number, ilvl: number) {
  const e = eng.value!;
  session.value = CraftSession.fresh(e, base, ilvl);
  title.value = '';
  bump();
}

export function startFromItem(it: Item) {
  const e = eng.value!;
  session.value = new CraftSession(e, it);
  title.value = '';
  bump();
}

export function applyCurrency(cid: string, extra: { p?: number; rr?: 1 } = {}) {
  const s = session.value;
  if (!s) return;
  const why = s.check(cid, [...omens.value]);
  if (why) { notify(why, 'error'); return; }
  try {
    const st = s.apply(cid, [...omens.value], extra);
    // consumed omens are removed from the "inventory"
    if (st.a.o?.length) {
      const used = new Set(st.used);
      const next = new Set(omens.value);
      for (const o of st.a.o) {
        const def = e_omenName(o);
        if (used.has(def)) next.delete(o);
      }
      omens.value = next;
    }
    if (st.log.length) notify(st.log.join(' · '));
    hoverPreview.value = null;
    bump();
  } catch (err) {
    notify(String((err as Error).message ?? err), 'error');
  }
}

function e_omenName(id: string) { return OMEN_BY_ID.get(id)?.name ?? id; }

export function undo() { if (session.value?.undo()) bump(); }
export function redo() { if (session.value?.redo()) bump(); }
export function jumpTo(i: number) { session.value?.jumpTo(i); bump(); }

export function pasteText(text: string): boolean {
  const g = gd.value!;
  const t = text.trim();
  const m = t.match(/[#&?]c=([A-Za-z0-9_-]+)/) ?? (/^[A-Za-z0-9_-]{24,}$/.test(t) ? [t, t] : null);
  if (m) { void loadShareCode(m[1]); return true; }
  if (!/Rarity:|Item Class:/i.test(t)) return false;
  try {
    const { item, warnings } = parseItemText(g, t);
    startFromItem(item);
    notify(warnings.length ? `Item loaded with notes: ${warnings.join(' ')}` : 'Item loaded from clipboard', warnings.length ? 'error' : 'info');
  } catch (err) {
    notify('Could not parse item: ' + (err as Error).message, 'error');
  }
  return true;
}

// ---------------------------------------------------------------- share + saves
export async function shareLink(): Promise<string> {
  const s = session.value!;
  const code = await encodeShare(toPayload(s, title.value || undefined));
  const url = new URL(location.href);
  url.hash = 'c=' + code;
  return url.toString();
}

export async function loadShareCode(code: string) {
  try {
    const p = await decodeShare(code);
    if (p.d !== gd.value!.version) notify(`Shared on game data ${p.d}; current is ${gd.value!.version}. Replay may differ.`, 'error');
    session.value = fromPayload(eng.value!, p);
    title.value = p.t ?? '';
    bump();
    notify('Craft loaded — every step replayed from its seed');
  } catch (err) {
    notify('Invalid share code: ' + (err as Error).message, 'error');
  }
}

export interface SavedCraft { id: string; title: string; date: number; code: string; base: string; steps: number }
export const saves = signal<SavedCraft[]>(load('ce.saves', []));

export async function saveCurrent(name?: string) {
  const s = session.value!;
  const code = await encodeShare(toPayload(s, name || title.value || undefined));
  const g = gd.value!;
  const entry: SavedCraft = {
    id: Math.random().toString(36).slice(2, 10),
    title: name || title.value || g.bases[s.item.base].n,
    date: Date.now(),
    code,
    base: g.bases[s.item.base].n,
    steps: s.steps.length,
  };
  saves.value = [entry, ...saves.value].slice(0, 200);
  save('ce.saves', saves.value);
  notify('Saved to this browser');
}
export function deleteSave(id: string) {
  saves.value = saves.value.filter((s) => s.id !== id);
  save('ce.saves', saves.value);
}

let persistTimer: ReturnType<typeof setTimeout> | undefined;
function persistCurrent() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(async () => {
    const s = session.value;
    if (!s) return;
    try {
      const code = await encodeShare(toPayload(s, title.value || undefined));
      save('ce.current', { code, spent: s.spent });
    } catch { /* ignore */ }
  }, 400);
}

export async function restoreCurrent(): Promise<boolean> {
  const c = load<{ code: string; spent: Record<string, number> } | null>('ce.current', null);
  if (!c) return false;
  try {
    const p = await decodeShare(c.code);
    if (p.d !== gd.value!.version) return false;
    const s = fromPayload(eng.value!, p);
    s.spent = c.spent ?? s.spent;
    session.value = s;
    title.value = p.t ?? '';
    tick.value++;
    return true;
  } catch {
    return false;
  }
}

export function defaultItem(g: GameData) {
  const b = g.findBase('Plate Belt') ?? g.findBase('Iron Ring') ?? 0;
  return newItem(g, b, 82);
}
