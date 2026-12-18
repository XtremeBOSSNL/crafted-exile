// Item properties as shown on the tooltip (defences, weapon damage, requirements), including
// local modifiers and quality.
import type { GameData } from './data';
import { Item, statValues } from './item';
import { socketedRolls } from './runes';

export interface PropLine { label: string; value: string; aug: boolean; color?: string }

export function computeProps(gd: GameData, it: Item): { props: PropLine[]; reqs: string } {
  const b = gd.bases[it.base];
  const pr = b.pr ?? {};
  const st: Record<string, number> = {};
  for (const r of [...it.implicits, ...it.mods, ...it.enchants]) {
    for (const [k, v] of Object.entries(statValues(gd, r))) st[k] = (st[k] ?? 0) + v;
  }
  // socketed runes / soul cores, scaled by "increased effect of Socketed Augments"
  const sockMult = 1 + (st['local_socketed_items_effect_+%'] ?? 0) / 100;
  for (const r of socketedRolls(gd, it)) {
    for (const [k, v] of Object.entries(statValues(gd, r))) st[k] = (st[k] ?? 0) + v * sockMult;
  }
  const props: PropLine[] = [];
  const q = it.quality || 0;
  const cat = b.cat;
  const val = (o: any) => (typeof o === 'object' && o ? o.max ?? o.min ?? 0 : o ?? 0);

  // ---- defences
  const defInc = (k: string) =>
    (st[k] ?? 0) + (st['local_armour_and_evasion_+%'] && (k.includes('physical') || k.includes('evasion')) ? st['local_armour_and_evasion_+%'] : 0) +
    (st['local_armour_and_energy_shield_+%'] && (k.includes('physical') || k.includes('energy')) ? st['local_armour_and_energy_shield_+%'] : 0) +
    (st['local_evasion_and_energy_shield_+%'] && (k.includes('evasion') || k.includes('energy')) ? st['local_evasion_and_energy_shield_+%'] : 0) +
    (st['local_armour_and_evasion_and_energy_shield_+%'] ?? 0);
  const def = (label: string, baseV: number, flatK: string, incK: string) => {
    if (!baseV) return;
    const flat = st[flatK] ?? 0;
    const inc = defInc(incK) + (cat === 'armour' ? q : 0);
    const v = Math.round((baseV + flat) * (1 + inc / 100));
    props.push({ label, value: String(v), aug: v !== baseV });
  };
  if (pr.block) props.push({ label: 'Block chance', value: `${pr.block + (st['local_additional_block_chance_%'] ?? 0)}%`, aug: !!st['local_additional_block_chance_%'] });
  def('Armour', val(pr.armour), 'local_base_physical_damage_reduction_rating', 'local_physical_damage_reduction_rating_+%');
  def('Evasion Rating', val(pr.evasion), 'local_base_evasion_rating', 'local_evasion_rating_+%');
  def('Energy Shield', val(pr.energy_shield), 'local_energy_shield', 'local_energy_shield_+%');
  if (val(pr.ward)) def('Runic Ward', val(pr.ward), 'local_ward', 'local_ward_+%');
  if (pr.movement_speed) props.push({ label: 'Movement Speed', value: `${pr.movement_speed / 100}%`, aug: false });

  // ---- weapons
  if (pr.physical_damage_max) {
    const inc = (st['local_physical_damage_+%'] ?? 0) + q;
    const lo = Math.round((pr.physical_damage_min + (st['local_minimum_added_physical_damage'] ?? 0)) * (1 + inc / 100));
    const hi = Math.round((pr.physical_damage_max + (st['local_maximum_added_physical_damage'] ?? 0)) * (1 + inc / 100));
    props.push({ label: 'Physical Damage', value: `${lo}-${hi}`, aug: lo !== pr.physical_damage_min || hi !== pr.physical_damage_max });
    const ele: [string, string][] = [];
    for (const [el, col] of [['fire', '#d9532b'], ['cold', '#3f88d9'], ['lightning', '#e6d24a']] as const) {
      const a = st[`local_minimum_added_${el}_damage`], z = st[`local_maximum_added_${el}_damage`];
      if (a || z) ele.push([`${Math.round(a ?? 0)}-${Math.round(z ?? 0)}`, col]);
    }
    if (ele.length) props.push({ label: 'Elemental Damage', value: ele.map((e) => e[0]).join(', '), aug: true, color: ele.length === 1 ? ele[0][1] : undefined });
    const ca = st['local_minimum_added_chaos_damage'], cz = st['local_maximum_added_chaos_damage'];
    if (ca || cz) props.push({ label: 'Chaos Damage', value: `${Math.round(ca)}-${Math.round(cz)}`, aug: true, color: '#d02090' });
    const crit = (pr.critical_strike_chance ?? 0) / 100 + (st['local_critical_strike_chance'] ?? 0) / 100;
    if (crit) props.push({ label: 'Critical Hit Chance', value: `${crit.toFixed(2)}%`, aug: !!st['local_critical_strike_chance'] });
    if (pr.attack_time) {
      const aps = (1000 / pr.attack_time) * (1 + (st['local_attack_speed_+%'] ?? 0) / 100);
      props.push({ label: 'Attacks per Second', value: aps.toFixed(2), aug: !!st['local_attack_speed_+%'] });
    }
    if (pr.reload_time) props.push({ label: 'Reload Time', value: (pr.reload_time / 1000).toFixed(2), aug: false });
  }
  // ---- flasks / charms
  if (pr.life_per_use) props.push({ label: 'Recovers', value: `${pr.life_per_use} Life over ${(pr.duration / 10).toFixed(2)} seconds`, aug: false });
  if (pr.mana_per_use) props.push({ label: 'Recovers', value: `${pr.mana_per_use} Mana over ${(pr.duration / 10).toFixed(2)} seconds`, aug: false });
  if (pr.charges_per_use) props.push({ label: 'Consumes', value: `${pr.charges_per_use} of ${pr.charges_max} Charges on use`, aug: false });

  // ---- requirements (PoE2: mods raise the level requirement to 80% of the highest mod level)
  const rq = b.rq ?? {};
  let lvl = rq.level ?? 0;
  for (const r of it.mods) if (r.m >= 0) lvl = Math.max(lvl, Math.floor(gd.mods[r.m].l * 0.8));
  const parts: string[] = [];
  if (lvl) parts.push(`Level ${lvl}`);
  const attrMul = 1 + (st['local_attribute_requirements_+%'] ?? 0) / 100;
  if (rq.strength) parts.push(`${Math.round(rq.strength * attrMul)} Str`);
  if (rq.dexterity) parts.push(`${Math.round(rq.dexterity * attrMul)} Dex`);
  if (rq.intelligence) parts.push(`${Math.round(rq.intelligence * attrMul)} Int`);
  return { props, reqs: parts.length ? 'Requires: ' + parts.join(', ') : '' };
}
