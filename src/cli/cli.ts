// CraftedExile headless CLI
//   craftedexile sim strategy.json [--runs 10000] [--seed 1] [--prices prices.json] [--data game.json] [--json]
//   craftedexile replay <share-code-or-url> [--data game.json]
//   craftedexile pool "<base name>" [--ilvl 82]
import { readFileSync, existsSync } from 'fs';
import { dirname, resolve } from 'path';
import { fileURLToPath } from 'url';
import {
  CraftEngine, GameData, PriceTable, DEFAULT_PRICES, runStrategy, decodeShare, fromPayload, modLines, displayName, newItem,
  addChances, fmt, priceOf, optimiseSteps, targetFromItem, resolveText, parseItemText, analyseTarget, describeCond,
} from '../engine';
import type { ModCond } from '../engine';

const args = process.argv.slice(2);
const flag = (k: string, d?: string) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const has = (k: string) => args.includes('--' + k);
const here = dirname(fileURLToPath(import.meta.url));

function loadData(): GameData {
  const candidates = [flag('data'), resolve(here, '../public/data/game.json'), resolve(here, '../dist/data/game.json'), resolve(process.cwd(), 'public/data/game.json')].filter(Boolean) as string[];
  const p = candidates.find((c) => existsSync(c));
  if (!p) { console.error('game.json not found; pass --data path/to/game.json'); process.exit(1); }
  return new GameData(JSON.parse(readFileSync(p, 'utf8')));
}
function loadPrices(): PriceTable {
  const p = flag('prices') ?? [resolve(here, '../public/data/prices.json')].find((c) => existsSync(c));
  return p && existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : DEFAULT_PRICES;
}
function printItem(gd: GameData, it: any) {
  console.log('  ' + displayName(gd, it).join(' — ') + `  (ilvl ${it.ilvl}, ${it.rarity})`);
  for (const r of it.mods) console.log('    ' + modLines(gd, r).join(' / '));
}

async function main() {
  const cmd = args[0];
  if (!cmd || cmd === 'help' || has('help')) {
    console.log(`CraftedExile — Path of Exile 2 crafting simulator (headless)

  sim <strategy.json>        Monte-Carlo a crafting strategy
      --runs N  --seed S  --prices prices.json  --json
  replay <share code|url>    Replay a shared craft and print every step
  pool "<base>" [--ilvl 82]  Show next-modifier chances for a fresh rare of that base
  plan --base "<base>" [--ilvl 82] --mod "maximum life:2" --mod "fire resistance:1" [--thorough]
  plan --item item.txt [--slack 1]
                             Find the cheapest strategy to craft the target modifiers
                             (mod = text found in the modifier, optional :minTier)
`);
    return;
  }
  const gd = loadData();
  const eng = new CraftEngine(gd);
  if (cmd === 'sim') {
    const strat = JSON.parse(readFileSync(args[1], 'utf8'));
    const prices = loadPrices();
    const t0 = Date.now();
    const res = runStrategy(eng, strat, { runs: +(flag('runs') ?? 5000), seed: +(flag('seed') ?? 1), prices, keepExamples: 1 });
    if (has('json')) { console.log(JSON.stringify({ ...res, examples: undefined }, null, 2)); return; }
    console.log(`Runs ${res.runs} in ${Date.now() - t0} ms  (prices: ${prices.source} ${prices.league})`);
    console.log(`Success rate       ${(res.successRate * 100).toFixed(2)}%`);
    console.log(`Cost per success   ${fmt(res.costPerSuccessEx)} ex  (${fmt(res.costPerSuccessEx / (priceOf(prices, 'Divine Orb') ?? 230))} div)`);
    console.log(`Median / p90       ${fmt(res.p50CostEx)} / ${fmt(res.p90CostEx)} ex`);
    console.log(`Avg actions        ${res.avgActions.toFixed(1)}`);
    console.log('Avg usage per attempt:');
    for (const [k, v] of Object.entries(res.avgUsage).sort((a, b) => b[1] - a[1])) console.log(`  ${v.toFixed(2).padStart(9)} × ${k}`);
    if (res.examples[0]) { console.log('Example result:'); printItem(gd, res.examples[0]); }
  } else if (cmd === 'replay') {
    const code = (args[1].match(/c=([A-Za-z0-9_-]+)/)?.[1]) ?? args[1];
    const s = fromPayload(eng, await decodeShare(code));
    console.log('Start:'); printItem(gd, s.start);
    s.steps.forEach((st, i) => {
      console.log(`#${i + 1} ${eng.byId.get(st.a.c)?.name}${st.a.o ? ' + ' + st.a.o.join(', ') : ''}`);
      for (const r of st.removed) console.log('    - ' + modLines(gd, r).join(' / '));
      for (const r of st.added) console.log('    + ' + modLines(gd, r).join(' / '));
    });
    console.log('Result:'); printItem(gd, s.item);
    console.log('Cost:', s.pathCost());
  } else if (cmd === 'pool') {
    const b = gd.findBase(args[1]);
    if (b === undefined) { console.error('Unknown base'); process.exit(1); }
    const it = newItem(gd, b, +(flag('ilvl') ?? 82));
    it.rarity = 'rare';
    for (const side of [0, 1] as const) {
      console.log(side ? '\nSuffixes' : 'Prefixes');
      for (const r of addChances(gd, it, { sides: [side] }).slice(0, 40)) console.log(`  ${(r.chance * 100).toFixed(2).padStart(6)}%  ${gd.mods[r.mod].t.replace(/\{\d+\}/g, '#')}  [${gd.mods[r.mod].id}]`);
    }
  } else if (cmd === 'plan') {
    const prices = loadPrices();
    let base: number | undefined, ilvl = +(flag('ilvl') ?? 82), conds: ModCond[] = [];
    if (flag('item')) {
      const it = parseItemText(gd, readFileSync(flag('item')!, 'utf8')).item;
      base = it.base; ilvl = +(flag('ilvl') ?? it.ilvl);
      conds = targetFromItem(gd, it, +(flag('slack') ?? 0)).conds;
    } else {
      base = gd.findBase(flag('base') ?? '');
      args.forEach((a, i) => {
        if (a !== '--mod') return;
        const [text, tier] = args[i + 1].split(':');
        conds.push(resolveText(gd, base!, text.trim(), tier ? +tier : undefined));
      });
    }
    if (base === undefined) { console.error('Unknown base (use --base "Iron Ring" or --item file.txt)'); process.exit(1); }
    if (!conds.length) { console.error('No target modifiers (--mod "text:tier")'); process.exit(1); }
    const info = analyseTarget(gd, base, ilvl, { conds });
    console.log(`Target on ${gd.bases[base].n} (ilvl ${ilvl}):`);
    info.infos.forEach((ci) => console.log(`  ${ci.side === 0 ? 'P' : ci.side === 1 ? 'S' : '?'} ${describeCond(gd, ci.cond)}  — ${(ci.chance * 100).toFixed(1)}% per roll${ci.magicEss.length ? ', essences: ' + ci.magicEss.join(', ') : ''}`));
    if (info.problems.length) { console.error(info.problems.join('\n')); process.exit(1); }
    const t0 = Date.now();
    const g = optimiseSteps(eng, { base, ilvl, target: { conds }, prices, quick: !has('thorough') });
    let n;
    while (!(n = g.next()).done) process.stderr.write(`\r  searching… ${n.value.done}/${n.value.total}`);
    process.stderr.write('\n');
    const top = n.value.slice(0, +(flag('top') ?? 5));
    const div = priceOf(prices, 'Divine Orb') ?? 230;
    console.log(`Searched in ${((Date.now() - t0) / 1000).toFixed(1)} s (prices: ${prices.source} ${prices.league})\n`);
    top.forEach((r, i) => {
      console.log(`#${i + 1}  ${fmt(r.costPerSuccessEx)} ex (${fmt(r.costPerSuccessEx / div)} div) per item · median ${fmt(r.medianEx)} · p90 ${fmt(r.p90Ex)} · ${(r.successRate * 100).toFixed(0)}% finish`);
      console.log(`    ${r.label}`);
      if (i === 0) {
        r.steps.forEach((s, k) => console.log(`      ${k + 1}. ${s}`));
        console.log('      uses: ' + Object.entries(r.avgUsage).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v.toFixed(1)}× ${k}`).join(', '));
      }
    });
  } else {
    console.error('Unknown command ' + cmd); process.exit(1);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
