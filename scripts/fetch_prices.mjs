// Fetches current PoE2 currency prices from poe.ninja (exchange overview) and writes
// public/data/prices.json with every value expressed in Exalted Orbs.
// Also tries to fetch the official trade2 stat list (used for "price check on trade").
// Run by .github/workflows/deploy.yml before each build (on push and every few hours).
import { writeFileSync, mkdirSync } from 'fs';

const UA = 'CraftedExile/0.1 (+https://github.com/XtremeBOSSNL/crafted-exile)';
const BASE = 'https://poe.ninja/poe2/api/economy';
const TYPES = ['Currency', 'Fragments', 'Abyss', 'Essences', 'Ritual', 'Expedition', 'Delirium', 'Breach', 'Verisium', 'SoulCores', 'Runes', 'Idols', 'Forgemarks'];
const out = 'public/data';
mkdirSync(out, { recursive: true });

async function get(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

async function prices() {
  const leagues = await get(`${BASE}/leagues`);
  const league = process.env.LEAGUE || leagues[0]?.id || leagues[0]?.name;
  const leagueName = leagues.find((l) => l.id === league)?.name ?? league;
  console.log('league', league);
  const primaryVal = {}; // name -> value in primary currency
  let primaryName = null;
  for (const type of TYPES) {
    try {
      const j = await get(`${BASE}/exchange/current/overview?league=${encodeURIComponent(league)}&type=${type}`);
      const names = new Map([...(j.items ?? []), ...(j.core?.items ?? [])].filter((i) => i && i.id).map((i) => [i.id, i.name ?? i.text ?? i.id]));
      if (!primaryName && j.core?.primary) primaryName = names.get(j.core.primary) ?? j.core.primary;
      for (const l of j.lines ?? []) {
        const n = names.get(l.id) ?? l.id;
        if (typeof l.primaryValue === 'number') primaryVal[n] = l.primaryValue;
      }
      if (j.core?.rates && j.core?.primary) {
        // rates: how many of X per 1 primary -> value of X in primary = 1/rate
        for (const [id, rate] of Object.entries(j.core.rates)) {
          const n = names.get(id) ?? id;
          if (rate && primaryVal[n] === undefined) primaryVal[n] = 1 / rate;
        }
        const pn = names.get(j.core.primary) ?? j.core.primary;
        primaryVal[pn] = 1;
      }
      console.log(type, (j.lines ?? []).length);
    } catch (e) {
      console.warn('skip', type, e.message);
    }
  }
  const exVal = primaryVal['Exalted Orb'];
  if (!exVal) throw new Error('No Exalted Orb price found');
  const ex = {};
  for (const [k, v] of Object.entries(primaryVal)) ex[k] = +(v / exVal).toPrecision(5);
  ex['Exalted Orb'] = 1;
  const table = { league: leagueName, updated: new Date().toISOString(), source: 'poe.ninja', ex };
  writeFileSync(`${out}/prices.json`, JSON.stringify(table));
  console.log('prices', Object.keys(ex).length, 'divine=', ex['Divine Orb'], 'chaos=', ex['Chaos Orb']);
}

async function tradeStats() {
  try {
    const j = await get('https://www.pathofexile.com/api/trade2/data/stats');
    writeFileSync(`${out}/trade-stats.json`, JSON.stringify(j));
    console.log('trade stats ok');
  } catch (e) {
    console.warn('trade stats unavailable:', e.message);
  }
}

await Promise.allSettled([prices().catch((e) => { console.warn('prices failed:', e.message); }), tradeStats()]);
