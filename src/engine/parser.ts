// Parse an item copied from the game (Ctrl+C or the more precise Ctrl+Alt+C).

import type { GameData, RawMod } from './data';
import type { Item, ModRoll, Rarity } from './item';
import { rollValues } from './item';
import { QTYPE_LABEL } from './crafting';

export interface ParseResult { item: Item; warnings: string[] }

const SEP = /^-{4,}$/;
const NUM = '(-?\\d+(?:\\.\\d+)?)';

function escapeRe(s: string) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

const reCache = new Map<number, RegExp[]>();
function modRegexes(gd: GameData, mi: number): RegExp[] {
  let r = reCache.get(mi);
  if (r) return r;
  const mod = gd.mods[mi];
  r = mod.t.split('\n').filter((l) => l.trim()).map((line) => {
    const parts = line.split(/\{\d+\}/);
    // keep the order of token indexes on this line
    return new RegExp('^' + parts.map((p) => escapeRe(p).replace(/^\\\+/, '\\+?')).join(NUM) + '$', 'i');
  });
  reCache.set(mi, r);
  return r;
}
function lineTokens(mod: RawMod): number[][] {
  return mod.t.split('\n').filter((l) => l.trim()).map((l) => [...l.matchAll(/\{(\d+)\}/g)].map((m) => +m[1]));
}

function cleanLine(l: string): { text: string; tags: string[] } {
  const tags: string[] = [];
  let t = l.trim();
  let m: RegExpMatchArray | null;
  while ((m = t.match(/\s*\((implicit|enchant|rune|fractured|desecrated|crafted|augmented|unmet|sanctified|mutated)\)$/i))) {
    tags.push(m[1].toLowerCase());
    t = t.slice(0, m.index).trim();
  }
  // advanced copy shows "+125(120-139) to ..." -> drop ranges
  t = t.replace(/(\d+(?:\.\d+)?)\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g, '$1');
  return { text: t, tags };
}

function candidateMods(gd: GameData, base: number, includeAll = false): number[] {
  const page = gd.page(base);
  const set = new Set<number>();
  for (const [i] of page.pool) set.add(i);
  for (const [i] of page.des) set.add(i);
  for (const i of Object.values(page.ess)) set.add(i);
  if (includeAll) gd.mods.forEach((m, i) => (m.g === 'prefix' || m.g === 'suffix') && set.add(i));
  return [...set];
}

function fitScore(mod: RawMod, vals: number[]): number {
  // 0 = all values in range; otherwise sum of normalised distance
  let s = 0;
  mod.r.forEach(([lo, hi], k) => {
    const v = Math.abs(vals[k] ?? hi);
    const a = Math.min(Math.abs(lo), Math.abs(hi)), b = Math.max(Math.abs(lo), Math.abs(hi));
    if (v < a) s += (a - v) / (b - a + 1);
    else if (v > b) s += (v - b) / (b - a + 1);
  });
  return s;
}

/** Try to match mod mi starting at lines[i]; returns values if every line matches. */
export function tryMatch(gd: GameData, mi: number, lines: string[], i: number): number[] | null {
  const res = modRegexes(gd, mi);
  if (!res.length || i + res.length > lines.length) return null;
  const mod = gd.mods[mi];
  const toks = lineTokens(mod);
  const vals: number[] = new Array(mod.r.length);
  for (let k = 0; k < res.length; k++) {
    const m = lines[i + k].match(res[k]);
    if (!m) return null;
    toks[k].forEach((ti, j) => {
      let v = parseFloat(m[j + 1]);
      const [lo, hi] = mod.r[ti];
      if (lo < 0 && hi <= 0 && v > 0) v = -v;
      vals[ti] = v;
    });
  }
  return vals;
}

export function parseItemText(gd: GameData, text: string): ParseResult {
  const warnings: string[] = [];
  const rawLines = text.replace(/\r/g, '').split('\n').map((l) => l.trimEnd());
  const sections: string[][] = [[]];
  for (const l of rawLines) {
    if (SEP.test(l.trim())) sections.push([]);
    else if (l.trim()) sections[sections.length - 1].push(l.trim());
  }
  const head = sections[0];
  let rarity: Rarity = 'normal';
  const names: string[] = [];
  for (const l of head) {
    const m = l.match(/^Rarity:\s*(\w+)/i);
    if (m) { rarity = m[1].toLowerCase() as Rarity; continue; }
    if (/^Item Class:/i.test(l)) continue;
    names.push(l);
  }
  if (!['normal', 'magic', 'rare', 'unique'].includes(rarity)) rarity = 'normal';

  // ---- base type
  let base: number | undefined;
  const tryName = (n: string) => gd.findBase(n);
  for (const n of [...names].reverse()) {
    base = tryName(n);
    if (base !== undefined) break;
  }
  if (base === undefined) {
    // magic: "Hale Plated Vest of the Brute" -> longest base name contained
    const joined = names.join(' ').toLowerCase();
    let best = -1, bestLen = 0;
    gd.bases.forEach((b, i) => {
      const n = b.n.toLowerCase();
      if (n.length > bestLen && joined.includes(n)) { best = i; bestLen = n.length; }
    });
    if (best >= 0) base = best;
  }
  if (base === undefined) throw new Error(`Unknown or unsupported base type: ${names.join(' / ') || '(empty)'}`);

  // ---- item level, flags
  let ilvl = 82, quality = 0, corrupted = false, sanctified = false, mirrored = false, sockets = 0;
  let qtype: string | undefined;
  for (const sec of sections) for (const l of sec) {
    let m;
    if ((m = l.match(/^Item Level:\s*(\d+)/i))) ilvl = +m[1];
    if ((m = l.match(/^Quality(?: \(([^)]*)\))?:\s*\+?(\d+)%/i))) {
      quality = +m[2];
      if (m[1]) {
        const w = m[1].replace(/ Modifiers?$/i, '').toLowerCase();
        for (const [t, lbl] of QTYPE_LABEL) if (lbl.toLowerCase() === w || (w.startsWith('defence') && t === 'defences')) qtype = t;
      }
    }
    if ((m = l.match(/^Sockets:\s*(.+)$/i))) sockets = m[1].trim().split(/\s+/).length;
    if (/^Corrupted$/i.test(l)) corrupted = true;
    if (/^Sanctified$/i.test(l)) sanctified = true;
    if (/^Mirrored$/i.test(l)) mirrored = true;
  }

  // ---- collect modifier lines (everything after the "Item Level" section that looks like a mod)
  const ilvlSec = sections.findIndex((s) => s.some((l) => /^Item Level:/i.test(l)));
  const modSecs = sections.slice(ilvlSec >= 0 ? ilvlSec + 1 : 1);
  const implicitLines: string[] = [];
  const runeLines: string[] = [];
  const explicit: { text: string; tags: string[]; header?: string }[] = [];
  const isNoise = (l: string) => /^(Corrupted|Mirrored|Sanctified|Unidentified|Note:|Split|Unmodifiable)/i.test(l) || /^[A-Z][\w' ]+:\s/.test(l) && !/^Grants Skill:/i.test(l);
  for (const sec of modSecs) {
    let header: string | undefined;
    for (const l of sec) {
      if (l.startsWith('{')) { header = l; if (/Implicit/i.test(l)) header = 'implicit'; continue; }
      if (isNoise(l)) continue;
      const c = cleanLine(l);
      if (c.tags.includes('rune')) { runeLines.push(c.text); continue; }
      if (c.tags.includes('enchant') || c.tags.includes('augmented')) continue;
      if (c.tags.includes('implicit') || header === 'implicit') { implicitLines.push(c.text); continue; }
      // flavour text in quotes / long prose without numbers on uniques -> skip
      explicit.push({ ...c, header });
    }
  }

  // ---- match explicit lines to mods
  const cands = candidateMods(gd, base);
  const mods: ModRoll[] = [];
  const lines = explicit.map((e) => e.text);
  let i = 0;
  while (i < lines.length) {
    const ln = lines[i];
    const un = ln.match(/^Unrevealed .*?(Prefix|Suffix)/i);
    if (un) { mods.push({ m: -1, v: [], un: 1, side: /suffix/i.test(un[1]) ? 1 : 0 }); i++; continue; }
    const hdr = explicit[i].header;
    const hdrName = hdr?.match(/"([^"]+)"/)?.[1];
    const hdrSide = hdr ? (/Prefix/i.test(hdr) ? 'prefix' : /Suffix/i.test(hdr) ? 'suffix' : undefined) : undefined;
    let best: { mi: number; vals: number[]; score: number; nl: number } | null = null;
    const consider = (list: number[]) => {
      for (const mi of list) {
        const mod = gd.mods[mi];
        if (hdrSide && mod.g !== hdrSide) continue;
        const vals = tryMatch(gd, mi, lines, i);
        if (!vals) continue;
        const nl = modRegexes(gd, mi).length;
        let score = fitScore(mod, vals) * 10 - nl * 0.5; // prefer multi-line hybrids that fit
        if (hdrName && mod.n === hdrName) score -= 100;
        if (mod.l > ilvl) score += 5;
        if (!best || score < best.score) best = { mi, vals, score, nl };
      }
    };
    consider(cands);
    if (!best) consider(candidateMods(gd, base, true));
    if (!best) {
      warnings.push(`Unrecognised modifier: "${ln}"`);
      i++; continue;
    }
    const b = best as { mi: number; vals: number[]; score: number; nl: number };
    const r = rollValues(gd, b.mi);
    r.v = b.vals.map((v, k) => (v === undefined ? r.v[k] : v));
    const tags = explicit.slice(i, i + b.nl).flatMap((e) => e.tags);
    if (tags.includes('fractured') || /Fractured/i.test(hdr ?? '')) r.fr = 1;
    if (tags.includes('desecrated') || /Desecrated/i.test(hdr ?? '')) r.ds = 1;
    mods.push(r);
    i += b.nl;
  }

  const b = gd.bases[base];
  const implicits: ModRoll[] = b.im.map((mi) => {
    const r = rollValues(gd, mi);
    for (const l of implicitLines) {
      const v = tryMatch(gd, mi, [l], 0);
      if (v) { r.v = v.map((x, k) => (x === undefined ? r.v[k] : x)); break; }
    }
    return r;
  });

  // runes: match rune lines to the socketables of this item class (greedy, by full text)
  const sock = gd.page(base).sock ?? {};
  const runes: string[] = [];
  let rl = [...runeLines];
  const entries = Object.entries(sock).sort((a, b) => b[1].length - a[1].length);
  while (rl.length) {
    const hit = entries.find(([, t]) => { const ls = t.split('\n'); return ls.every((x, k) => rl[k]?.toLowerCase() === x.toLowerCase()); });
    if (!hit) { warnings.push(`Unrecognised rune line: "${rl[0]}"`); rl = rl.slice(1); continue; }
    runes.push(hit[0]);
    rl = rl.slice(hit[1].split('\n').length);
  }
  if (rarity === 'unique') warnings.push('Unique items are shown but uniques cannot be crafted on');
  const item: Item = {
    base, ilvl, rarity, quality, implicits, mods, enchants: [],
    name: rarity === 'rare' || rarity === 'unique' ? names[0] : undefined,
    corrupted, sanctified, mirrored,
    sockets: Math.max(sockets, runes.length) || undefined,
    runes: runes.length ? runes : undefined,
    qtype,
  };
  const pre = mods.filter((r) => (r.un ? r.side === 0 : gd.mods[r.m].g === 'prefix')).length;
  const suf = mods.length - pre;
  if (rarity === 'magic' && (pre > 1 || suf > 1)) warnings.push('More affixes than a Magic item can have — some lines were probably merged in the tooltip. Use Ctrl+Alt+C for exact parsing.');
  if (rarity === 'rare' && (pre > 3 || suf > 3)) warnings.push('More than 3 prefixes or suffixes were detected. Use Ctrl+Alt+C in game for exact modifier parsing.');
  return { item, warnings };
}
