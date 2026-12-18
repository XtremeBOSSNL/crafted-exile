import { useState } from 'preact/hooks';
import { convert, fmt, priceOf, totalCost, Unit } from '../../engine';
import { effectivePrices, gd, prices, priceOverrides, save, session, tick, unit } from '../state';
import { tradeUrl } from '../trade';

const UNITS: Unit[] = ['Exalted Orb', 'Chaos Orb', 'Divine Orb'];

function Table({ counts, label }: { counts: Record<string, number>; label: string }) {
  const p = effectivePrices.value;
  const { ex, missing } = totalCost(p, counts);
  const rows = Object.entries(counts).sort((a, b) => (priceOf(p, b[0]) ?? 0) * b[1] - (priceOf(p, a[0]) ?? 0) * a[1]);
  const [edit, setEdit] = useState<string | null>(null);
  return (
    <div class="cost-table">
      <div class="cost-total">
        <span>{label}</span>
        <b>{fmt(convert(p, ex, unit.value))} {unit.value.replace(' Orb', '')}</b>
      </div>
      {rows.map(([k, n]) => {
        const v = priceOf(p, k);
        const icon = gd.value!.icon(k);
        return (
          <div class="cost-row" key={k}>
            {icon ? <img src={icon} width={18} height={18} alt="" /> : <span class="ph" />}
            <span class="cname">{n}× {k}</span>
            {edit === k ? (
              <input class="pinput" type="number" step="any" autoFocus
                value={v ?? ''}
                onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                onBlur={(e) => {
                  const val = parseFloat((e.target as HTMLInputElement).value);
                  const o = { ...priceOverrides.value };
                  if (isFinite(val)) o[k] = val; else delete o[k];
                  priceOverrides.value = o; save('ce.priceOverrides', o); setEdit(null);
                }} />
            ) : (
              <span class={'cval' + (k in priceOverrides.value ? ' override' : '')} title="Click to set your own price (in Exalted Orbs)" onClick={() => setEdit(k)}>
                {v === undefined ? '?' : fmt(convert(p, v * n, unit.value))}
              </span>
            )}
          </div>
        );
      })}
      {missing.length > 0 && <div class="muted small">No price for: {missing.join(', ')} — click “?” to set one.</div>}
    </div>
  );
}

export function CostPanel() {
  tick.value;
  const s = session.value!;
  const path = s.pathCost();
  const p = prices.value;
  return (
    <div class="cost-panel">
      <div class="hist-head">
        <h3>Cost</h3>
        <select value={unit.value} onChange={(e) => { unit.value = (e.target as HTMLSelectElement).value as Unit; save('ce.unit', unit.value); }}>
          {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
        </select>
      </div>
      <Table counts={path} label="This item (current path)" />
      {JSON.stringify(path) !== JSON.stringify(s.spent) && <Table counts={s.spent} label="Total spent (incl. undone)" />}
      <div class="muted small price-src">
        Prices: {p.source}{p.league && p.league !== 'fallback' ? ` · ${p.league}` : ''}{p.updated ? ` · ${new Date(p.updated).toLocaleString()}` : ''}.
        {' '}1 Divine ≈ {fmt(convert(effectivePrices.value, priceOf(effectivePrices.value, 'Divine Orb') ?? 0, 'Exalted Orb'))} Ex · 1 Chaos ≈ {fmt(priceOf(effectivePrices.value, 'Chaos Orb') ?? 0)} Ex
      </div>
      <a class="btn wide" href={tradeUrl(s.item)} target="_blank" rel="noopener">Price check this item on trade ↗</a>
    </div>
  );
}
