import { useMemo, useState } from 'preact/hooks';
import { familiesOn, rangeText } from '../../engine';
import { gd, item, notify, tick } from '../state';
import { planTarget } from './PlannerPanel';
import { save } from '../state';

const LEVELS: [string, number][] = [['Normal', 0], ['Greater (35+)', 35], ['Perfect (50+)', 50], ['Greater T/A (44+)', 44], ['Perfect T/A (70+)', 70]];

interface Fam { key: string; label: string; side: 0 | 1; weight: number; tiers: { mod: number; w: number; tier: number; lvl: number; text: string }[]; blocked: boolean }

export function ModPool() {
  tick.value;
  const g = gd.value!;
  const it = item.value!;
  const [minLvl, setMinLvl] = useState(0);
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [incDes, setIncDes] = useState(false);
  const data = useMemo(() => {
    const page = g.page(it.base);
    const fams = familiesOn(g, it);
    const map = new Map<string, Fam>();
    const pool = incDes ? [...page.pool, ...page.des.map(([i]) => [i, 600] as [number, number])] : page.pool;
    for (const [i, w] of pool) {
      const m = g.mods[i];
      if (m.g !== 'prefix' && m.g !== 'suffix') continue;
      if (m.l > it.ilvl || m.l < minLvl) continue;
      const side = m.g === 'prefix' ? 0 : 1;
      const key = side + '|' + m.f.join(',') + '|' + m.t;
      let f = map.get(key);
      if (!f) map.set(key, (f = { key, label: m.t.replace(/\{\d+\}/g, '#'), side, weight: 0, tiers: [], blocked: m.f.some((x) => fams.has(x)) }));
      f.weight += w;
      f.tiers.push({ mod: i, w, tier: g.tier(g.bases[it.base].p, i)?.tier ?? 0, lvl: m.l, text: rangeText(m) });
    }
    const out: [Fam[], Fam[]] = [[], []];
    for (const f of map.values()) { f.tiers.sort((a, b) => a.tier - b.tier); out[f.side].push(f); }
    const totals = out.map((l) => l.filter((f) => !f.blocked).reduce((s, f) => s + f.weight, 0));
    for (const l of out) l.sort((a, b) => Number(a.blocked) - Number(b.blocked) || b.weight - a.weight);
    return { out, totals };
  }, [it, minLvl, incDes, g]);
  const q = filter.toLowerCase();
  return (
    <div class="modpool">
      <div class="hist-head">
        <h3>Modifier pool <span class="sub">chance per add on that side · {g.raw.pages[g.bases[it.base].p].est ? 'weights estimated' : 'poe2db weights'}</span></h3>
      </div>
      <div class="pool-controls">
        <select value={minLvl} onChange={(e) => setMinLvl(+(e.target as HTMLSelectElement).value)}>
          {LEVELS.map(([l, v]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <input placeholder="filter… (life, fire, crit)" value={filter} onInput={(e) => setFilter((e.target as HTMLInputElement).value)} />
        <label class="sub"><input type="checkbox" checked={incDes} onChange={(e) => setIncDes((e.target as HTMLInputElement).checked)} /> desecrated</label>
      </div>
      <div class="pool-cols">
        {[0, 1].map((side) => (
          <div class="pool-col" key={side}>
            <div class="pool-colhead">{side ? 'Suffixes' : 'Prefixes'}</div>
            {data.out[side].filter((f) => !q || f.label.toLowerCase().includes(q)).map((f) => {
              const pct = f.blocked ? 0 : (f.weight / (data.totals[side] || 1)) * 100;
              const isOpen = open[f.key];
              return (
                <div class={'fam' + (f.blocked ? ' blocked' : '')} key={f.key}>
                  <div class="famhead" onClick={() => setOpen({ ...open, [f.key]: !isOpen })}>
                    <span class="bar" style={{ width: Math.min(100, pct * 3) + '%' }} />
                    <span class="flabel">{f.label}</span>
                    <span class="fpct">{f.blocked ? 'on item' : pct.toFixed(pct < 1 ? 2 : 1) + '%'}</span>
                  </div>
                  {isOpen && f.tiers.map((t) => (
                    <div class="tierrow" key={t.mod}>
                      <span class={'tier t' + Math.min(t.tier, 5)}>T{t.tier}</span>
                      <span class="ttext">{t.text}</span>
                      <span class="tlvl">ilvl {t.lvl}</span>
                      <span class="tw">{t.w}</span>
                      <span class="fpct">{f.blocked ? '' : ((t.w / (data.totals[side] || 1)) * 100).toFixed(2) + '%'}</span>
                      <button class="tadd" title="Add to the craft planner target (this tier or better)" onClick={() => {
                        const m = g.mods[t.mod];
                        const next = [...planTarget.value.filter((c) => !(c.family === m.f[0] && c.text === m.t)), { family: m.f[0], text: m.t, side: m.g as 'prefix' | 'suffix', minTier: t.tier }];
                        planTarget.value = next; save('ce.planTarget', next);
                        notify(`Added to planner target: T${t.tier}+ ${m.t.replace(/\{\d+\}/g, '#')}`);
                      }}>＋</button>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
