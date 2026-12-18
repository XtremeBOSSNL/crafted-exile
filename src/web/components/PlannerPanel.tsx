import { useMemo, useState } from 'preact/hooks';
import { signal } from '@preact/signals';
import type { ModCond, PlanParams, PlanResult, PlanTarget } from '../../engine';
import {
  ROUNDS, analyseTarget, candidates, convert, describeCond, fmt, newItem, rankResults, runPlan, targetFromItem,
} from '../../engine';
import { effectivePrices, eng, gd, item, load, notify, save, session, tick, title, unit } from '../state';
import { DATA_URL } from '../config';

export const planTarget = signal<ModCond[]>(load('ce.planTarget', []));
function setTarget(t: ModCond[]) { planTarget.value = t; save('ce.planTarget', t); }

interface Fam { key: string; side: 'prefix' | 'suffix'; family: string; text: string; tiers: number }

function useFamilies() {
  const g = gd.value!;
  const it = item.value!;
  return useMemo(() => {
    const page = g.bases[it.base].p;
    const map = new Map<string, Fam>();
    for (const [i] of g.raw.pages[page].pool) {
      const m = g.mods[i];
      if (m.l > it.ilvl || (m.g !== 'prefix' && m.g !== 'suffix')) continue;
      const key = m.g + '|' + m.f[0] + '|' + m.t;
      const f = map.get(key);
      if (f) f.tiers++;
      else map.set(key, { key, side: m.g as 'prefix' | 'suffix', family: m.f[0], text: m.t, tiers: 1 });
    }
    return [...map.values()].sort((a, b) => a.side.localeCompare(b.side) || a.text.localeCompare(b.text));
  }, [g, it.base, it.ilvl]);
}

const pretty = (t: string) => t.replace(/\{\d+\}/g, '#').replace(/\n/g, ' / ');

export function PlannerPanel({ close }: { close: () => void }) {
  tick.value;
  const g = gd.value!;
  const it = item.value!;
  const fams = useFamilies();
  const [pickKey, setPickKey] = useState('');
  const [pickTier, setPickTier] = useState(1);
  const [quick, setQuick] = useState(true);
  const [slack, setSlack] = useState(0);
  const [busy, setBusy] = useState(false);
  const [prog, setProg] = useState<{ done: number; total: number; stage: string } | null>(null);
  const [results, setResults] = useState<PlanResult[] | null>(null);
  const [open, setOpen] = useState<number | null>(0);
  const target = planTarget.value;
  const pickFam = fams.find((f) => f.key === pickKey);
  const info = useMemo(() => analyseTarget(g, it.base, it.ilvl, { conds: target }), [target, it.base, it.ilvl]);
  const p = effectivePrices.value;
  const money = (ex: number) => `${fmt(convert(p, ex, unit.value))} ${unit.value.replace(' Orb', '')}`;

  const add = () => {
    if (!pickFam) return;
    setTarget([...target.filter((c) => !(c.family === pickFam.family && c.text === pickFam.text)), { family: pickFam.family, text: pickFam.text, side: pickFam.side, minTier: Math.min(pickTier, pickFam.tiers) }]);
  };

  const run = async () => {
    if (!target.length) { notify('Add at least one target modifier', 'error'); return; }
    if (info.problems.length) { notify(info.problems.join(' '), 'error'); return; }
    setBusy(true); setResults(null);
    const start = newItem(g, it.base, it.ilvl);
    const req: PlanTarget = { conds: target };
    let pool: PlanParams[] = candidates(g, it.base, info, quick);
    const cfg = quick ? ROUNDS.quick : ROUNDS.full;
    const n = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1));
    const workers = Array.from({ length: n }, () => new Worker(new URL('../planWorker.ts', import.meta.url), { type: 'module' }));
    const dataUrl = new URL(DATA_URL, location.href).toString();
    let best = Infinity;
    let final: PlanResult[] = [];
    try {
      for (let r = 0; r < cfg.runs.length; r++) {
        const cap = isFinite(best) && r < cfg.runs.length - 1 ? best * 12 : Infinity;
        const seed = 1 + r * 7919;
        let done = 0;
        const total = pool.length;
        setProg({ done, total, stage: `Round ${r + 1}/${cfg.runs.length}: ${total} strategies × ${cfg.runs[r]} crafts` });
        const out: PlanResult[] = [];
        await Promise.all(workers.map((w, wi) => new Promise<void>((resolve, reject) => {
          const mine = pool.filter((_, k) => k % n === wi);
          if (!mine.length) return resolve();
          w.onmessage = (e) => {
            if (e.data.error) reject(new Error(e.data.error));
            else if (e.data.done) resolve();
            else { out.push(e.data.res); done++; setProg({ done, total, stage: `Round ${r + 1}/${cfg.runs.length}: ${total} strategies × ${cfg.runs[r]} crafts` }); }
          };
          w.postMessage({ id: r, dataUrl, start, base: it.base, ilvl: it.ilvl, target: req, params: mine, runs: cfg.runs[r], seed, prices: p, cap });
        })));
        for (const x of out) if (r > 0 || x.successRate >= 0.5) best = Math.min(best, x.costPerSuccessEx);
        const ranked = rankResults(out);
        final = ranked;
        setResults(ranked.slice(0, 8));
        if (r < cfg.runs.length - 1) pool = ranked.slice(0, Math.max(3, Math.ceil(ranked.length * cfg.keep[r]))).map((x) => x.params);
      }
      setResults(final.slice(0, 10));
      setOpen(0);
    } catch (err) {
      notify('Planner failed: ' + (err as Error).message, 'error');
    } finally {
      workers.forEach((w) => w.terminate());
      setBusy(false); setProg(null);
    }
  };

  const watch = (res: PlanResult) => {
    const e = eng.value!;
    const start = newItem(g, it.base, it.ilvl);
    const { session: s } = runPlan(e, start, info.infos, res.params, res.sampleSeed ?? 1, 2500, undefined, Infinity, false);
    session.value = s;
    title.value = 'Planner: ' + res.label;
    tick.value++;
    close();
    notify(`Loaded a successful sample run (${s.steps.length} steps) — step through it in the history`);
  };

  return (
    <div class="panel-body planner">
      <p class="muted small">
        Pick the modifiers you want on a <b>{g.bases[it.base].n}</b> (item level {it.ilvl}). The planner tries dozens of strategies — different starts, Greater/Perfect currency, omens, annul vs chaos, essences, throwing bad bases away — simulates each one thousands of times with live prices and ranks them by the expected cost to finish one item.
      </p>
      <div class="pl-target">
        {target.length === 0 && <div class="muted">No target yet. Add modifiers below, or use your current item.</div>}
        {target.map((c, i) => {
          const ci = info.infos[i];
          const tiers = fams.find((f) => f.family === c.family && f.text === c.text)?.tiers ?? 9;
          return (
            <div class="pl-row" key={i}>
              <span class={'pl-side ' + (c.side ?? '')}>{c.side === 'prefix' ? 'P' : c.side === 'suffix' ? 'S' : '?'}</span>
              <span class="pl-text">{pretty(c.text ?? describeCond(g, c))}</span>
              <select value={c.minTier ?? tiers} onChange={(e) => { const t = [...target]; t[i] = { ...c, minTier: +(e.target as HTMLSelectElement).value }; setTarget(t); }}>
                {Array.from({ length: tiers }, (_, k) => <option key={k} value={k + 1}>{k === 0 ? 'T1 only' : `T${k + 1} or better`}</option>)}
              </select>
              <span class="muted small pl-chance">{ci ? `${(ci.chance * 100).toFixed(1)}% per roll` : ''}{ci?.magicEss.length ? ' · essence' : ''}</span>
              <button onClick={() => setTarget(target.filter((_, k) => k !== i))}>✕</button>
            </div>
          );
        })}
        {info.problems.map((pr, i) => <div class="error small" key={i}>{pr}</div>)}
      </div>
      <div class="pl-add">
        <select value={pickKey} onChange={(e) => setPickKey((e.target as HTMLSelectElement).value)}>
          <option value="">Add a modifier…</option>
          <optgroup label="Prefixes">{fams.filter((f) => f.side === 'prefix').map((f) => <option key={f.key} value={f.key}>{pretty(f.text)}</option>)}</optgroup>
          <optgroup label="Suffixes">{fams.filter((f) => f.side === 'suffix').map((f) => <option key={f.key} value={f.key}>{pretty(f.text)}</option>)}</optgroup>
        </select>
        <select value={pickTier} onChange={(e) => setPickTier(+(e.target as HTMLSelectElement).value)}>
          {Array.from({ length: pickFam?.tiers ?? 5 }, (_, k) => <option key={k} value={k + 1}>{k === 0 ? 'T1 only' : `T${k + 1} or better`}</option>)}
        </select>
        <button onClick={add} disabled={!pickFam}>Add</button>
        <span class="spacer" />
        <button onClick={() => {
          if (!it.mods.some((r) => r.m >= 0)) { notify('The current item has no modifiers — paste or craft one first', 'error'); return; }
          setTarget(targetFromItem(g, it, slack).conds);
        }} title="Paste an item with Ctrl+V first, then use it as the goal">Use current item as target</button>
        <label class="small muted">tiers ± <select value={slack} onChange={(e) => setSlack(+(e.target as HTMLSelectElement).value)}><option value={0}>exact</option><option value={1}>1 lower ok</option><option value={2}>2 lower ok</option></select></label>
        {target.length > 0 && <button onClick={() => setTarget([])}>Clear</button>}
      </div>
      <div class="row-end">
        <label class="small"><input type="checkbox" checked={!quick} onChange={(e) => setQuick(!(e.target as HTMLInputElement).checked)} /> thorough search (slower, more strategies)</label>
        <button class="primary" disabled={busy || !target.length || info.problems.length > 0} onClick={run}>{busy ? 'Searching…' : 'Find cheapest way'}</button>
      </div>
      {prog && (
        <div class="pl-prog">
          <div class="pl-bar"><span style={{ width: `${(prog.done / Math.max(1, prog.total)) * 100}%` }} /></div>
          <div class="muted small">{prog.stage} — {prog.done}/{prog.total}</div>
        </div>
      )}
      {results && (
        <div class="pl-results">
          {results.map((r, i) => (
            <div class={'pl-res' + (open === i ? ' open' : '')} key={r.label + i}>
              <div class="pl-res-head" onClick={() => setOpen(open === i ? null : i)}>
                <span class="pl-rank">#{i + 1}</span>
                <span class="pl-label">{r.label}</span>
                <span class="pl-cost"><b>{money(r.costPerSuccessEx)}</b><span class="muted small"> per item</span></span>
                <span class="muted small" title="Share of simulated attempts that finished within the action budget">{r.successRate < 0.995 ? `${(r.successRate * 100).toFixed(0)}% finish · ` : ''}{r.runs} sims</span>
              </div>
              {open === i && (
                <div class="pl-res-body">
                  <ol>{r.steps.map((s, k) => <li key={k}>{s}</li>)}</ol>
                  <div class="kpis">
                    <div><span>Expected cost</span><b>{money(r.costPerSuccessEx)}</b></div>
                    <div><span>Lucky half (median)</span><b>{money(r.medianEx)}</b></div>
                    <div><span>Unlucky (90th pct)</span><b>{money(r.p90Ex)}</b></div>
                    <div><span>Actions per attempt</span><b>{r.avgActions.toFixed(0)}</b></div>
                  </div>
                  <div class="muted small">Currency used per finished item:</div>
                  <div class="usage">
                    {Object.entries(r.avgUsage).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
                      <div key={k}>{g.icon(k) && <img src={g.icon(k)} width={18} height={18} alt="" />} {v < 10 ? v.toFixed(1) : Math.round(v)}× {k}</div>
                    ))}
                  </div>
                  <div class="row-end">
                    {r.sampleSeed !== undefined && <button onClick={() => watch(r)}>Watch a successful run</button>}
                  </div>
                </div>
              )}
            </div>
          ))}
          <p class="muted small">Costs use current poe.ninja prices; failed attempts are included. “Fresh base” is priced at {fmt(convert(p, p.ex['Fresh base'] ?? 1, unit.value))} {unit.value.replace(' Orb', '')} — change it in the cost panel if your bases are cheaper/dearer.</p>
        </div>
      )}
    </div>
  );
}
