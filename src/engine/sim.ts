// Headless strategy simulator. A strategy is a list of rules evaluated top-to-bottom on every
// iteration; the first rule whose condition matches is applied. The run stops when the target
// is reached, no rule matches, or the action budget runs out. Runs are seeded -> reproducible.
//
// This is the foundation for an optimiser: generate strategies, score them with runStrategy().

import type { GameData } from './data';
import { Item, counts, maxAffixes, newItem, sideOf } from './item';
import { CraftEngine, CraftSession } from './session';
import { PriceTable, DEFAULT_PRICES, totalCost } from './prices';
import { makeRng } from './rng';
import { parseItemText } from './parser';

export interface ModCond {
  family?: string; // mod family / group, e.g. "IncreasedLife"
  id?: string; // exact mod id or prefix of it, e.g. "IncreasedLife" matches IncreasedLife1..N
  text?: string; // case-insensitive substring of the mod template, e.g. "maximum life"
  side?: 'prefix' | 'suffix';
  minTier?: number; // 1 = best tier; minTier 2 accepts T1 and T2
  minLevel?: number; // mod level >= this
  min?: number; // first rolled value >= this
}

export interface Target { all?: ModCond[]; any?: ModCond[]; atLeast?: number; none?: ModCond[] }

export interface Cond {
  rarity?: string | string[];
  mods?: number | [number, number]; // explicit modifier count (exact or [min,max])
  prefixes?: number | [number, number];
  suffixes?: number | [number, number];
  openPrefix?: boolean;
  openSuffix?: boolean;
  has?: Target; // item satisfies this target
  lacks?: Target; // item does NOT satisfy this target
  unrevealed?: boolean;
  not?: Cond;
}

export interface Rule { if?: Cond; use: string; omens?: string[]; pick?: 'best' | number }

export interface Strategy {
  base: string;
  ilvl?: number;
  start?: string; // optional item text to start from
  target: Target;
  rules: Rule[];
  maxActions?: number;
}

export interface SimResult {
  runs: number;
  successes: number;
  successRate: number;
  avgActions: number;
  avgCostEx: number; // over all runs (failures included)
  costPerSuccessEx: number; // total spent / successes
  p50CostEx: number;
  p90CostEx: number;
  avgUsage: Record<string, number>;
  examples: Item[];
}

const inRange = (v: number, c?: number | [number, number]) =>
  c === undefined || (Array.isArray(c) ? v >= c[0] && v <= c[1] : v === c);

export function modMatches(gd: GameData, it: Item, idx: number, c: ModCond): boolean {
  const r = it.mods[idx];
  if (r.un || r.m < 0) return false;
  const m = gd.mods[r.m];
  if (c.family && !m.f.includes(c.family)) return false;
  if (c.id && !m.id.startsWith(c.id)) return false;
  if (c.text && !m.t.toLowerCase().includes(c.text.toLowerCase())) return false;
  if (c.side && m.g !== c.side) return false;
  if (c.minLevel && m.l < c.minLevel) return false;
  if (c.minTier) {
    const t = gd.tier(gd.bases[it.base].p, r.m);
    if (!t || t.tier > c.minTier) return false;
  }
  if (c.min !== undefined && Math.abs(r.v[0] ?? 0) < c.min) return false;
  return true;
}

export function satisfies(gd: GameData, it: Item, t: Target): boolean {
  const idx = it.mods.map((_, i) => i);
  const used = new Set<number>();
  for (const c of t.all ?? []) {
    const i = idx.find((k) => !used.has(k) && modMatches(gd, it, k, c));
    if (i === undefined) return false;
    used.add(i);
  }
  if (t.any?.length) {
    const n = t.any.filter((c) => idx.some((k) => !used.has(k) && modMatches(gd, it, k, c))).length;
    if (n < (t.atLeast ?? 1)) return false;
  }
  for (const c of t.none ?? []) if (idx.some((k) => modMatches(gd, it, k, c))) return false;
  return true;
}

export function condMatches(gd: GameData, it: Item, c?: Cond): boolean {
  if (!c) return true;
  if (c.rarity && !(Array.isArray(c.rarity) ? c.rarity : [c.rarity]).includes(it.rarity)) return false;
  const [p, s] = counts(gd, it);
  const [mp, ms] = maxAffixes(gd, it);
  if (!inRange(it.mods.length, c.mods)) return false;
  if (!inRange(p, c.prefixes)) return false;
  if (!inRange(s, c.suffixes)) return false;
  if (c.openPrefix !== undefined && (p < mp) !== c.openPrefix) return false;
  if (c.openSuffix !== undefined && (s < ms) !== c.openSuffix) return false;
  if (c.has && !satisfies(gd, it, c.has)) return false;
  if (c.lacks && satisfies(gd, it, c.lacks)) return false;
  if (c.unrevealed !== undefined && it.mods.some((r) => r.un) !== c.unrevealed) return false;
  if (c.not && condMatches(gd, it, c.not)) return false;
  return true;
}

export function startItem(eng: CraftEngine, s: Strategy): Item {
  if (s.start) return parseItemText(eng.gd, s.start).item;
  const b = eng.gd.findBase(s.base);
  if (b === undefined) throw new Error('Unknown base: ' + s.base);
  return newItem(eng.gd, b, s.ilvl ?? 82);
}

/** Run one craft attempt; returns the session so callers can inspect history. */
export function runOnce(eng: CraftEngine, s: Strategy, seed: number, start?: Item): { session: CraftSession; success: boolean } {
  const ses = new CraftSession(eng, start ?? startItem(eng, s), seed);
  ses.fast = true;
  const max = s.maxActions ?? 1000;
  for (let k = 0; k < max; k++) {
    if (satisfies(eng.gd, ses.item, s.target)) return { session: ses, success: true };
    const rule = s.rules.find((r) => condMatches(eng.gd, ses.item, r.if) && !ses.check(r.use, r.omens ?? []));
    if (!rule) break;
    const extra: { p?: number } = {};
    if (rule.use === 'reveal') {
      const opts = ses.revealChoices();
      let pick = typeof rule.pick === 'number' ? rule.pick : 0;
      if (rule.pick === 'best' || rule.pick === undefined) {
        // choose the option that satisfies the most target conditions
        let bestScore = -1;
        opts.forEach((mi, i) => {
          const tmp = ses.preview('reveal', rule.omens ?? [], { p: i });
          if (!tmp) return;
          const sc = scoreTarget(eng.gd, tmp, s.target);
          if (sc > bestScore) { bestScore = sc; pick = i; }
          void mi;
        });
      }
      extra.p = pick;
    }
    const cdef = eng.byId.get(rule.use);
    if (cdef?.interactiveMod) {
      // "modifier of your choice": mark the worst modifier that does not help the target
      const it = ses.item;
      const conds = [...(s.target.all ?? []), ...(s.target.any ?? [])];
      let best = -1, bestScore = Infinity;
      it.mods.forEach((_, i) => {
        if (cdef.interactiveMod!(eng.gd, it, i)) return;
        const useful = conds.some((c) => modMatches(eng.gd, it, i, c));
        const t = eng.gd.tier(eng.gd.bases[it.base].p, it.mods[i].m)?.tier ?? 9;
        const sc = (useful ? 1000 : 0) - t;
        if (sc < bestScore) { bestScore = sc; best = i; }
      });
      extra.p = typeof rule.pick === 'number' ? rule.pick : best;
    }
    ses.apply(rule.use, rule.omens ?? [], extra);
  }
  return { session: ses, success: satisfies(eng.gd, ses.item, s.target) };
}

/** fraction of target conditions met — used for greedy choices */
export function scoreTarget(gd: GameData, it: Item, t: Target): number {
  const conds = [...(t.all ?? []), ...(t.any ?? [])];
  if (!conds.length) return 0;
  let n = 0;
  for (const c of conds) if (it.mods.some((_, i) => modMatches(gd, it, i, c))) n++;
  return n / conds.length;
}

export function runStrategy(
  eng: CraftEngine, s: Strategy,
  opts: { runs?: number; seed?: number; prices?: PriceTable; keepExamples?: number } = {},
): SimResult {
  const runs = opts.runs ?? 1000;
  const prices = opts.prices ?? DEFAULT_PRICES;
  const master = makeRng(opts.seed ?? 1, 0, 7);
  const start = startItem(eng, s);
  let succ = 0, actions = 0, spent = 0;
  const costs: number[] = [];
  const usage: Record<string, number> = {};
  const examples: Item[] = [];
  for (let r = 0; r < runs; r++) {
    const { session, success } = runOnce(eng, s, (master.next() * 2 ** 32) >>> 0, start);
    const pc = session.pathCost();
    for (const [k, v] of Object.entries(pc)) usage[k] = (usage[k] ?? 0) + v;
    const c = totalCost(prices, pc).ex;
    costs.push(c);
    spent += c;
    actions += session.steps.length;
    if (success) {
      succ++;
      if (examples.length < (opts.keepExamples ?? 3)) examples.push(session.item);
    }
  }
  costs.sort((a, b) => a - b);
  for (const k of Object.keys(usage)) usage[k] /= runs;
  return {
    runs, successes: succ, successRate: succ / runs,
    avgActions: actions / runs, avgCostEx: spent / runs,
    costPerSuccessEx: succ ? spent / succ : Infinity,
    p50CostEx: costs[Math.floor(runs * 0.5)] ?? 0,
    p90CostEx: costs[Math.floor(runs * 0.9)] ?? 0,
    avgUsage: usage, examples,
  };
}

export { sideOf };
