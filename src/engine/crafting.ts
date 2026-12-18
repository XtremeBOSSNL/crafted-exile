// Crafting mechanics: currencies, omens, essences, desecration.
// Everything here is DOM-free so it runs in the browser, in a Web Worker and in Node (headless sims).

import type { GameData, RawMod } from './data';
import {
  FORGEMARK_NAMES, Item, ModRoll, cloneItem, counts, familiesOn, isPlaceholder, maxAffixes, maxSockets, openSides, rareName, rollValues, sideOf, tagsOn,
} from './item';
import type { Rng } from './rng';

// ---------------------------------------------------------------- context
export interface ApplyCtx {
  omens: Set<string>; // active omens
  used: string[]; // filled with consumed omen ids
  pick?: number; // reveal choice
  reroll?: boolean; // reveal: use Abyssal Echoes reroll
  log: string[]; // human readable notes ("Vaal: no change")
}

export interface CurrencyDef {
  id: string;
  name: string; // in-game name (also used for icons + prices)
  group: 'basic' | 'greater' | 'perfect' | 'essence' | 'alloy' | 'desecration' | 'corruption' | 'special' | 'quality' | 'catalyst' | 'augment' | 'forgemark';
  interactiveMod?: (gd: GameData, it: Item, idx: number) => string | null; // 'choose a modifier' currencies
  desc: string;
  omens?: string[]; // omens that modify this currency
  check(gd: GameData, it: Item, ctx: ApplyCtx): string | null; // null = usable; else reason
  apply(gd: GameData, it: Item, ctx: ApplyCtx, rng: Rng): void;
  interactive?: 'reveal';
}

export interface OmenDef { id: string; name: string; desc: string; for: string }

// ---------------------------------------------------------------- mod rolling
export interface RollOpts {
  sides?: (0 | 1)[]; // allowed sides
  minLevel?: number;
  maxLevel?: number;
  tags?: Set<string>; // homogenising: require tag overlap
  extraFamilies?: Set<string>; // families that are blocked in addition to those on the item
  pool?: [number, number][]; // override pool
}

// fast family-blocking via a generation-stamped array (no Set allocation per roll)
let famStamp: Int32Array | null = null;
let famGen = 1;
function markBlocked(gd: GameData, it: Item, extra?: Set<string>): number {
  if (!famStamp || famStamp.length < gd.famId.size) famStamp = new Int32Array(gd.famId.size + 16);
  const g = ++famGen;
  for (const r of it.mods) if (r.m >= 0) for (const f of gd.modFams[r.m]) famStamp[f] = g;
  if (extra) for (const f of extra) { const id = gd.famId.get(f); if (id !== undefined) famStamp[id] = g; }
  return g;
}

/** Walk every modifier that could be added; returns total weight. cb receives (modIndex, weight). */
function scanEligible(gd: GameData, it: Item, o: RollOpts, cb?: (i: number, w: number) => boolean | void): number {
  const open = o.sides ?? openSides(gd, it);
  const okP = open.includes(0), okS = open.includes(1);
  if (!okP && !okS) return 0;
  const g = markBlocked(gd, it, o.extraFamilies);
  const st = famStamp!;
  const minL = o.minLevel ?? 0, maxL = Math.min(o.maxLevel ?? 999, it.ilvl);
  let total = 0;
  if (o.pool) {
    for (const [i, w] of o.pool) {
      const m = gd.mods[i];
      const side = m.g === 'prefix' ? 0 : m.g === 'suffix' ? 1 : -1;
      if (side < 0 || (side === 0 ? !okP : !okS) || m.l > maxL || m.l < minL) continue;
      if (gd.modFams[i].some((f) => st[f] === g)) continue;
      if (o.tags && !m.tg.some((t) => o.tags!.has(t))) continue;
      total += w;
      if (cb && cb(i, w)) break;
    }
    return total;
  }
  const c = gd.compiled(gd.bases[it.base].p);
  outer: for (let k = 0; k < c.n; k++) {
    const lv = c.lvl[k];
    if (lv > maxL || lv < minL) continue;
    if (c.side[k] === 0 ? !okP : !okS) continue;
    const fs = c.fam[k];
    for (let j = 0; j < fs.length; j++) if (st[fs[j]] === g) continue outer;
    if (o.tags && !gd.mods[c.idx[k]].tg.some((t) => o.tags!.has(t))) continue;
    total += c.w[k];
    if (cb && cb(c.idx[k], c.w[k])) break;
  }
  return total;
}

export function eligibleMods(gd: GameData, it: Item, o: RollOpts = {}): [number, number][] {
  const out: [number, number][] = [];
  scanEligible(gd, it, o, (i, w) => { out.push([i, w]); });
  return out;
}

export function hasEligible(gd: GameData, it: Item, o: RollOpts = {}): boolean {
  let found = false;
  scanEligible(gd, it, o, () => (found = true));
  return found;
}

export function addRandomMod(gd: GameData, it: Item, rng: Rng, o: RollOpts = {}): ModRoll | null {
  const open = openSides(gd, it);
  const sides = (o.sides ?? [0, 1]).filter((s) => open.includes(s as 0 | 1)) as (0 | 1)[];
  if (!sides.length) return null;
  const oo = { ...o, sides };
  const total = scanEligible(gd, it, oo);
  if (total <= 0) return null;
  let r = rng.next() * total;
  let pick = -1;
  scanEligible(gd, it, oo, (i, w) => { r -= w; if (r < 0) { pick = i; return true; } pick = i; });
  if (pick < 0) return null;
  const roll = rollValues(gd, pick, rng);
  it.mods.push(roll);
  return roll;
}

function sortMods(gd: GameData, it: Item) {
  it.mods.sort((a, b) => {
    const sa = sideOf(gd, a), sb = sideOf(gd, b);
    if (sa !== sb) return sa - sb;
    return 0;
  });
}

function removable(gd: GameData, it: Item, side?: 0 | 1, onlyDesecrated = false): number[] {
  const out: number[] = [];
  it.mods.forEach((r, i) => {
    if (r.fr) return;
    if (side !== undefined && sideOf(gd, r) !== side) return;
    if (onlyDesecrated && !r.ds && !r.un) return;
    out.push(i);
  });
  return out;
}

function removeAt(it: Item, idx: number[]) {
  const set = new Set(idx);
  it.mods = it.mods.filter((_, i) => !set.has(i));
}

// side restriction from a sinistral/dextral omen pair
function omenSide(ctx: ApplyCtx, sin: string, dex: string): 0 | 1 | undefined {
  if (ctx.omens.has(sin) && !ctx.omens.has(dex)) return 0;
  if (ctx.omens.has(dex) && !ctx.omens.has(sin)) return 1;
  return undefined;
}

function use(ctx: ApplyCtx, ...omens: string[]) {
  for (const o of omens) if (ctx.omens.has(o) && !ctx.used.includes(o)) ctx.used.push(o);
}

// ---------------------------------------------------------------- common checks
function modifiable(it: Item): string | null {
  if (it.mirrored) return 'Mirrored items cannot be modified';
  if (it.sanctified) return 'Sanctified items cannot be modified';
  if (it.corrupted) return 'Corrupted items cannot be modified';
  return null;
}

// ---------------------------------------------------------------- currency builders

function transmute(id: string, name: string, minLevel: number, group: CurrencyDef['group']): CurrencyDef {
  return {
    id, name, group,
    desc: `Upgrades a Normal item to a Magic item with 1 modifier${minLevel ? ` (min modifier level ${minLevel})` : ''}`,
    check(gd, it) {
      return modifiable(it) ?? (it.rarity !== 'normal' ? 'Requires a Normal item' : null);
    },
    apply(gd, it, ctx, rng) {
      it.rarity = 'magic';
      if (!addRandomMod(gd, it, rng, { minLevel })) ctx.log.push('No eligible modifier');
      sortMods(gd, it);
    },
  };
}

function augment(id: string, name: string, minLevel: number, group: CurrencyDef['group']): CurrencyDef {
  return {
    id, name, group,
    desc: `Augments a Magic item with a new random modifier${minLevel ? ` (min modifier level ${minLevel})` : ''}`,
    check(gd, it) {
      const m = modifiable(it); if (m) return m;
      if (it.rarity !== 'magic') return 'Requires a Magic item';
      if (!openSides(gd, it).length) return 'Item has no open affix';
      if (!hasEligible(gd, it, { minLevel })) return 'No eligible modifiers';
      return null;
    },
    apply(gd, it, ctx, rng) {
      addRandomMod(gd, it, rng, { minLevel });
      sortMods(gd, it);
    },
  };
}

function regal(id: string, name: string, minLevel: number, group: CurrencyDef['group']): CurrencyDef {
  return {
    id, name, group,
    omens: ['sinistral_coronation', 'dextral_coronation', 'homogenising_coronation'],
    desc: `Upgrades a Magic item to a Rare item, adding 1 modifier${minLevel ? ` (min modifier level ${minLevel})` : ''}`,
    check(gd, it, ctx) {
      const m = modifiable(it); if (m) return m;
      if (it.rarity !== 'magic') return 'Requires a Magic item';
      const side = omenSide(ctx, 'sinistral_coronation', 'dextral_coronation');
      const tmp = { ...it, rarity: 'rare' as const };
      const tags = ctx.omens.has('homogenising_coronation') ? tagsOn(gd, it) : undefined;
      if (!hasEligible(gd, tmp, { minLevel, sides: side !== undefined ? [side] : undefined, tags })) return 'No eligible modifiers';
      return null;
    },
    apply(gd, it, ctx, rng) {
      const side = omenSide(ctx, 'sinistral_coronation', 'dextral_coronation');
      const tags = ctx.omens.has('homogenising_coronation') ? tagsOn(gd, it) : undefined;
      it.rarity = 'rare';
      it.name = rareName(gd, it, rng);
      addRandomMod(gd, it, rng, { minLevel, sides: side !== undefined ? [side] : undefined, tags });
      use(ctx, 'sinistral_coronation', 'dextral_coronation', 'homogenising_coronation');
      sortMods(gd, it);
    },
  };
}

function exalt(id: string, name: string, minLevel: number, group: CurrencyDef['group']): CurrencyDef {
  return {
    id, name, group,
    omens: ['greater_exaltation', 'sinistral_exaltation', 'dextral_exaltation', 'homogenising_exaltation'],
    desc: `Augments a Rare item with a new random modifier${minLevel ? ` (min modifier level ${minLevel})` : ''}`,
    check(gd, it, ctx) {
      const m = modifiable(it); if (m) return m;
      if (it.rarity !== 'rare') return 'Requires a Rare item';
      const side = omenSide(ctx, 'sinistral_exaltation', 'dextral_exaltation');
      const open = openSides(gd, it).filter((s) => side === undefined || s === side);
      if (!open.length) return side === undefined ? 'Item has no open affix' : `No open ${side ? 'suffix' : 'prefix'}`;
      const tags = ctx.omens.has('homogenising_exaltation') ? tagsOn(gd, it) : undefined;
      if (!hasEligible(gd, it, { minLevel, sides: open, tags })) return 'No eligible modifiers';
      return null;
    },
    apply(gd, it, ctx, rng) {
      const side = omenSide(ctx, 'sinistral_exaltation', 'dextral_exaltation');
      const tags = ctx.omens.has('homogenising_exaltation') ? tagsOn(gd, it) : undefined;
      const n = ctx.omens.has('greater_exaltation') ? 2 : 1;
      for (let i = 0; i < n; i++) addRandomMod(gd, it, rng, { minLevel, sides: side !== undefined ? [side] : undefined, tags });
      use(ctx, 'greater_exaltation', 'sinistral_exaltation', 'dextral_exaltation', 'homogenising_exaltation');
      sortMods(gd, it);
    },
  };
}

function chaos(id: string, name: string, minLevel: number, group: CurrencyDef['group']): CurrencyDef {
  return {
    id, name, group,
    omens: ['whittling', 'sinistral_erasure', 'dextral_erasure'],
    desc: `Removes a random modifier and augments a Rare item with a new random modifier${minLevel ? ` (min modifier level ${minLevel})` : ''}`,
    check(gd, it, ctx) {
      const m = modifiable(it); if (m) return m;
      if (it.rarity !== 'rare') return 'Requires a Rare item';
      const side = omenSide(ctx, 'sinistral_erasure', 'dextral_erasure');
      if (!removable(gd, it, side).length) return 'No removable modifier';
      return null;
    },
    apply(gd, it, ctx, rng) {
      const side = omenSide(ctx, 'sinistral_erasure', 'dextral_erasure');
      let cand = removable(gd, it, side);
      if (ctx.omens.has('whittling')) {
        const lvl = (i: number) => (isPlaceholder(it.mods[i]) ? 0 : gd.mods[it.mods[i].m].l);
        const lo = Math.min(...cand.map(lvl));
        cand = cand.filter((i) => lvl(i) === lo);
      }
      const victim = rng.pick(cand);
      removeAt(it, [victim]);
      addRandomMod(gd, it, rng, { minLevel });
      use(ctx, 'whittling', 'sinistral_erasure', 'dextral_erasure');
      sortMods(gd, it);
    },
  };
}

// ---------------------------------------------------------------- essences / alloys
const CORRUPTED_ESSENCES = new Set(['Essence of Hysteria', 'Essence of Delirium', 'Essence of Horror', 'Essence of Insanity', 'Essence of the Abyss', 'Essence of the Breach']);
export function essenceKind(name: string): 'magic' | 'rare' {
  if (name.startsWith('Perfect ') || CORRUPTED_ESSENCES.has(name) || name.includes('Alloy')) return 'rare';
  return 'magic';
}

function essence(name: string): CurrencyDef {
  const kind = essenceKind(name);
  const alloy = name.includes('Alloy');
  return {
    id: 'ess:' + name, name,
    group: alloy ? 'alloy' : 'essence',
    omens: kind === 'rare' ? ['sinistral_crystallisation', 'dextral_crystallisation'] : undefined,
    desc: kind === 'magic'
      ? 'Upgrades a Magic item to a Rare item, adding a guaranteed modifier'
      : 'Removes a random modifier and augments a Rare item with a new guaranteed modifier',
    check(gd, it, ctx) {
      const m = modifiable(it); if (m) return m;
      const mi = gd.page(it.base).ess[name];
      if (mi === undefined) return 'Cannot be used on this item class';
      const mod = gd.mods[mi];
      if (mod.l > it.ilvl && kind === 'magic') {/* essences ignore item level in PoE2 */ }
      const fams = familiesOn(gd, it);
      if (mod.f.some((f) => fams.has(f))) return 'Item already has a modifier of this type';
      const side = mod.g === 'prefix' ? 0 : 1;
      if (kind === 'magic') {
        if (it.rarity !== 'magic') return 'Requires a Magic item';
        const [p, s] = counts(gd, it);
        if ((side === 0 ? p : s) >= 3) return 'No room';
        return null;
      }
      if (it.rarity !== 'rare') return 'Requires a Rare item';
      const rs = omenSide(ctx, 'sinistral_crystallisation', 'dextral_crystallisation');
      const [mp, ms] = maxAffixes(gd, it);
      const [p, s] = counts(gd, it);
      const full = side === 0 ? p >= mp : s >= ms;
      let cand = removable(gd, it, rs);
      if (full) cand = cand.filter((i) => sideOf(gd, it.mods[i]) === side);
      if (!cand.length && it.mods.length) return 'No removable modifier';
      return null;
    },
    apply(gd, it, ctx, rng) {
      const mi = gd.page(it.base).ess[name];
      const mod = gd.mods[mi];
      const side = mod.g === 'prefix' ? 0 : 1;
      if (kind === 'magic') {
        it.rarity = 'rare';
        it.name = rareName(gd, it, rng);
      } else {
        const rs = omenSide(ctx, 'sinistral_crystallisation', 'dextral_crystallisation');
        const [mp, ms] = maxAffixes(gd, it);
        const [p, s] = counts(gd, it);
        const full = side === 0 ? p >= mp : s >= ms;
        let cand = removable(gd, it, rs);
        if (full) cand = cand.filter((i) => sideOf(gd, it.mods[i]) === side);
        if (cand.length) removeAt(it, [rng.pick(cand)]);
        use(ctx, 'sinistral_crystallisation', 'dextral_crystallisation');
      }
      it.mods.push(rollValues(gd, mi, rng));
      sortMods(gd, it);
    },
  };
}

// ---------------------------------------------------------------- desecration (abyssal bones)
const LORDS: Record<string, string> = { sovereign: 'Ulaman', liege: 'Amanamu', blackblooded: 'Kurgal' };

function bone(id: string, name: string, cats: string[], opts: { maxIlvl?: number; minLevel?: number }): CurrencyDef {
  return {
    id, name, group: 'desecration',
    omens: ['sinistral_necromancy', 'dextral_necromancy', 'sovereign', 'liege', 'blackblooded', 'putrefaction'],
    desc: `Desecrates a Rare ${cats.join('/')}: adds an Unrevealed modifier, revealed at the Well of Souls${opts.maxIlvl ? ` (max item level ${opts.maxIlvl})` : ''}${opts.minLevel ? ` (min modifier level ${opts.minLevel})` : ''}`,
    check(gd, it, ctx) {
      const m = modifiable(it); if (m) return m;
      if (!cats.includes(gd.bases[it.base].cat)) return `Only for ${cats.join('/')}`;
      if (it.rarity !== 'rare') return 'Requires a Rare item';
      if (opts.maxIlvl && it.ilvl > opts.maxIlvl) return `Item level must be ${opts.maxIlvl} or lower`;
      if (ctx.omens.has('putrefaction')) return null;
      if (it.mods.some((r) => r.ds || r.un)) return 'Item already has a Desecrated modifier';
      const side = omenSide(ctx, 'sinistral_necromancy', 'dextral_necromancy');
      const open = openSides(gd, it).filter((s) => side === undefined || s === side);
      if (!open.length) return 'Item has no open affix';
      return null;
    },
    apply(gd, it, ctx, rng) {
      const lordOmen = Object.keys(LORDS).find((k) => ctx.omens.has(k));
      const lord = lordOmen && ['weapon', 'jewellery', 'quiver'].includes(gd.bases[it.base].cat) ? LORDS[lordOmen] : undefined;
      if (lordOmen) use(ctx, lordOmen);
      if (ctx.omens.has('putrefaction')) {
        use(ctx, 'putrefaction');
        it.mods = it.mods.filter((r) => r.fr);
        const n = 4 + rng.int(3);
        let [p, s] = counts(gd, it);
        const [mp, ms] = maxAffixes(gd, it);
        for (let i = 0; i < n; i++) {
          const sides: (0 | 1)[] = [];
          if (p < mp) sides.push(0);
          if (s < ms) sides.push(1);
          if (!sides.length) break;
          const sd = rng.pick(sides);
          it.mods.push({ m: -1, v: [], un: 1, side: sd, ml: opts.minLevel });
          sd ? s++ : p++;
        }
        it.corrupted = true;
        sortMods(gd, it);
        return;
      }
      const side = omenSide(ctx, 'sinistral_necromancy', 'dextral_necromancy');
      const open = openSides(gd, it).filter((s) => side === undefined || s === side);
      use(ctx, 'sinistral_necromancy', 'dextral_necromancy');
      it.mods.push({ m: -1, v: [], un: 1, side: rng.pick(open), ml: opts.minLevel, lord });
      sortMods(gd, it);
    },
  };
}

/** The three options offered by the Well of Souls for the first unrevealed modifier. */
export function revealOptions(gd: GameData, it: Item, rng: Rng): number[] {
  const idx = it.mods.findIndex((r) => r.un);
  if (idx < 0) return [];
  const u = it.mods[idx];
  const page = gd.page(it.base);
  const fams = familiesOn(gd, it);
  const side = u.side ?? 0;
  const g = side ? 'suffix' : 'prefix';
  const DES_WEIGHT = 600; // poe2db has no desecrated weights; lords' mods get a fixed weight
  const cand: [number, number][] = [];
  for (const [i, w] of page.pool) cand.push([i, w]);
  for (const [i] of page.des) cand.push([i, DES_WEIGHT]);
  const ok = cand.filter(([i]) => {
    const m = gd.mods[i];
    return m.g === g && m.l <= it.ilvl && (!u.ml || m.l >= u.ml) && !m.f.some((f) => fams.has(f));
  });
  const out: number[] = [];
  const used = new Set<string>();
  const pickOne = (list: [number, number][]) => {
    const avail = list.filter(([i]) => !gd.mods[i].f.some((f) => used.has(f)));
    const p = rng.weighted(avail, (e) => e[1]);
    if (!p) return;
    out.push(p[0]);
    gd.mods[p[0]].f.forEach((f) => used.add(f));
  };
  if (u.lord) pickOne(ok.filter(([i]) => gd.mods[i].id.includes(u.lord!)));
  while (out.length < 3) {
    const before = out.length;
    pickOne(ok);
    if (out.length === before) break;
  }
  return out;
}

const reveal: CurrencyDef = {
  id: 'reveal', name: 'Well of Souls', group: 'desecration', interactive: 'reveal',
  omens: ['abyssal_echoes'],
  desc: 'Reveal an Unrevealed Desecrated modifier: choose 1 of 3 options',
  check(gd, it) {
    if (it.mirrored || it.sanctified) return 'Item cannot be modified';
    if (!it.mods.some((r) => r.un)) return 'No Unrevealed modifier';
    return null;
  },
  apply(gd, it, ctx, rng) {
    let opts = revealOptions(gd, it, rng);
    if (ctx.reroll && ctx.omens.has('abyssal_echoes')) {
      use(ctx, 'abyssal_echoes');
      opts = revealOptions(gd, it, rng);
    }
    const pick = opts[Math.min(ctx.pick ?? 0, opts.length - 1)];
    const idx = it.mods.findIndex((r) => r.un);
    if (pick === undefined) { it.mods.splice(idx, 1); return; }
    const r = rollValues(gd, pick, rng);
    r.ds = 1;
    it.mods[idx] = r;
    sortMods(gd, it);
  },
};

// ---------------------------------------------------------------- other currencies
const alchemy: CurrencyDef = {
  id: 'alch', name: 'Orb of Alchemy', group: 'basic',
  omens: ['sinistral_alchemy', 'dextral_alchemy'],
  desc: 'Upgrades a Normal or Magic item to a Rare item with 4 random modifiers (current modifiers are not retained)',
  check(gd, it) {
    const m = modifiable(it); if (m) return m;
    if (it.rarity !== 'normal' && it.rarity !== 'magic') return 'Requires a Normal or Magic item';
    return null;
  },
  apply(gd, it, ctx, rng) {
    it.mods = [];
    it.rarity = 'rare';
    it.name = rareName(gd, it, rng);
    const side = omenSide(ctx, 'sinistral_alchemy', 'dextral_alchemy');
    use(ctx, 'sinistral_alchemy', 'dextral_alchemy');
    const [mp] = maxAffixes(gd, it);
    if (side !== undefined) {
      for (let i = 0; i < mp; i++) addRandomMod(gd, it, rng, { sides: [side] });
      while (it.mods.length < 4 && addRandomMod(gd, it, rng, { sides: [side ? 0 : 1] }));
    }
    const target = gd.bases[it.base].cat === 'jewel' ? 4 : 4;
    while (it.mods.length < target && addRandomMod(gd, it, rng));
    sortMods(gd, it);
  },
};

const annul: CurrencyDef = {
  id: 'annul', name: 'Orb of Annulment', group: 'basic',
  omens: ['greater_annulment', 'sinistral_annulment', 'dextral_annulment', 'light'],
  desc: 'Removes a random modifier from an item',
  check(gd, it, ctx) {
    const m = modifiable(it); if (m) return m;
    if (it.rarity !== 'magic' && it.rarity !== 'rare') return 'Requires a Magic or Rare item';
    const side = omenSide(ctx, 'sinistral_annulment', 'dextral_annulment');
    if (!removable(gd, it, side, ctx.omens.has('light')).length) return 'No removable modifier';
    return null;
  },
  apply(gd, it, ctx, rng) {
    const side = omenSide(ctx, 'sinistral_annulment', 'dextral_annulment');
    const n = ctx.omens.has('greater_annulment') ? 2 : 1;
    for (let k = 0; k < n; k++) {
      const cand = removable(gd, it, side, ctx.omens.has('light'));
      if (!cand.length) break;
      removeAt(it, [rng.pick(cand)]);
    }
    use(ctx, 'greater_annulment', 'sinistral_annulment', 'dextral_annulment', 'light');
  },
};

function rerollValues(gd: GameData, list: ModRoll[], rng: Rng, skipFractured = true) {
  for (const r of list) {
    if (r.un || r.m < 0 || (skipFractured && r.fr)) continue;
    r.v = rollValues(gd, r.m, rng).v;
  }
}

const divine: CurrencyDef = {
  id: 'divine', name: 'Divine Orb', group: 'basic',
  omens: ['blessed', 'sanctification'],
  desc: 'Randomises the numeric values of modifiers on an item',
  check(gd, it, ctx) {
    const m = modifiable(it); if (m) return m;
    if (ctx.omens.has('blessed')) return it.implicits.some((r) => gd.mods[r.m]?.r.length) ? null : 'No implicit modifiers with values';
    if (it.rarity === 'normal') return 'Item has no modifiers';
    if (!it.mods.some((r) => !r.un && !r.fr && gd.mods[r.m].r.some(([a, b]) => a !== b))) return 'No modifiers with ranges';
    return null;
  },
  apply(gd, it, ctx, rng) {
    if (ctx.omens.has('blessed')) {
      use(ctx, 'blessed');
      rerollValues(gd, it.implicits, rng);
      return;
    }
    rerollValues(gd, it.mods, rng);
    if (ctx.omens.has('sanctification') && it.rarity === 'rare') {
      use(ctx, 'sanctification');
      // Sanctify: each modifier is randomly scaled; the item can no longer be modified.
      for (const r of it.mods) {
        if (r.un || r.m < 0) continue;
        const mod = gd.mods[r.m];
        const f = 0.8 + rng.next() * 0.4;
        r.v = r.v.map((v, k) => {
          const dec = mod.r[k]?.[2] ?? 0;
          const p = Math.pow(10, dec);
          return Math.round(v * f * p) / p;
        });
      }
      it.sanctified = true;
      ctx.log.push('Sanctified');
    }
  },
};

const vaal: CurrencyDef = {
  id: 'vaal', name: 'Vaal Orb', group: 'corruption',
  omens: ['corruption'],
  desc: 'Modifies an item unpredictably and Corrupts it',
  check(gd, it) { return modifiable(it); },
  apply(gd, it, ctx, rng) {
    const forced = ctx.omens.has('corruption');
    use(ctx, 'corruption');
    const outcomes = forced ? ['enchant', 'values', 'socket'] : ['none', 'enchant', 'values', 'socket'];
    const o = rng.pick(outcomes);
    const page = gd.page(it.base);
    if (o === 'enchant' && page.cor.length) {
      const pick = rng.weighted(page.cor.filter(([i]) => gd.mods[i].l <= it.ilvl), (e) => e[1]);
      if (pick) it.enchants = [rollValues(gd, pick[0], rng)];
      ctx.log.push('Corruption enchantment added');
    } else if (o === 'values') {
      rerollValues(gd, it.mods, rng);
      rerollValues(gd, it.implicits, rng);
      ctx.log.push('Modifier values rerolled');
    } else if (o === 'socket' && maxSockets(gd, it) > 0) {
      it.sockets = (it.sockets ?? 0) + 1;
      ctx.log.push('Gained an Augment socket');
    } else {
      ctx.log.push('No change');
    }
    it.corrupted = true;
  },
};

const fracture: CurrencyDef = {
  id: 'fracture', name: 'Fracturing Orb', group: 'special',
  desc: 'Fracture a random modifier on a rare item with at least 4 modifiers, locking it in place',
  check(gd, it) {
    const m = modifiable(it); if (m) return m;
    if (it.rarity !== 'rare') return 'Requires a Rare item';
    if (it.mods.some((r) => r.fr)) return 'Item already has a Fractured modifier';
    if (it.mods.filter((r) => !isPlaceholder(r)).length < 4) return 'Requires at least 4 modifiers';
    return null;
  },
  apply(gd, it, ctx, rng) {
    const cand = it.mods.map((r, i) => i).filter((i) => !isPlaceholder(it.mods[i]));
    it.mods[rng.pick(cand)].fr = 1;
  },
};

const hinekora: CurrencyDef = {
  id: 'hinekora', name: "Hinekora's Lock", group: 'special',
  desc: 'Allows an item to foresee the result of the next Currency item used on it (hover a currency to preview it)',
  check(gd, it) {
    const m = modifiable(it); if (m) return m;
    if (it.foresee) return 'Item already foresees';
    return null;
  },
  apply(gd, it) { it.foresee = true; },
};

// ---------------------------------------------------------------- quality, catalysts, sockets
/** quality gained per use: normal 5%, magic 2%, rare/unique 1% (max 20%) */
export function qualityGain(it: Item) {
  return it.rarity === 'normal' ? 5 : it.rarity === 'magic' ? 2 : 1;
}
const CASTER_WEAPONS = new Set(['Wand', 'Staff', 'Sceptre']);
function qualityCurrency(id: string, name: string, desc: string, ok: (gd: GameData, it: Item) => boolean, what: string): CurrencyDef {
  return {
    id, name, group: 'quality', desc,
    check(gd, it) {
      const m = modifiable(it); if (m) return m;
      if (!ok(gd, it)) return `Only for ${what}`;
      if (it.quality >= 20) return 'Item is already at 20% quality';
      return null;
    },
    apply(gd, it) { it.quality = Math.min(20, it.quality + qualityGain(it)); },
  };
}

export const CATALYSTS: [string, string, string][] = [
  ['Flesh', 'life', 'Life'], ['Neural', 'mana', 'Mana'], ['Carapace', 'defences', 'Defence'],
  ["Uul-Netol's", 'physical', 'Physical'], ["Xoph's", 'fire', 'Fire'], ["Tul's", 'cold', 'Cold'], ["Esh's", 'lightning', 'Lightning'],
  ["Chayula's", 'chaos', 'Chaos'], ['Reaver', 'attack', 'Attack'], ['Sibilant', 'caster', 'Caster'], ['Skittering', 'speed', 'Speed'],
  ['Adaptive', 'attribute', 'Attribute'], ['Necrotic', 'minion', 'Minion'],
];
export const QTYPE_LABEL = new Map(CATALYSTS.map(([, t, l]) => [t, l]));

function catalyst(prefix: string, tag: string, label: string, refined: boolean): CurrencyDef {
  const name = `${refined ? 'Refined ' : ''}${prefix} Catalyst`;
  return {
    id: 'cat:' + name, name, group: 'catalyst',
    desc: `Adds quality that enhances ${label} modifiers on a ${refined ? 'jewel' : 'ring or amulet'}. Replaces other quality types`,
    check(gd, it) {
      const m = modifiable(it); if (m) return m;
      const c = gd.bases[it.base].c;
      if (refined ? c !== 'Jewel' : c !== 'Ring' && c !== 'Amulet') return `Only for ${refined ? 'jewels' : 'rings and amulets'}`;
      if (it.qtype === tag && it.quality >= 20) return 'Item is already at 20% quality';
      return null;
    },
    apply(gd, it) {
      if (it.qtype !== tag) { it.qtype = tag; it.quality = 0; }
      it.quality = Math.min(20, it.quality + qualityGain(it));
    },
  };
}

const artificer: CurrencyDef = {
  id: 'artificer', name: "Artificer's Orb", group: 'quality',
  desc: 'Adds an Augment Socket to a Martial Weapon, wand, staff or Armour',
  check(gd, it) {
    const m = modifiable(it); if (m) return m;
    const max = maxSockets(gd, it);
    if (!max) return 'This item class cannot have sockets';
    if ((it.sockets ?? 0) >= max) return `Item already has the maximum of ${max} socket${max > 1 ? 's' : ''}`;
    return null;
  },
  apply(gd, it) { it.sockets = (it.sockets ?? 0) + 1; },
};

function augmentItem(name: string): CurrencyDef {
  return {
    id: 'sock:' + name, name, group: 'augment',
    desc: 'Socket into an empty Augment Socket',
    check(gd, it) {
      if (it.mirrored) return 'Mirrored items cannot be modified';
      const txt = gd.page(it.base).sock?.[name];
      if (txt === undefined) return 'Cannot be socketed into this item class';
      if (!it.sockets) return "Item has no sockets — use an Artificer's Orb";
      if ((it.runes?.length ?? 0) >= it.sockets) return 'All sockets are filled';
      return null;
    },
    apply(gd, it) { it.runes = [...(it.runes ?? []), name]; },
  };
}

// ---------------------------------------------------------------- forgemarks & bloodmarks (Conquerors of Wraeclast)
type Fits = (gd: GameData, it: Item) => boolean;
const isCls = (...cls: string[]): Fits => (gd, it) => cls.includes(gd.bases[it.base].c);
const isCat = (...cat: string[]): Fits => (gd, it) => cat.includes(gd.bases[it.base].cat);
const anyOf = (...f: Fits[]): Fits => (gd, it) => f.some((x) => x(gd, it));
const MIN_LVL = [0, 0, 35, 50];

function forgemark(id: string, name: string, kind: 1 | 2 | 3 | 4 | 5, fits: Fits, what: string): CurrencyDef {
  const verb = kind === 4 ? 'a Bloodmark in place of a suffix modifier' : kind === 5 ? 'an Upgrading Forgemark to a modifier' : `a${kind === 1 ? '' : kind === 2 ? ' Greater' : ' Perfect'} Forgemark in place of a modifier`;
  const targetOk = (gd: GameData, it: Item, idx: number): string | null => {
    const r = it.mods[idx];
    if (!r) return 'Choose a modifier';
    if (isPlaceholder(r) || r.fm) return 'That modifier is already marked';
    if (kind === 4 && sideOf(gd, r) !== 1) return 'Bloodmarks replace a suffix';
    if (kind === 5) {
      const t = gd.tier(gd.bases[it.base].p, r.m);
      if (!t || t.tier <= 1) return 'Already the highest tier';
    }
    return null;
  };
  return {
    id, name, group: 'forgemark',
    desc: `Applies ${verb} of your choice on ${what}${kind < 5 ? '. Reveal at the Reforging Bench' : ' (item level 35 or lower)'}`,
    interactiveMod: targetOk,
    check(gd, it) {
      const m = modifiable(it); if (m) return m;
      if (!fits(gd, it)) return `Only for ${what}`;
      if (it.rarity !== 'magic' && it.rarity !== 'rare') return 'Requires a Magic or Rare item';
      if (it.mods.some((r) => r.fr)) return 'Cannot Forgemark an item with a Fractured modifier';
      if (kind === 4 && it.mods.some((r) => r.fm === 4)) return 'An item may only have a single Bloodmark';
      if (kind === 5 && it.ilvl > 35) return 'Only for items of level 35 or lower';
      if (!it.mods.some((_, i) => !targetOk(gd, it, i))) return kind === 4 ? 'No suffix to mark' : 'No modifier to mark';
      return null;
    },
    apply(gd, it, ctx) {
      const idx = ctx.pick ?? it.mods.findIndex((_, i) => !targetOk(gd, it, i));
      const why = targetOk(gd, it, idx);
      if (why) throw new Error(why);
      const r = it.mods[idx];
      it.mods[idx] = kind === 5 ? { ...r, fm: 5 } : { m: -1, v: [], fm: kind, side: sideOf(gd, r) as 0 | 1 };
      ctx.log.push(`${FORGEMARK_NAMES[kind]} applied`);
    },
  };
}

const reforge: CurrencyDef = {
  id: 'reforge', name: 'Reforging Bench', group: 'forgemark',
  desc: 'Reveal every Forgemark: each becomes a new Fractured modifier (Bloodmarks become Bloodforged modifiers, Upgrading Forgemarks raise the tier)',
  check(gd, it) {
    if (it.mirrored || it.sanctified) return 'Item cannot be modified';
    if (!it.mods.some((r) => r.fm)) return 'No Forgemarks on this item';
    return null;
  },
  apply(gd, it, ctx, rng) {
    const page = gd.page(it.base);
    const pageKey = gd.bases[it.base].p;
    for (let i = 0; i < it.mods.length; i++) {
      const r = it.mods[i];
      if (!r.fm) continue;
      if (r.fm === 5) {
        const m = gd.mods[r.m];
        const ladder = [...page.pool.map(([k]) => k)].filter((k) => {
          const x = gd.mods[k];
          return x.g === m.g && x.t === m.t && x.f.join() === m.f.join() && x.l > m.l && x.l <= it.ilvl;
        }).sort((a, b) => gd.mods[a].l - gd.mods[b].l);
        it.mods[i] = ladder.length ? rollValues(gd, ladder[0], rng) : { m: r.m, v: r.v };
        void pageKey;
        continue;
      }
      // the placeholder is taken out first so its own slot is free for the new modifier
      const side = r.side ?? 0;
      it.mods.splice(i, 1);
      let pick: [number, number] | undefined;
      if (r.fm === 4) {
        const fams = familiesOn(gd, it);
        pick = rng.weighted((page.blood ?? []).filter(([k]) => !gd.mods[k].f.some((f) => fams.has(f))), (e) => e[1]);
      } else {
        pick = rng.weighted(eligibleMods(gd, it, { sides: [side as 0 | 1], minLevel: MIN_LVL[r.fm] }), (e) => e[1]);
      }
      if (pick) {
        const nr = rollValues(gd, pick[0], rng);
        nr.fr = 1;
        it.mods.splice(i, 0, nr);
      } else {
        i--;
        ctx.log.push('A Forgemark had no eligible modifier');
      }
    }
    sortMods(gd, it);
  },
};

// Not a currency: start over on a fresh copy of the base (for "transmute and throw away" crafting).
// Its cost is the price of a clean base, editable in the cost panel ("Fresh base").
const rebase: CurrencyDef = {
  id: 'rebase', name: 'Fresh base', group: 'special',
  desc: 'Throw this item away and start again on a fresh normal base of the same type and item level',
  check() { return null; },
  apply(gd, it) {
    const b = gd.bases[it.base];
    it.rarity = 'normal'; it.name = undefined; it.mods = []; it.enchants = []; it.quality = 0; it.qtype = undefined;
    it.corrupted = false; it.sanctified = false; it.foresee = false; it.sockets = undefined; it.runes = undefined;
    it.implicits = b.im.map((m) => rollValues(gd, m));
  },
};

// ---------------------------------------------------------------- registry
export const OMENS: OmenDef[] = [
  { id: 'whittling', name: 'Omen of Whittling', for: 'Chaos', desc: 'Next Chaos Orb removes the lowest level modifier' },
  { id: 'sinistral_erasure', name: 'Omen of Sinistral Erasure', for: 'Chaos', desc: 'Next Chaos Orb removes only prefixes' },
  { id: 'dextral_erasure', name: 'Omen of Dextral Erasure', for: 'Chaos', desc: 'Next Chaos Orb removes only suffixes' },
  { id: 'greater_exaltation', name: 'Omen of Greater Exaltation', for: 'Exalt', desc: 'Next Exalted Orb adds two modifiers' },
  { id: 'sinistral_exaltation', name: 'Omen of Sinistral Exaltation', for: 'Exalt', desc: 'Next Exalted Orb adds only prefixes' },
  { id: 'dextral_exaltation', name: 'Omen of Dextral Exaltation', for: 'Exalt', desc: 'Next Exalted Orb adds only suffixes' },
  { id: 'homogenising_exaltation', name: 'Omen of Homogenising Exaltation', for: 'Exalt', desc: 'Next Exalted Orb adds a modifier of the same type as an existing one' },
  { id: 'sinistral_coronation', name: 'Omen of Sinistral Coronation', for: 'Regal', desc: 'Next Regal Orb adds only prefixes' },
  { id: 'dextral_coronation', name: 'Omen of Dextral Coronation', for: 'Regal', desc: 'Next Regal Orb adds only suffixes' },
  { id: 'homogenising_coronation', name: 'Omen of Homogenising Coronation', for: 'Regal', desc: 'Next Regal Orb adds a modifier of the same type as an existing one' },
  { id: 'sinistral_alchemy', name: 'Omen of Sinistral Alchemy', for: 'Alchemy', desc: 'Next Orb of Alchemy results in max prefixes' },
  { id: 'dextral_alchemy', name: 'Omen of Dextral Alchemy', for: 'Alchemy', desc: 'Next Orb of Alchemy results in max suffixes' },
  { id: 'greater_annulment', name: 'Omen of Greater Annulment', for: 'Annul', desc: 'Next Orb of Annulment removes two modifiers' },
  { id: 'sinistral_annulment', name: 'Omen of Sinistral Annulment', for: 'Annul', desc: 'Next Orb of Annulment removes only prefixes' },
  { id: 'dextral_annulment', name: 'Omen of Dextral Annulment', for: 'Annul', desc: 'Next Orb of Annulment removes only suffixes' },
  { id: 'light', name: 'Omen of Light', for: 'Annul', desc: 'Next Orb of Annulment removes only Desecrated modifiers' },
  { id: 'sinistral_crystallisation', name: 'Omen of Sinistral Crystallisation', for: 'Essence', desc: 'Next Alloy, Perfect or Corrupted Essence removes only prefixes' },
  { id: 'dextral_crystallisation', name: 'Omen of Dextral Crystallisation', for: 'Essence', desc: 'Next Alloy, Perfect or Corrupted Essence removes only suffixes' },
  { id: 'blessed', name: 'Omen of the Blessed', for: 'Divine', desc: 'Next Divine Orb only rerolls implicit modifiers' },
  { id: 'sanctification', name: 'Omen of Sanctification', for: 'Divine', desc: 'Next Divine Orb used on a Rare item will Sanctify it' },
  { id: 'corruption', name: 'Omen of Corruption', for: 'Vaal', desc: 'Next Vaal Orb always results in change' },
  { id: 'sinistral_necromancy', name: 'Omen of Sinistral Necromancy', for: 'Bones', desc: 'Next Desecration adds only prefixes' },
  { id: 'dextral_necromancy', name: 'Omen of Dextral Necromancy', for: 'Bones', desc: 'Next Desecration adds only suffixes' },
  { id: 'sovereign', name: 'Omen of the Sovereign', for: 'Bones', desc: 'Next Weapon/Jewellery Desecration guarantees an Ulaman modifier' },
  { id: 'liege', name: 'Omen of the Liege', for: 'Bones', desc: 'Next Weapon/Jewellery Desecration guarantees an Amanamu modifier' },
  { id: 'blackblooded', name: 'Omen of the Blackblooded', for: 'Bones', desc: 'Next Weapon/Jewellery Desecration guarantees a Kurgal modifier' },
  { id: 'putrefaction', name: 'Omen of Putrefaction', for: 'Bones', desc: 'Next Desecration replaces all modifiers with up to 6 Unrevealed modifiers and Corrupts the item' },
  { id: 'abyssal_echoes', name: 'Omen of Abyssal Echoes', for: 'Reveal', desc: 'Next reveal can reroll the options once' },
];
export const OMEN_BY_ID = new Map(OMENS.map((o) => [o.id, o]));

export function buildCurrencies(gd: GameData): CurrencyDef[] {
  const list: CurrencyDef[] = [
    transmute('transmute', 'Orb of Transmutation', 0, 'basic'),
    augment('aug', 'Orb of Augmentation', 0, 'basic'),
    regal('regal', 'Regal Orb', 0, 'basic'),
    alchemy,
    exalt('exalt', 'Exalted Orb', 0, 'basic'),
    chaos('chaos', 'Chaos Orb', 0, 'basic'),
    annul,
    divine,
    transmute('gtransmute', 'Greater Orb of Transmutation', 44, 'greater'),
    augment('gaug', 'Greater Orb of Augmentation', 44, 'greater'),
    regal('gregal', 'Greater Regal Orb', 35, 'greater'),
    exalt('gexalt', 'Greater Exalted Orb', 35, 'greater'),
    chaos('gchaos', 'Greater Chaos Orb', 35, 'greater'),
    transmute('ptransmute', 'Perfect Orb of Transmutation', 70, 'perfect'),
    augment('paug', 'Perfect Orb of Augmentation', 70, 'perfect'),
    regal('pregal', 'Perfect Regal Orb', 50, 'perfect'),
    exalt('pexalt', 'Perfect Exalted Orb', 50, 'perfect'),
    chaos('pchaos', 'Perfect Chaos Orb', 50, 'perfect'),
    fracture,
    hinekora,
    vaal,
    bone('gnawed_jawbone', 'Gnawed Jawbone', ['weapon', 'quiver'], { maxIlvl: 64 }),
    bone('preserved_jawbone', 'Preserved Jawbone', ['weapon', 'quiver'], {}),
    bone('ancient_jawbone', 'Ancient Jawbone', ['weapon', 'quiver'], { minLevel: 40 }),
    bone('gnawed_rib', 'Gnawed Rib', ['armour'], { maxIlvl: 64 }),
    bone('preserved_rib', 'Preserved Rib', ['armour'], {}),
    bone('ancient_rib', 'Ancient Rib', ['armour'], { minLevel: 40 }),
    bone('gnawed_collarbone', 'Gnawed Collarbone', ['jewellery'], { maxIlvl: 64 }),
    bone('preserved_collarbone', 'Preserved Collarbone', ['jewellery'], {}),
    bone('ancient_collarbone', 'Ancient Collarbone', ['jewellery'], { minLevel: 40 }),
    bone('preserved_cranium', 'Preserved Cranium', ['jewel'], {}),
    reveal,
    rebase,
    qualityCurrency('scrap', "Armourer's Scrap", 'Improves the quality of an armour', (gd, it) => gd.bases[it.base].cat === 'armour', 'armour'),
    qualityCurrency('whetstone', "Blacksmith's Whetstone", 'Improves the quality of a martial weapon',
      (gd, it) => gd.bases[it.base].cat === 'weapon' && !CASTER_WEAPONS.has(gd.bases[it.base].c) && gd.bases[it.base].c !== 'TrapTool', 'martial weapons'),
    qualityCurrency('etcher', "Arcanist's Etcher", 'Improves the quality of a wand, staff or sceptre', (gd, it) => CASTER_WEAPONS.has(gd.bases[it.base].c), 'wands, staves and sceptres'),
    qualityCurrency('bauble', "Glassblower's Bauble", 'Improves the quality of a flask', (gd, it) => ['flask', 'charm'].includes(gd.bases[it.base].cat), 'flasks and charms'),
    artificer,
    forgemark('crimson_iron', 'Crimson Iron', 1, isCat('weapon', 'quiver'), 'a Weapon or Quiver'),
    forgemark('sanguine_iron', 'Sanguine Iron', 2, isCat('weapon', 'quiver'), 'a Weapon or Quiver'),
    forgemark('sovereign_iron', 'Sovereign Iron', 3, isCat('weapon', 'quiver'), 'a Weapon or Quiver'),
    forgemark('scarlet_hide', 'Scarlet Hide', 1, anyOf(isCat('armour'), isCls('Belt')), 'an Armour or Belt'),
    forgemark('incurable_hide', 'Incurable Hide', 2, anyOf(isCat('armour'), isCls('Belt')), 'an Armour or Belt'),
    forgemark('undying_hide', 'Undying Hide', 3, anyOf(isCat('armour'), isCls('Belt')), 'an Armour or Belt'),
    forgemark('vermilion_gold', 'Vermilion Gold', 1, isCls('Ring', 'Amulet'), 'an Amulet or Ring'),
    forgemark('auric_gold', 'Auric Gold', 2, isCls('Ring', 'Amulet'), 'an Amulet or Ring'),
    forgemark('eternal_gold', 'Eternal Gold', 3, isCls('Ring', 'Amulet'), 'an Amulet or Ring'),
    forgemark('raw_bloodstone', 'Raw Bloodstone', 1, isCls('Jewel'), 'a Jewel'),
    forgemark('bloodvial_komaki', 'Bloodvial of Komaki', 4, isCat('weapon'), 'a Weapon'),
    forgemark('bloodvial_eldra', 'Bloodvial of Eldra', 4, isCat('armour'), 'an Armour item'),
    forgemark('bloodvial_rithva', 'Bloodvial of Rithva', 4, isCls('Ring', 'Amulet'), 'an Amulet or Ring'),
    forgemark('bloodvial_sevira', 'Bloodvial of Sevira', 4, isCls('Amulet', 'Belt'), 'an Amulet or Belt'),
    forgemark('sanguar_resin', 'Sanguar Resin', 5, isCat('weapon', 'quiver'), 'a Weapon or Quiver'),
    forgemark('sanguar_thread', 'Sanguar Thread', 5, anyOf(isCat('armour'), isCls('Belt')), 'an Armour or Belt'),
    forgemark('sanguar_oil', 'Sanguar Oil', 5, isCls('Ring', 'Amulet'), 'an Amulet or Ring'),
    reforge,
  ];
  for (const [p, t, l] of CATALYSTS) list.push(catalyst(p, t, l, false));
  for (const [p, t, l] of CATALYSTS) list.push(catalyst(p, t, l, true));
  for (const e of gd.raw.essences) list.push(essence(e));
  const socks = new Set<string>();
  for (const pg of Object.values(gd.raw.pages)) for (const n of Object.keys(pg.sock ?? {})) socks.add(n);
  for (const n of [...socks].sort()) list.push(augmentItem(n));
  return list;
}


export type { RawMod };
export { cloneItem };
