import { useState } from 'preact/hooks';
import type { CurrencyDef } from '../../engine';
import { OMENS, essenceKind, fmt, convert, maxSockets, priceOf } from '../../engine';
import {
  applyCurrency, effectivePrices, eng, gd, hoverPreview, item, markMode, omens, revealOpen, session, tick, unit,
} from '../state';

function Icon({ name, size = 40 }: { name: string; size?: number }) {
  const src = gd.value!.icon(name);
  const abbr = name.replace(/^(Greater|Perfect|Lesser|Omen of( the)?|Essence of( the)?)\s*/g, '').split(/\s+/).map((w) => w[0]).join('').slice(0, 3);
  return src ? <img src={src} width={size} height={size} alt={name} loading="lazy" draggable={false} /> : <span class="abbr">{abbr}</span>;
}

function Tip({ c, why }: { c: CurrencyDef; why: string | null }) {
  const p = priceOf(effectivePrices.value, c.name);
  return (
    <div class="ctip">
      <div class="ctip-name">{c.name}</div>
      <div class="ctip-desc">{c.group === 'augment' ? (gd.value!.page(item.value!.base).sock?.[c.name] ?? c.desc) : c.desc}</div>
      {c.omens?.length ? <div class="ctip-omens">Affected by: {c.omens.map((o) => OMENS.find((x) => x.id === o)?.name.replace('Omen of ', '')).join(', ')}</div> : null}
      {why && <div class="ctip-why">✕ {why}</div>}
      {p !== undefined && c.id !== 'reveal' && <div class="ctip-price">{fmt(convert(effectivePrices.value, p, unit.value))} {unit.value.replace(' Orb', '')}</div>}
      {!why && <div class="ctip-hint">Click to use{c.id === 'reveal' ? '' : ' · Shift+click ×10'}</div>}
    </div>
  );
}

function Slot({ c }: { c: CurrencyDef }) {
  tick.value;
  const s = session.value!;
  const why = s.check(c.id, [...omens.value]);
  const [hover, setHover] = useState(false);
  const spent = s.spent[c.name];
  const onEnter = () => {
    setHover(true);
    const deterministic = c.group === 'quality' || c.group === 'catalyst' || c.group === 'augment';
    if (!why && (deterministic || (s.item.foresee && c.id !== 'reveal' && c.id !== 'hinekora'))) hoverPreview.value = s.preview(c.id, [...omens.value]);
  };
  const onLeave = () => { setHover(false); hoverPreview.value = null; };
  const onClick = (e: MouseEvent) => {
    if (why) return;
    if (c.interactive === 'reveal') { revealOpen.value = true; return; }
    if (c.interactiveMod) { markMode.value = markMode.value === c.id ? null : c.id; return; }
    const n = e.shiftKey ? 10 : 1;
    for (let i = 0; i < n; i++) {
      if (s.check(c.id, [...omens.value])) break;
      applyCurrency(c.id);
    }
  };
  return (
    <div class={'slot' + (why ? ' disabled' : '') + (markMode.value === c.id ? ' marking' : '') + (c.group === 'perfect' ? ' perfect' : c.group === 'greater' ? ' greater' : '')}
      onMouseEnter={onEnter} onMouseLeave={onLeave} onClick={onClick} role="button" aria-label={c.name} aria-disabled={!!why}>
      <Icon name={c.name} />
      {spent ? <span class="badge">{spent}</span> : null}
      {c.group === 'greater' && <span class="tierbadge">G</span>}
      {c.group === 'perfect' && <span class="tierbadge p">P</span>}
      {hover && <Tip c={c} why={why} />}
    </div>
  );
}

function OmenSlot({ id }: { id: string }) {
  const o = OMENS.find((x) => x.id === id)!;
  const on = omens.value.has(id);
  const [hover, setHover] = useState(false);
  const relevant = item.value && session.value ? eng.value!.currencies.some((c) => c.omens?.includes(id) && !session.value!.check(c.id, [...omens.value, id])) : false;
  const p = priceOf(effectivePrices.value, o.name);
  return (
    <div class={'slot omen' + (on ? ' active' : '') + (relevant ? '' : ' dim')}
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      onClick={() => { const n = new Set(omens.value); on ? n.delete(id) : n.add(id); omens.value = n; }}>
      <Icon name={o.name} />
      {hover && (
        <div class="ctip">
          <div class="ctip-name">{o.name}</div>
          <div class="ctip-desc">{o.desc}</div>
          {p !== undefined && <div class="ctip-price">{fmt(convert(effectivePrices.value, p, unit.value))} {unit.value.replace(' Orb', '')}</div>}
          <div class="ctip-hint">{on ? 'Active — consumed when it triggers. Click to deactivate.' : 'Click to activate (put in inventory)'}</div>
        </div>
      )}
    </div>
  );
}

const ESS_TIERS = ['Lesser', 'Normal', 'Greater', 'Perfect', 'Corrupted'] as const;
function essTier(n: string) {
  if (n.startsWith('Lesser')) return 'Lesser';
  if (n.startsWith('Greater')) return 'Greater';
  if (n.startsWith('Perfect')) return 'Perfect';
  if (essenceKind(n) === 'rare') return 'Corrupted';
  return 'Normal';
}

export function CurrencyPanel() {
  tick.value;
  const e = eng.value!;
  const g = gd.value!;
  const it = item.value!;
  const [showAllEss, setShowAllEss] = useState(false);
  const [augQ, setAugQ] = useState('');
  const [augAll, setAugAll] = useState(false);
  const page = g.page(it.base);
  const by = (grp: string) => e.currencies.filter((c) => c.group === grp);
  const essences = by('essence').filter((c) => showAllEss || page.ess[c.name] !== undefined);
  const alloys = by('alloy').filter((c) => showAllEss || page.ess[c.name] !== undefined);
  const omenGroups = [...new Set(OMENS.map((o) => o.for))];
  const cls = g.bases[it.base].c;
  const catalysts = by('catalyst').filter((c) => (cls === 'Jewel' ? c.name.startsWith('Refined') : (cls === 'Ring' || cls === 'Amulet') && !c.name.startsWith('Refined')));
  const sockNames = Object.keys(page.sock ?? {});
  const q = augQ.toLowerCase();
  const augs = sockNames.filter((n) => !q || n.toLowerCase().includes(q) || (page.sock![n] ?? '').toLowerCase().includes(q));
  const canSocket = maxSockets(g, it) > 0;
  const fakeCtx = { omens: new Set<string>(), used: [], log: [] };
  const forgemarks = by('forgemark').filter((c) => c.id === 'reforge' || !c.check(g, { ...it, rarity: 'rare', corrupted: false, sanctified: false, mirrored: false, ilvl: 1, mods: [] }, fakeCtx)?.startsWith('Only for'));
  return (
    <div class="currency-panel">
      <section>
        <h3>Currency</h3>
        <div class="grid">{['transmute', 'aug', 'regal', 'alch', 'exalt', 'chaos', 'annul', 'divine', 'vaal', 'fracture', 'hinekora'].map((id) => <Slot key={id} c={e.byId.get(id)!} />)}</div>
      </section>
      <section>
        <h3>Greater &amp; Perfect</h3>
        <div class="grid">{[...by('greater'), ...by('perfect')].map((c) => <Slot key={c.id} c={c} />)}</div>
      </section>
      <section>
        <h3>Quality &amp; sockets <span class="sub">{it.quality ? `${it.quality}% quality` : ''}{it.sockets ? ` · ${it.runes?.length ?? 0}/${it.sockets} sockets filled` : ''}</span></h3>
        <div class="grid">{['scrap', 'whetstone', 'etcher', 'bauble', 'artificer'].map((id) => <Slot key={id} c={e.byId.get(id)!} />)}</div>
        {catalysts.length > 0 && <div class="grid small" style={{ marginTop: '5px' }}>{catalysts.map((c) => <Slot key={c.id} c={c} />)}</div>}
      </section>
      {canSocket && sockNames.length > 0 && (
        <section>
          <h3>Runes &amp; soul cores <span class="sub">{it.sockets ? 'click to socket' : "add a socket first (Artificer's Orb)"}</span></h3>
          <input class="aug-search" placeholder="search runes / effects… (fire, life, attack speed)" value={augQ} onInput={(ev) => setAugQ((ev.target as HTMLInputElement).value)} />
          <div class="grid small">{(augAll || q ? augs : augs.slice(0, 36)).map((n) => <Slot key={n} c={e.byId.get('sock:' + n)!} />)}</div>
          {!q && augs.length > 36 && <button class="linkish" onClick={() => setAugAll(!augAll)}>{augAll ? 'Show fewer' : `Show all ${augs.length}`}</button>}
        </section>
      )}
      <section>
        <h3>Forgemarks &amp; Bloodmarks <span class="sub">mark a modifier, then reforge</span></h3>
        <div class="grid">{forgemarks.map((c) => <Slot key={c.id} c={c} />)}</div>
      </section>
      <section>
        <h3>Omens <span class="sub">{omens.value.size ? `${omens.value.size} active` : 'click to activate'}</span></h3>
        {omenGroups.map((grp) => (
          <div class="omen-row" key={grp}>
            <span class="omen-label">{grp}</span>
            <div class="grid small">{OMENS.filter((o) => o.for === grp).map((o) => <OmenSlot key={o.id} id={o.id} />)}</div>
          </div>
        ))}
      </section>
      <section>
        <h3>Desecration</h3>
        <div class="grid">{by('desecration').filter((c) => c.id === 'reveal' || !c.check(g, { ...it, rarity: 'rare', corrupted: false, mods: [] }, { omens: new Set(), used: [], log: [] })?.startsWith('Only')).map((c) => <Slot key={c.id} c={c} />)}</div>
      </section>
      <section>
        <h3>Essences <label class="sub"><input type="checkbox" checked={showAllEss} onChange={(ev) => setShowAllEss((ev.target as HTMLInputElement).checked)} /> show all</label></h3>
        {ESS_TIERS.map((t) => {
          const list = essences.filter((c) => essTier(c.name) === t);
          return list.length ? (
            <div class="omen-row" key={t}>
              <span class="omen-label">{t}</span>
              <div class="grid small">{list.map((c) => <Slot key={c.id} c={c} />)}</div>
            </div>
          ) : null;
        })}
        {!essences.length && <div class="muted small">No essences for this item class.</div>}
      </section>
      {alloys.length > 0 && (
        <section>
          <h3>Alloys</h3>
          <div class="grid small">{alloys.map((c) => <Slot key={c.id} c={c} />)}</div>
        </section>
      )}
    </div>
  );
}
