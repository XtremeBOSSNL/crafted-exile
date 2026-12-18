// Share codes: a craft is fully described by (data version, seed, start item, actions).
// We serialise to compact JSON using stable string ids (mod ids / base ids, not indexes),
// deflate it and base64url it. Works in browsers and Node >= 18 (CompressionStream).

import type { GameData } from './data';
import type { Item, ModRoll } from './item';
import { Action, CraftEngine, CraftSession } from './session';

type CRoll = [string, number[], number?]; // [modId, values, flags]
interface CItem { b: string; l: number; r: string; n?: string; q?: number; qt?: string; i?: CRoll[]; m?: CRoll[]; e?: CRoll[]; c?: 1; s?: number; k?: string[]; x?: 1 }
export interface SharePayload { v: 1; d: string; s: number; i: CItem; a: (string | number | (string | number)[])[][]; t?: string }

const FL = { fr: 1, ds: 2, un: 4, side: 8 };

function encRoll(gd: GameData, r: ModRoll): CRoll {
  const f = (r.fr ? FL.fr : 0) | (r.ds ? FL.ds : 0) | (r.un ? FL.un : 0) | (r.side ? FL.side : 0) | ((r.fm ?? 0) << 4);
  const id = r.un ? (r.ml ? 'ml' + r.ml : '') + (r.lord ? '|' + r.lord : '') : r.m < 0 ? '' : gd.mods[r.m].id;
  return f ? [id, r.v, f] : [id, r.v];
}
function decRoll(gd: GameData, c: CRoll): ModRoll {
  const f = c[2] ?? 0;
  if (f & FL.un) {
    const [ml, lord] = c[0].split('|');
    const r: ModRoll = { m: -1, v: [], un: 1, side: f & FL.side ? 1 : 0 };
    if (ml?.startsWith('ml')) r.ml = +ml.slice(2);
    if (lord) r.lord = lord;
    return r;
  }
  const fm = (f >> 4) & 7;
  if (fm && fm < 5) return { m: -1, v: [], fm, side: f & FL.side ? 1 : 0 };
  const m = gd.modById.get(c[0]);
  if (m === undefined) throw new Error('Unknown modifier ' + c[0] + ' (game data changed?)');
  const r: ModRoll = { m, v: c[1] };
  if (f & FL.fr) r.fr = 1;
  if (f & FL.ds) r.ds = 1;
  if (fm) r.fm = fm;
  return r;
}

export function encodeItem(gd: GameData, it: Item): CItem {
  const c: CItem = { b: gd.bases[it.base].id, l: it.ilvl, r: it.rarity[0] };
  if (it.name) c.n = it.name;
  if (it.quality) c.q = it.quality;
  if (it.implicits.length) c.i = it.implicits.map((r) => encRoll(gd, r));
  if (it.mods.length) c.m = it.mods.map((r) => encRoll(gd, r));
  if (it.enchants.length) c.e = it.enchants.map((r) => encRoll(gd, r));
  if (it.corrupted) c.c = 1;
  if (it.sockets) c.s = it.sockets;
  if (it.runes?.length) c.k = it.runes;
  if (it.qtype) c.qt = it.qtype;
  if (it.sanctified) c.x = 1;
  return c;
}

export function decodeItem(gd: GameData, c: CItem): Item {
  const base = gd.baseById.get(c.b);
  if (base === undefined) throw new Error('Unknown base ' + c.b);
  const rar = ({ n: 'normal', m: 'magic', r: 'rare', u: 'unique' } as const)[c.r as 'n'] ?? 'normal';
  return {
    base, ilvl: c.l, rarity: rar, name: c.n, quality: c.q ?? 0,
    implicits: (c.i ?? []).map((r) => decRoll(gd, r)),
    mods: (c.m ?? []).map((r) => decRoll(gd, r)),
    enchants: (c.e ?? []).map((r) => decRoll(gd, r)),
    corrupted: !!c.c, sockets: c.s, sanctified: !!c.x, runes: c.k, qtype: c.qt,
  };
}

/** actions: [currency, nonceDelta, omens?, pick?, reroll?] */
export function toPayload(s: CraftSession, title?: string): SharePayload {
  let last = -1;
  const a = s.steps.map((st) => {
    const x: (string | number | (string | number)[])[] = [st.a.c, st.a.n - last - 1];
    last = st.a.n;
    if (st.a.o?.length || st.a.p !== undefined || st.a.rr) x.push(st.a.o ?? []);
    if (st.a.p !== undefined || st.a.rr) x.push(st.a.p ?? 0);
    if (st.a.rr) x.push(1);
    return x;
  });
  const p: SharePayload = { v: 1, d: s.eng.gd.version, s: s.seed, i: encodeItem(s.eng.gd, s.start), a };
  if (title) p.t = title;
  return p;
}

export function fromPayload(eng: CraftEngine, p: SharePayload): CraftSession {
  const s = new CraftSession(eng, decodeItem(eng.gd, p.i), p.s);
  let last = -1;
  for (const x of p.a) {
    const n = last + 1 + (x[1] as number);
    last = n;
    const a: Action = { c: x[0] as string, n };
    if (Array.isArray(x[2]) && x[2].length) a.o = x[2] as string[];
    if (x[3] !== undefined) a.p = x[3] as number;
    if (x[4]) a.rr = 1;
    s.applyAction(a);
  }
  s.spent = s.pathCost();
  return s;
}

// ---------------------------------------------------------------- compression
function b64url(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64url(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}
async function pipe(data: Uint8Array, t: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(t as any);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function encodeShare(p: SharePayload): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(p));
  return b64url(await pipe(json, new CompressionStream('deflate-raw')));
}

export async function decodeShare(code: string): Promise<SharePayload> {
  const raw = await pipe(unb64url(code), new DecompressionStream('deflate-raw'));
  return JSON.parse(new TextDecoder().decode(raw));
}
