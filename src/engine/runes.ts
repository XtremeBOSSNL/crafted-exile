// Turn socketed rune / soul core effect text into modifier rolls, so their stats feed the
// item's computed properties (defences, weapon damage...). Rune effects are plain text in the
// data; we match each line against modifier templates, preferring this item class's own
// (local) modifiers, e.g. "20% increased Energy Shield" on boots -> local_energy_shield_+%.
import type { GameData } from './data';
import type { Item, ModRoll } from './item';
import { tryMatch } from './parser';

const cache = new Map<string, ModRoll[]>();
const localCands = new WeakMap<GameData, number[]>();

function candidates(gd: GameData, pageKey: string): number[][] {
  const page = gd.raw.pages[pageKey];
  const own = [...new Set(page.pool.map(([i]) => i))];
  let loc = localCands.get(gd);
  if (!loc) {
    loc = [];
    gd.mods.forEach((m, i) => { if (m.s?.some(([id]) => id.startsWith('local_'))) loc!.push(i); });
    localCands.set(gd, loc);
  }
  return [own, loc];
}

export function runeRolls(gd: GameData, pageKey: string, rune: string): ModRoll[] {
  const key = pageKey + '|' + rune;
  const hit = cache.get(key);
  if (hit) return hit;
  const text = gd.raw.pages[pageKey]?.sock?.[rune] ?? '';
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const out: ModRoll[] = [];
  const [own, loc] = candidates(gd, pageKey);
  let i = 0;
  while (i < lines.length) {
    let found: { m: number; v: number[]; n: number } | null = null;
    for (const list of [own, loc]) {
      for (const m of list) {
        const n = gd.mods[m].t.split('\n').filter((l) => l.trim()).length;
        if (!n) continue;
        const v = tryMatch(gd, m, lines, i);
        if (!v) continue;
        if (!found || n > found.n) found = { m, v, n };
      }
      if (found) break;
    }
    if (found) { out.push({ m: found.m, v: found.v.map((x, k) => x ?? gd.mods[found!.m].r[k]?.[1] ?? 0) }); i += found.n; }
    else i++;
  }
  cache.set(key, out);
  return out;
}

export function socketedRolls(gd: GameData, it: Item): ModRoll[] {
  const p = gd.bases[it.base].p;
  return (it.runes ?? []).flatMap((r) => runeRolls(gd, p, r));
}
