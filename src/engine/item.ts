import type { GameData, RawMod } from './data';
import type { Rng } from './rng';

export type Rarity = 'normal' | 'magic' | 'rare' | 'unique';

export interface ModRoll {
  m: number; // mod index (-1 for unrevealed desecrated)
  v: number[]; // rolled display token values
  fr?: 1; // fractured
  ds?: 1; // desecrated
  un?: 1; // unrevealed desecrated placeholder
  side?: 0 | 1; // only for unrevealed: 0 prefix, 1 suffix
  ml?: number; // unrevealed: minimum mod level of the reveal (Ancient bones)
  lord?: string; // unrevealed: guaranteed abyssal lord (sovereign/liege/blackblooded omen)
  fm?: number; // forgemark: 1 Forgemark, 2 Greater, 3 Perfect, 4 Bloodmark (placeholders, m = -1), 5 Upgrading (keeps m)
}

export const FORGEMARK_NAMES = ['', 'Forgemark', 'Greater Forgemark', 'Perfect Forgemark', 'Bloodmark', 'Upgrading Forgemark'];
export const isPlaceholder = (r: ModRoll) => !!r.un || (!!r.fm && r.fm < 5);

export interface Item {
  base: number;
  ilvl: number;
  rarity: Rarity;
  name?: string;
  quality: number;
  implicits: ModRoll[];
  mods: ModRoll[];
  enchants: ModRoll[];
  corrupted?: boolean;
  sanctified?: boolean;
  mirrored?: boolean;
  foresee?: boolean; // Hinekora's Lock
  sockets?: number; // augment sockets
  runes?: string[]; // socketed augments (runes, soul cores), by name
  qtype?: string; // catalyst quality type on jewellery/jewels (a mod tag, e.g. "life")
}

export function cloneItem(it: Item): Item {
  return {
    ...it,
    implicits: it.implicits.map((r) => ({ ...r, v: [...r.v] })),
    mods: it.mods.map((r) => ({ ...r, v: [...r.v] })),
    enchants: it.enchants.map((r) => ({ ...r, v: [...r.v] })),
    runes: it.runes ? [...it.runes] : undefined,
  };
}

const TWO_HAND = new Set(['Bow', 'Crossbow', 'Warstaff', 'Staff', 'Two Hand Sword', 'Two Hand Axe', 'Two Hand Mace', 'Talisman']);
const NO_SOCKET = new Set(['Sceptre', 'TrapTool', 'Quiver']);
/** Max augment sockets (Artificer's Orb) — corruption can add one more. */
export function maxSockets(gd: GameData, it: Item): number {
  const b = gd.bases[it.base];
  if (b.cat !== 'weapon' && b.cat !== 'armour') return 0;
  if (NO_SOCKET.has(b.c)) return 0;
  if (TWO_HAND.has(b.c) || b.c === 'Body Armour') return 2;
  return 1;
}

/** Catalyst quality: multiplier applied to a mod's values on jewellery */
export function catalystMult(gd: GameData, it: Item, r: ModRoll): number {
  if (!it.qtype || !it.quality || r.un || r.m < 0) return 1;
  const tg = gd.mods[r.m]?.tg ?? [];
  const match = it.qtype === 'defences' ? tg.some((t) => t === 'defences' || t === 'armour' || t === 'evasion' || t === 'energy_shield') : tg.includes(it.qtype);
  return match ? 1 + it.quality / 100 : 1;
}

export function newItem(gd: GameData, base: number, ilvl: number, rng?: Rng): Item {
  const b = gd.bases[base];
  return {
    base,
    ilvl,
    rarity: 'normal',
    quality: 0,
    implicits: b.im.map((m) => rollValues(gd, m, rng, true)),
    mods: [],
    enchants: [],
  };
}

export function sideOf(gd: GameData, r: ModRoll): 0 | 1 | -1 {
  if (isPlaceholder(r)) return r.side ?? 0;
  const g = gd.mods[r.m]?.g;
  return g === 'prefix' ? 0 : g === 'suffix' ? 1 : -1;
}

export function maxAffixes(gd: GameData, it: Item): [number, number] {
  const cat = gd.bases[it.base].cat;
  if (it.rarity === 'magic' || cat === 'flask' || cat === 'charm') return it.rarity === 'normal' ? [0, 0] : [1, 1];
  if (it.rarity === 'rare') return cat === 'jewel' ? [2, 2] : [3, 3];
  return [0, 0];
}

export function counts(gd: GameData, it: Item): [number, number] {
  let p = 0, s = 0;
  for (const r of it.mods) {
    const sd = sideOf(gd, r);
    if (sd === 0) p++;
    else if (sd === 1) s++;
  }
  return [p, s];
}

export function openSides(gd: GameData, it: Item): (0 | 1)[] {
  const [mp, ms] = maxAffixes(gd, it);
  const [p, s] = counts(gd, it);
  const out: (0 | 1)[] = [];
  if (p < mp) out.push(0);
  if (s < ms) out.push(1);
  return out;
}

export function familiesOn(gd: GameData, it: Item): Set<string> {
  const f = new Set<string>();
  for (const r of it.mods) if (r.m >= 0) for (const x of gd.mods[r.m].f) f.add(x);
  return f;
}

export function tagsOn(gd: GameData, it: Item): Set<string> {
  const t = new Set<string>();
  for (const r of it.mods) if (r.m >= 0) for (const x of gd.mods[r.m].tg) t.add(x);
  return t;
}

export function roundTo(v: number, dec: number) {
  const p = Math.pow(10, dec);
  return Math.round(v * p) / p;
}

export function rollToken(lo: number, hi: number, dec: number, rng?: Rng): number {
  if (!rng) return hi;
  const step = Math.pow(10, -dec);
  const n = Math.round((hi - lo) / step);
  return roundTo(lo + rng.int(n + 1) * step, dec);
}

export function rollValues(gd: GameData, m: number, rng?: Rng, max = false): ModRoll {
  const mod = gd.mods[m];
  return { m, v: mod.r.map(([lo, hi, dec]) => (max || !rng ? hi : rollToken(lo, hi, dec, rng))) };
}

/** Render a mod roll to display lines. */
export function modLines(gd: GameData, r: ModRoll, mult = 1): string[] {
  if (r.un) return [r.side === 1 ? 'Unrevealed Desecrated Suffix' : 'Unrevealed Desecrated Prefix'];
  if (r.fm && r.fm < 5) return [`${FORGEMARK_NAMES[r.fm]} (${r.side === 1 ? 'Suffix' : 'Prefix'})`];
  const mod = gd.mods[r.m];
  if (!mod) return ['<unknown modifier>'];
  const vals = mult === 1 ? r.v : r.v.map((v, k) => {
    const dec = mod.r[k]?.[2] ?? 0;
    const p = Math.pow(10, dec);
    return Math.trunc(v * mult * p) / p;
  });
  return renderTemplate(mod, vals).split('\n').filter((l) => l.trim().length);
}

export function renderTemplate(mod: RawMod, vals: number[]): string {
  return mod.t.replace(/\{(\d+)\}/g, (_, k) => {
    const v = vals[+k];
    const [lo, hi, dec] = mod.r[+k] ?? [0, 0, 0];
    const val = v ?? hi;
    // "+{0}%": keep sign handled by template; negative ranges render naturally
    return dec ? val.toFixed(dec) : String(val);
  });
}

export function rangeText(mod: RawMod): string {
  return mod.t.replace(/\{(\d+)\}/g, (_, k) => {
    const [lo, hi] = mod.r[+k] ?? [0, 0];
    return lo === hi ? String(lo) : `(${lo}-${hi})`;
  });
}

/** Map a rolled token back onto stat space (used for local property calculations) */
export function statValues(gd: GameData, r: ModRoll): Record<string, number> {
  const out: Record<string, number> = {};
  if (r.un || r.m < 0) return out;
  const mod = gd.mods[r.m];
  if (!mod.s) return out;
  const fromToken = new Map<number, number>();
  mod.ts?.forEach((si, k) => si >= 0 && fromToken.set(si, k));
  mod.s.forEach(([id, slo, shi], si) => {
    let sv = shi;
    const k = fromToken.get(si);
    if (k !== undefined && mod.r[k]) {
      const [tlo, thi] = mod.r[k];
      const v = r.v[k];
      const lo = Math.min(slo, shi), hi = Math.max(slo, shi);
      if (thi === tlo) sv = hi;
      else if (Math.abs(lo) === Math.abs(tlo) && Math.abs(hi) === Math.abs(thi)) sv = lo < 0 ? -Math.abs(v) : Math.abs(v);
      else sv = lo + ((v - tlo) / (thi - tlo)) * (hi - lo);
    }
    out[id] = (out[id] ?? 0) + sv;
  });
  return out;
}

/** Fraction of the roll within its range 0..1 (for "perfect roll" display) */
export function rollQuality(gd: GameData, r: ModRoll): number {
  if (r.un || r.m < 0) return 0;
  const mod = gd.mods[r.m];
  if (!mod.r.length) return 1;
  let s = 0;
  mod.r.forEach(([lo, hi], k) => (s += hi === lo ? 1 : (r.v[k] - lo) / (hi - lo)));
  return s / mod.r.length;
}

// ---------------------------------------------------------------- rare names
const NAME_A = ['Agony', 'Apocalypse', 'Armageddon', 'Beast', 'Behemoth', 'Blight', 'Blood', 'Bramble', 'Brimstone', 'Brood', 'Carrion', 'Cataclysm', 'Chimeric', 'Corpse', 'Corruption', 'Damnation', 'Death', 'Demon', 'Dire', 'Dragon', 'Dread', 'Doom', 'Dusk', 'Eagle', 'Empyrean', 'Fate', 'Foe', 'Gale', 'Ghoul', 'Gloom', 'Glyph', 'Golem', 'Grim', 'Hate', 'Havoc', 'Honour', 'Horror', 'Hypnotic', 'Kraken', 'Loath', 'Maelstrom', 'Mind', 'Miracle', 'Morbid', 'Oblivion', 'Onslaught', 'Pain', 'Pandemonium', 'Phoenix', 'Plague', 'Rage', 'Rapture', 'Rune', 'Skull', 'Sol', 'Soul', 'Sorrow', 'Spirit', 'Storm', 'Tempest', 'Torment', 'Vengeance', 'Victory', 'Viper', 'Vortex', 'Woe', 'Wrath'];
const NAME_B: Record<string, string[]> = {
  weapon: ['Bane', 'Bite', 'Edge', 'Fang', 'Gutter', 'Hunger', 'Impaler', 'Kiss', 'Mangler', 'Mar', 'Razor', 'Reaver', 'Rend', 'Roar', 'Scratch', 'Sever', 'Slicer', 'Song', 'Spike', 'Stinger', 'Thirst', 'Toll', 'Wand', 'Wail', 'Cry', 'Spire', 'Branch'],
  armour: ['Carapace', 'Cloak', 'Coat', 'Curtain', 'Guardian', 'Hide', 'Jack', 'Keep', 'Mantle', 'Pelt', 'Shell', 'Shelter', 'Shroud', 'Skin', 'Wrap', 'Grasp', 'Hold', 'Fist', 'Paw', 'Trail', 'Track', 'Stride', 'Crown', 'Visage', 'Brow', 'Dome', 'Bastion', 'Ward', 'Tower'],
  jewellery: ['Band', 'Circle', 'Coil', 'Eye', 'Finger', 'Grasp', 'Hold', 'Knot', 'Loop', 'Nail', 'Spiral', 'Turn', 'Twirl', 'Whorl', 'Beads', 'Charm', 'Collar', 'Gorget', 'Heart', 'Locket', 'Medallion', 'Noose', 'Pendant', 'Rosary', 'Torc', 'Bind', 'Buckle', 'Clasp', 'Cord', 'Girdle', 'Lash', 'Strap'],
  quiver: ['Arrow', 'Barb', 'Bite', 'Fletch', 'Flight', 'Hail', 'Point', 'Quill', 'Rain', 'Sting', 'Strike', 'Wind'],
  jewel: ['Bliss', 'Charm', 'Delight', 'Eye', 'Gleam', 'Glimmer', 'Gaze', 'Hope', 'Joy', 'Prize', 'Splendour', 'Twinkle'],
  flask: ['Draught'],
  charm: ['Token'],
};
export function rareName(gd: GameData, it: Item, rng: Rng): string {
  const cat = gd.bases[it.base].cat;
  return `${rng.pick(NAME_A)} ${rng.pick(NAME_B[cat] ?? NAME_B.armour)}`;
}

export function displayName(gd: GameData, it: Item): string[] {
  const b = gd.bases[it.base];
  if (it.rarity === 'rare' || it.rarity === 'unique') return [it.name ?? 'Unknown', b.n];
  if (it.rarity === 'magic') {
    let pre = '', suf = '';
    for (const r of it.mods) {
      if (r.un || r.m < 0) continue;
      const m = gd.mods[r.m];
      if (m.g === 'prefix') pre = m.n + ' ';
      else if (m.g === 'suffix') suf = ' ' + m.n;
    }
    return [`${pre}${b.n}${suf}`];
  }
  return [b.n];
}
