// Game data model. The raw bundle (public/data/game.json) is produced by scripts/build_data.py
// from RePoE (game files) + poe2db (spawn weights).

export type GenType = 'prefix' | 'suffix' | 'corrupted' | 'unique' | string;

export interface RawMod {
  id: string;
  n: string; // affix name ("of the Brute")
  g: GenType;
  l: number; // required (mod) level
  f: string[]; // mod families/groups — only one mod per family on an item
  t: string; // display template with {0},{1}.. placeholders
  r: [number, number, number][]; // token ranges [min, max, decimals]
  tg: string[]; // mod tags (life, fire, attack...) used by homogenising/catalysts
  d: string; // domain
  s?: [string, number, number][]; // stats [id, min, max]
  ts?: number[]; // token -> stat index
}

export interface RawPage {
  pool: [number, number][]; // [modIndex, weight]
  des: [number, number][]; // desecrated-only mods
  ess: Record<string, number>; // essence/alloy name -> modIndex
  cor: [number, number][]; // corruption enchantments
  sock?: Record<string, string>; // rune / soul core name -> effect text on this item class
  blood?: [number, number][]; // Bloodforged modifiers (Bloodmark reforge results)
  est?: number; // 1 = weights estimated (poe2db had none for this class)
}

export interface RawBase {
  id: string;
  n: string;
  c: string; // item class
  cat: 'weapon' | 'armour' | 'jewellery' | 'quiver' | 'jewel' | 'flask' | 'charm';
  p: string; // page key
  tg: string[];
  dl: number;
  im: number[];
  pr: Record<string, any>;
  rq: Record<string, number>;
  w: number;
  h: number;
  ic: string;
}

export interface RawGameData {
  version: string;
  built: string;
  icons: Record<string, string>;
  essences: string[];
  mods: RawMod[];
  pages: Record<string, RawPage>;
  bases: RawBase[];
}

export interface TierInfo { tier: number; of: number }

export const CDN = 'https://cdn.poe2db.tw/image/';
/** where local currency icons are served from (relative to the page) */
export let ICON_BASE = './';
export function setIconBase(b: string) { ICON_BASE = b; }

export interface CompiledPool {
  n: number;
  idx: Int32Array; w: Float64Array; lvl: Int16Array; side: Int8Array; fam: number[][];
}

export class GameData {
  /** family string -> small int, and per-mod family ids (fast exclusion checks) */
  readonly famId = new Map<string, number>();
  readonly modFams: number[][] = [];
  private compiledCache = new Map<string, CompiledPool>();
  readonly raw: RawGameData;
  readonly mods: RawMod[];
  readonly bases: RawBase[];
  readonly modById = new Map<string, number>();
  readonly baseByName = new Map<string, number>();
  readonly baseById = new Map<string, number>();
  private tierCache = new Map<string, Map<number, TierInfo>>();
  private weightCache = new Map<string, Map<number, number>>();

  constructor(raw: RawGameData) {
    this.raw = raw;
    this.mods = raw.mods;
    this.bases = raw.bases;
    raw.mods.forEach((m, i) => {
      this.modById.set(m.id, i);
      this.modFams[i] = m.f.map((f) => {
        let id = this.famId.get(f);
        if (id === undefined) this.famId.set(f, (id = this.famId.size));
        return id;
      });
    });
    raw.bases.forEach((b, i) => {
      this.baseByName.set(b.n.toLowerCase(), i);
      this.baseById.set(b.id, i);
    });
  }

  get version() { return this.raw.version; }

  page(baseIdx: number): RawPage {
    return this.raw.pages[this.bases[baseIdx].p];
  }

  compiled(pageKey: string): CompiledPool {
    let c = this.compiledCache.get(pageKey);
    if (c) return c;
    const pool = this.raw.pages[pageKey].pool.filter(([i]) => this.mods[i].g === 'prefix' || this.mods[i].g === 'suffix');
    const n = pool.length;
    c = { n, idx: new Int32Array(n), w: new Float64Array(n), lvl: new Int16Array(n), side: new Int8Array(n), fam: [] };
    pool.forEach(([i, w], k) => {
      c!.idx[k] = i; c!.w[k] = w; c!.lvl[k] = this.mods[i].l;
      c!.side[k] = this.mods[i].g === 'prefix' ? 0 : 1;
      c!.fam[k] = this.modFams[i];
    });
    this.compiledCache.set(pageKey, c);
    return c;
  }

  icon(name: string): string | undefined {
    const p = this.raw.icons[name];
    if (!p) return undefined;
    return p.startsWith('icons/') ? ICON_BASE + p : CDN + p;
  }

  baseIcon(baseIdx: number): string | undefined {
    const ic = this.bases[baseIdx].ic;
    return ic ? CDN + ic + '.webp' : undefined;
  }

  /** weight of a mod on a page (0 if it cannot roll there) */
  weight(pageKey: string, modIdx: number): number {
    let m = this.weightCache.get(pageKey);
    if (!m) {
      m = new Map();
      for (const [i, w] of this.raw.pages[pageKey].pool) m.set(i, w);
      this.weightCache.set(pageKey, m);
    }
    return m.get(modIdx) ?? 0;
  }

  /** Tier of a mod within its family ladder on this page (1 = best). */
  tier(pageKey: string, modIdx: number): TierInfo | undefined {
    let cache = this.tierCache.get(pageKey);
    if (!cache) {
      cache = new Map();
      const page = this.raw.pages[pageKey];
      const ladders = new Map<string, number[]>();
      for (const [i] of [...page.pool, ...page.des]) {
        const m = this.mods[i];
        const key = m.g + '|' + m.f.join(',') + '|' + m.t;
        let l = ladders.get(key);
        if (!l) ladders.set(key, (l = []));
        if (!l.includes(i)) l.push(i);
      }
      for (const l of ladders.values()) {
        l.sort((a, b) => this.mods[b].l - this.mods[a].l);
        l.forEach((i, k) => cache!.set(i, { tier: k + 1, of: l.length }));
      }
      this.tierCache.set(pageKey, cache);
    }
    return cache.get(modIdx);
  }

  findBase(name: string): number | undefined {
    return this.baseByName.get(name.trim().toLowerCase());
  }
}

let _cached: Promise<GameData> | undefined;
export function loadGameDataFromUrl(url: string): Promise<GameData> {
  if (!_cached) _cached = fetch(url).then((r) => r.json()).then((j) => new GameData(j));
  return _cached;
}
