// Exact next-roll probabilities for the mod pool (what would the next Exalt / Chaos add?)
import type { GameData } from './data';
import { eligibleMods, RollOpts } from './crafting';
import type { Item } from './item';
import { openSides } from './item';

export interface PoolRow { mod: number; weight: number; chance: number; side: 0 | 1 }

/** Chance of each mod being added by one "add a random modifier" roll with the given options. */
export function addChances(gd: GameData, it: Item, o: RollOpts = {}): PoolRow[] {
  const sides = o.sides ?? openSides(gd, it);
  const el = eligibleMods(gd, it, { ...o, sides });
  const total = el.reduce((s, [, w]) => s + w, 0);
  return el.map(([mod, weight]) => ({ mod, weight, chance: total ? weight / total : 0, side: (gd.mods[mod].g === 'prefix' ? 0 : 1) as 0 | 1 }))
    .sort((a, b) => b.chance - a.chance);
}

/** Pool for display even when the item is full: as if both sides were open. */
export function fullPool(gd: GameData, it: Item, minLevel = 0): PoolRow[] {
  const page = gd.page(it.base);
  const fams = new Set<string>();
  for (const r of it.mods) if (r.m >= 0) gd.mods[r.m].f.forEach((f) => fams.add(f));
  const rows: PoolRow[] = [];
  let tp = 0, ts = 0;
  for (const [i, w] of page.pool) {
    const m = gd.mods[i];
    if (m.l > it.ilvl || m.l < minLevel) continue;
    if (m.g !== 'prefix' && m.g !== 'suffix') continue;
    const side = m.g === 'prefix' ? 0 : 1;
    rows.push({ mod: i, weight: w, chance: 0, side });
    if (!m.f.some((f) => fams.has(f))) side ? (ts += w) : (tp += w);
  }
  for (const r of rows) {
    const blocked = gd.mods[r.mod].f.some((f) => fams.has(f));
    r.chance = blocked ? 0 : r.weight / ((r.side ? ts : tp) + 0 || 1);
  }
  return rows;
}
