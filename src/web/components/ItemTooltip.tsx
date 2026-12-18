import type { GameData, Item, ModRoll } from '../../engine';
import { QTYPE_LABEL, catalystMult, computeProps, displayName, modLines, rangeText, rollQuality, sideOf } from '../../engine';

const CLASS_NAMES: Record<string, string> = {
  'Body Armour': 'Body Armours', Helmet: 'Helmets', Gloves: 'Gloves', Boots: 'Boots', Ring: 'Rings', Amulet: 'Amulets',
  Belt: 'Belts', Warstaff: 'Quarterstaves', TowerShield: 'Shields', CrestShield: 'Shields', Targe: 'Shields',
  Buckler: 'Bucklers', Focus: 'Foci', Quiver: 'Quivers', UtilityFlask: 'Charms', LifeFlask: 'Life Flasks', ManaFlask: 'Mana Flasks',
  Jewel: 'Jewels', TrapTool: 'Traps',
};

function ModRow({ gd, it, r, adv, kind, highlight, pick }: { gd: GameData; it: Item; r: ModRoll; adv: boolean; kind: 'imp' | 'exp' | 'ench'; highlight?: 'add' | 'none'; pick?: { ok: boolean; why?: string; onPick: () => void } }) {
  const mult = kind === 'exp' ? catalystMult(gd, it, r) : 1;
  const lines = modLines(gd, r, mult);
  const mod = r.m >= 0 ? gd.mods[r.m] : undefined;
  const tier = mod && kind === 'exp' ? gd.tier(gd.bases[it.base].p, r.m) : undefined;
  const cls = ['mod', kind, r.fr ? 'fractured' : '', r.ds ? 'desecrated' : '', r.un ? 'unrevealed' : '', highlight === 'add' ? 'added' : '', mult > 1 ? 'catalysed' : '', r.fm ? 'forgemark fm' + r.fm : '', pick ? (pick.ok ? 'pickable' : 'unpickable') : ''].join(' ');
  const side = sideOf(gd, r);
  const q = rollQuality(gd, r);
  return (
    <div class={cls} onClick={pick?.ok ? pick.onPick : undefined} title={pick ? (pick.ok ? 'Click to mark this modifier' : pick.why) : undefined}>
      {adv && kind === 'exp' && (
        <div class="mod-head">
          {r.un ? 'Unrevealed' : <>
            {r.fm ? (r.fm === 5 ? 'Upgrading Forgemark · ' : '') : ''}{r.fr ? 'Fractured ' : r.ds ? 'Desecrated ' : ''}{side === 0 ? 'Prefix' : side === 1 ? 'Suffix' : 'Modifier'} "{mod?.n}"
            {tier && <span class={'tier t' + Math.min(tier.tier, 5)}> T{tier.tier}</span>}
            <span class="lvl"> lvl {mod?.l}</span>
            {mod?.tg.length ? <span class="tags"> — {mod.tg.slice(0, 3).join(', ')}</span> : null}
          </>}
        </div>
      )}
      {lines.map((l, i) => (
        <div class="mod-line" key={i}>
          {l}
          {adv && mod && mod.r.length > 0 && i === 0 && (
            <span class="range" title={rangeText(mod)}>
              {' '}[{mod.r.map(([a, b]) => (a === b ? a : `${a}–${b}`)).join(' / ')}]{q >= 0.999 ? ' ★' : ''}
            </span>
          )}
          {kind === 'imp' && adv && <span class="tagnote"> (implicit)</span>}
          {kind === 'ench' && <span class="tagnote"> (enchant)</span>}
        </div>
      ))}
    </div>
  );
}

export function ItemTooltip({ gd, it, adv, compare, pickMod }: { gd: GameData; it: Item; adv: boolean; compare?: Item | null; pickMod?: { check: (idx: number) => string | null; onPick: (idx: number) => void } }) {
  const b = gd.bases[it.base];
  const names = displayName(gd, it);
  const { props, reqs } = computeProps(gd, it);
  const prevProps = compare ? new Map(computeProps(gd, compare).props.map((p) => [p.label, p.value])) : undefined;
  const prevIds = compare ? new Set(compare.mods.map((r) => r.m + ':' + (r.side ?? ''))) : undefined;
  return (
    <div class={`tooltip r-${it.rarity}${names.length > 1 ? ' double' : ''}`}>
      <div class="tt-header">
        <span class="tt-orn l" /><span class="tt-orn r" />
        {names.map((n, i) => <div class={'tt-name' + (i ? ' base' : '')} key={i}>{n}</div>)}
      </div>
      <div class="tt-body">
        <div class="prop dim">{CLASS_NAMES[b.c] ?? b.c}</div>
        {it.quality > 0 && <div class="prop"><span class="dim">Quality{it.qtype ? ` (${QTYPE_LABEL.get(it.qtype)} Modifiers)` : ''}: </span><span class="aug">+{it.quality}%</span></div>}
        {props.map((p, i) => (
          <div class="prop" key={i}>
            <span class="dim">{p.label}: </span>
            <span class={p.aug ? 'aug' : 'val'} style={p.color ? { color: p.color } : undefined}>{p.value}</span>
            {prevProps && prevProps.get(p.label) !== undefined && prevProps.get(p.label) !== p.value && <span class="was"> (was {prevProps.get(p.label)})</span>}
          </div>
        ))}
        {(it.sockets ?? 0) > 0 && (
          <div class="prop sockets"><span class="dim">Sockets: </span>
            {Array.from({ length: it.sockets! }, (_, i) => {
              const rn = it.runes?.[i];
              const ic = rn ? gd.icon(rn) : undefined;
              return <span class={'socket' + (rn ? ' filled' : '')} key={i} title={rn ?? 'Empty Augment Socket'}>{ic ? <img src={ic} alt="" /> : null}</span>;
            })}
          </div>
        )}
        {reqs && <><div class="sep" /><div class="prop dim">{reqs.replace(/(\d+)/g, '$1')}</div></>}
        <div class="sep" />
        <div class="prop"><span class="dim">Item Level: </span><span class="val">{it.ilvl}</span></div>
        {(it.runes?.length ?? 0) > 0 && <>
          <div class="sep" />
          {it.runes!.map((rn, i) => (gd.page(it.base).sock?.[rn] ?? '').split('\n').map((l, k) => (
            <div class="mod rune" key={i + ':' + k}>{l}{adv && k === 0 && <span class="tagnote"> ({rn})</span>}</div>
          )))}
        </>}
        {it.enchants.length > 0 && <><div class="sep" />{it.enchants.map((r, i) => <ModRow key={'e' + i} gd={gd} it={it} r={r} adv={adv} kind="ench" />)}</>}
        {it.implicits.length > 0 && it.implicits.some((r) => modLines(gd, r).length) && <>
          <div class="sep" />
          {it.implicits.map((r, i) => <ModRow key={'i' + i} gd={gd} it={it} r={r} adv={adv} kind="imp" />)}
        </>}
        {it.mods.length > 0 && <>
          <div class="sep" />
          {it.mods.map((r, i) => (
            <ModRow key={i} gd={gd} it={it} r={r} adv={adv} kind="exp"
              highlight={prevIds && !prevIds.has(r.m + ':' + (r.side ?? '')) ? 'add' : undefined}
              pick={pickMod ? (() => { const why = pickMod.check(i); return { ok: !why, why: why ?? undefined, onPick: () => pickMod.onPick(i) }; })() : undefined} />
          ))}
        </>}
        {it.rarity === 'normal' && it.mods.length === 0 && adv && <><div class="sep" /><div class="prop dim small">No modifiers</div></>}
        {(it.corrupted || it.sanctified || it.foresee || it.mirrored) && <div class="sep" />}
        {it.corrupted && <div class="corrupted">Corrupted</div>}
        {it.sanctified && <div class="sanctified">Sanctified</div>}
        {it.mirrored && <div class="mirrored">Mirrored</div>}
        {it.foresee && <div class="foresee">Foreseeing — hover a currency to see its result</div>}
      </div>
    </div>
  );
}
