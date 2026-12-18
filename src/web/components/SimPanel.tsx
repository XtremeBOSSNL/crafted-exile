import { useState } from 'preact/hooks';
import type { SimResult } from '../../engine';
import { convert, fmt } from '../../engine';
import { effectivePrices, gd, item, unit } from '../state';
import { DATA_URL } from '../config';

function example(base: string, ilvl: number) {
  return JSON.stringify({
    base, ilvl,
    target: { all: [{ text: 'maximum life', minTier: 2 }] },
    rules: [
      { if: { rarity: 'normal' }, use: 'transmute' },
      { if: { rarity: 'magic', lacks: { all: [{ text: 'maximum life', minTier: 2 }] } }, use: 'annul' },
      { if: { rarity: 'magic', mods: [0, 1] }, use: 'aug' },
    ],
    maxActions: 2000,
  }, null, 2);
}

export function SimPanel() {
  const g = gd.value!;
  const it = item.value!;
  const [text, setText] = useState(() => localStorage.getItem('ce.simStrategy') ?? example(g.bases[it.base].n, it.ilvl));
  const [runs, setRuns] = useState(2000);
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ res?: SimResult; ms?: number; error?: string } | null>(null);
  const run = () => {
    let strategy;
    try { strategy = JSON.parse(text); } catch (e) { setOut({ error: 'Invalid JSON: ' + (e as Error).message }); return; }
    localStorage.setItem('ce.simStrategy', text);
    setBusy(true);
    const w = new Worker(new URL('../simWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e) => {
      setBusy(false);
      w.terminate();
      setOut(e.data.ok ? { res: e.data.res, ms: e.data.ms } : { error: e.data.error });
    };
    w.postMessage({ dataUrl: new URL(DATA_URL, location.href).toString(), strategy, runs, prices: effectivePrices.value, seed: (Math.random() * 2 ** 32) >>> 0 });
  };
  const p = effectivePrices.value;
  const c = (ex: number) => `${fmt(convert(p, ex, unit.value))} ${unit.value.replace(' Orb', '')}`;
  return (
    <div class="panel-body sim">
      <p class="muted small">
        A strategy is a list of rules checked top-to-bottom each step; the first matching rule's currency is used, until the <code>target</code> is met.
        Conditions: <code>rarity, mods, prefixes, suffixes, openPrefix, openSuffix, has, lacks, unrevealed, not</code>. Mod matchers: <code>text, family, id, side, minTier, minLevel, min</code>.
        Currencies: <code>transmute aug regal alch exalt chaos annul divine gexalt pchaos … ess:&lt;Essence name&gt; preserved_rib reveal</code>; add <code>"omens": ["dextral_exaltation"]</code>.
        The same engine runs headless: <code>npx craftedexile sim strategy.json</code>.
      </p>
      <textarea class="code" rows={16} value={text} onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} spellcheck={false} />
      <div class="row-end">
        <button onClick={() => setText(example(g.bases[it.base].n, it.ilvl))}>Reset example</button>
        <label>Runs <input type="number" value={runs} min={10} max={200000} onInput={(e) => setRuns(+(e.target as HTMLInputElement).value)} /></label>
        <button class="primary" disabled={busy} onClick={run}>{busy ? 'Simulating…' : 'Run simulation'}</button>
      </div>
      {out?.error && <div class="error">{out.error}</div>}
      {out?.res && (
        <div class="sim-res">
          <div class="kpis">
            <div><span>Success rate</span><b>{(out.res.successRate * 100).toFixed(1)}%</b></div>
            <div><span>Cost per success</span><b>{c(out.res.costPerSuccessEx)}</b></div>
            <div><span>Median attempt</span><b>{c(out.res.p50CostEx)}</b></div>
            <div><span>90th percentile</span><b>{c(out.res.p90CostEx)}</b></div>
            <div><span>Avg actions</span><b>{out.res.avgActions.toFixed(1)}</b></div>
          </div>
          <div class="muted small">Average currency per attempt:</div>
          <div class="usage">
            {Object.entries(out.res.avgUsage).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
              <div key={k}>{g.icon(k) && <img src={g.icon(k)} width={18} height={18} alt="" />} {v.toFixed(2)}× {k}</div>
            ))}
          </div>
          <div class="muted small">{out.res.runs.toLocaleString()} runs in {Math.round(out.ms!)} ms</div>
        </div>
      )}
    </div>
  );
}
