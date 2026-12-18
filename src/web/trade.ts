// Build an official trade2 search URL for the current item. Stat ids come from
// public/data/trade-stats.json (fetched at deploy time by the GitHub Action).
import type { Item } from '../engine';
import { gd, leagueName } from './state';

let statMap: Map<string, string> | null = null;
export async function loadTradeStats(url: string) {
  try {
    const j = await fetch(url).then((r) => (r.ok ? r.json() : null));
    if (!j) return;
    statMap = new Map();
    for (const grp of j.result ?? []) {
      for (const e of grp.entries ?? []) {
        if (!String(e.id).startsWith('explicit.')) continue;
        const k = norm(e.text);
        if (!statMap.has(k)) statMap.set(k, e.id);
      }
    }
  } catch { /* offline */ }
}

function norm(t: string) {
  return t.toLowerCase().replace(/[+-]?\d+(\.\d+)?/g, '#').replace(/\+#/g, '#').replace(/\s+/g, ' ').trim();
}

export function tradeUrl(it: Item): string {
  const g = gd.value!;
  const league = leagueName.value || 'Standard';
  const stats: { id: string; value?: { min: number } }[] = [];
  if (statMap) {
    for (const r of it.mods) {
      if (r.un || r.m < 0) continue;
      const mod = g.mods[r.m];
      const lines = mod.t.split('\n');
      lines.forEach((line) => {
        const id = statMap!.get(norm(line.replace(/\{\d+\}/g, '1')));
        if (!id) return;
        const tok = [...line.matchAll(/\{(\d+)\}/g)].map((m) => r.v[+m[1]]);
        const v = tok.length ? tok.reduce((a, b) => a + b, 0) / tok.length : undefined;
        stats.push(v !== undefined ? { id, value: { min: Math.floor(Math.abs(v) * 0.9) } } : { id });
      });
    }
  }
  const q: any = {
    query: {
      status: { option: 'online' },
      type: g.bases[it.base].n,
      stats: [{ type: 'and', filters: stats.map((s) => ({ id: s.id, value: s.value, disabled: false })) }],
      filters: { type_filters: { filters: { rarity: { option: it.rarity === 'unique' ? 'unique' : 'nonunique' } } } },
    },
    sort: { price: 'asc' },
  };
  return `https://www.pathofexile.com/trade2/search/poe2/${encodeURIComponent(league)}?q=${encodeURIComponent(JSON.stringify(q))}`;
}
