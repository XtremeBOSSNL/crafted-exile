// A crafting session: start item + seed + ordered list of actions.
// Every action draws its randomness from rng(seed, nonce) where nonce is a counter that only
// ever goes up (undone actions burn their nonce). That gives us:
//  - undo + retry produces a *new* outcome (practice mode feels like the game)
//  - a share link = seed + start item + [action, nonce] list reproduces the craft exactly
//  - Hinekora's Lock preview = run the next action with the next nonce on a clone

import type { GameData } from './data';
import { ApplyCtx, CurrencyDef, OMEN_BY_ID, buildCurrencies, revealOptions } from './crafting';
import { Item, ModRoll, cloneItem, newItem } from './item';
import { makeRng, randomSeed } from './rng';

export interface Action {
  c: string; // currency id
  o?: string[]; // omens active
  n: number; // nonce
  p?: number; // reveal pick
  rr?: 1; // reveal reroll (abyssal echoes)
}

export interface Step {
  a: Action;
  item: Item; // state after
  used: string[]; // currency + omens consumed (names)
  added: ModRoll[];
  removed: ModRoll[];
  log: string[];
}

export class CraftEngine {
  readonly gd: GameData;
  readonly currencies: CurrencyDef[];
  readonly byId: Map<string, CurrencyDef>;
  constructor(gd: GameData) {
    this.gd = gd;
    this.currencies = buildCurrencies(gd);
    this.byId = new Map(this.currencies.map((c) => [c.id, c]));
  }

  check(item: Item, cid: string, omens: string[] = []): string | null {
    const c = this.byId.get(cid);
    if (!c) return 'Unknown currency';
    return c.check(this.gd, item, { omens: new Set(omens), used: [], log: [] });
  }

  /** Apply an action to a copy of the item. Throws if not applicable. */
  run(item: Item, a: Action, seed: number): { item: Item; ctx: ApplyCtx } {
    const c = this.byId.get(a.c);
    if (!c) throw new Error('Unknown currency ' + a.c);
    const ctx: ApplyCtx = { omens: new Set(a.o ?? []), used: [], log: [], pick: a.p, reroll: !!a.rr };
    const why = c.check(this.gd, item, ctx);
    if (why) throw new Error(`${c.name}: ${why}`);
    const out = cloneItem(item);
    const wasForesee = out.foresee;
    c.apply(this.gd, out, ctx, makeRng(seed, a.n));
    if (wasForesee && c.id !== 'hinekora') out.foresee = false;
    return { item: out, ctx };
  }

  revealChoices(item: Item, seed: number, nonce: number, reroll = false): number[] {
    const rng = makeRng(seed, nonce);
    let opts = revealOptions(this.gd, item, rng);
    if (reroll) opts = revealOptions(this.gd, item, rng);
    return opts;
  }
}

function diffMods(a: Item, b: Item) {
  const key = (r: ModRoll) => `${r.m}|${r.un ? 'u' + r.side : ''}|${r.fm ?? ''}|${r.fr ?? ''}`;
  const am = new Map<string, number>(), bm = new Map<string, number>();
  for (const r of a.mods) am.set(key(r), (am.get(key(r)) ?? 0) + 1);
  for (const r of b.mods) bm.set(key(r), (bm.get(key(r)) ?? 0) + 1);
  const added: ModRoll[] = [], removed: ModRoll[] = [];
  for (const r of b.mods) {
    const k = key(r);
    if ((am.get(k) ?? 0) > 0) am.set(k, am.get(k)! - 1);
    else added.push(r);
  }
  for (const r of a.mods) {
    const k = key(r);
    if ((bm.get(k) ?? 0) > 0) bm.set(k, bm.get(k)! - 1);
    else removed.push(r);
  }
  return { added, removed };
}

export class CraftSession {
  readonly eng: CraftEngine;
  seed: number;
  nonce = 0;
  start: Item;
  steps: Step[] = [];
  redoStack: Step[] = [];
  spent: Record<string, number> = {}; // everything ever consumed, incl. undone steps
  fast = false; // headless sims: skip per-step mod diffs

  constructor(eng: CraftEngine, start: Item, seed = randomSeed()) {
    this.eng = eng;
    this.start = start;
    this.seed = seed;
  }

  static fresh(eng: CraftEngine, base: number, ilvl: number, seed?: number) {
    return new CraftSession(eng, newItem(eng.gd, base, ilvl), seed);
  }

  get item(): Item {
    return this.steps.length ? this.steps[this.steps.length - 1].item : this.start;
  }

  check(cid: string, omens: string[] = []) {
    return this.eng.check(this.item, cid, omens);
  }

  /** Relevant omens: only those this currency cares about are attached to the action. */
  relevantOmens(cid: string, omens: string[]) {
    const c = this.eng.byId.get(cid);
    return omens.filter((o) => c?.omens?.includes(o)).sort();
  }

  preview(cid: string, omens: string[] = [], extra: Partial<Action> = {}): Item | null {
    try {
      return this.eng.run(this.item, { c: cid, o: this.relevantOmens(cid, omens), n: this.nonce, ...extra }, this.seed).item;
    } catch {
      return null;
    }
  }

  revealChoices(reroll = false) {
    return this.eng.revealChoices(this.item, this.seed, this.nonce, reroll);
  }

  apply(cid: string, omens: string[] = [], extra: Partial<Action> = {}): Step {
    const a: Action = { c: cid, n: this.nonce, ...extra };
    const o = this.relevantOmens(cid, omens);
    if (o.length) a.o = o;
    return this.applyAction(a);
  }

  applyAction(a: Action): Step {
    const before = this.item;
    const { item, ctx } = this.eng.run(before, a, this.seed);
    this.nonce = Math.max(this.nonce, a.n) + 1;
    const c = this.eng.byId.get(a.c)!;
    const used = c.id === 'reveal' ? [] : [c.name];
    for (const o of ctx.used) used.push(OMEN_BY_ID.get(o)?.name ?? o);
    for (const u of used) this.spent[u] = (this.spent[u] ?? 0) + 1;
    const { added, removed } = this.fast ? { added: [], removed: [] } : diffMods(before, item);
    const step: Step = { a, item, used, added, removed, log: ctx.log };
    this.steps.push(step);
    this.redoStack = [];
    return step;
  }

  undo(): boolean {
    const s = this.steps.pop();
    if (!s) return false;
    this.redoStack.push(s);
    return true;
  }

  redo(): boolean {
    const s = this.redoStack.pop();
    if (!s) return false;
    this.steps.push(s);
    return true;
  }

  /** Go back to the state after step i (-1 = start) */
  jumpTo(i: number) {
    while (this.steps.length - 1 > i) this.undo();
  }

  /** Consumed currency along the current path (what the item "cost") */
  pathCost(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const s of this.steps) for (const u of s.used) out[u] = (out[u] ?? 0) + 1;
    return out;
  }
}
