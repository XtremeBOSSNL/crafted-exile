import { readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';
import {
  CraftEngine, CraftSession, GameData, counts, decodeShare, encodeShare, familiesOn, fromPayload, modLines, newItem,
  parseItemText, runStrategy, toPayload, computeProps, optimise, analyseTarget, resolveText,
} from '../src/engine';

const gd = new GameData(JSON.parse(readFileSync(new URL('../public/data/game.json', import.meta.url), 'utf8')));
const eng = new CraftEngine(gd);
const ring = gd.findBase('Iron Ring')!;

function rare(seed: number) {
  const s = CraftSession.fresh(eng, ring, 82, seed);
  s.apply('transmute'); s.apply('aug'); s.apply('regal');
  return s;
}

describe('crafting rules', () => {
  it('never exceeds 3 prefixes / 3 suffixes and never duplicates a family', () => {
    for (let seed = 1; seed < 300; seed++) {
      const s = rare(seed);
      while (!s.check('exalt')) s.apply('exalt');
      for (let k = 0; k < 10; k++) s.apply('chaos');
      const [p, x] = counts(gd, s.item);
      expect(p).toBeLessThanOrEqual(3);
      expect(x).toBeLessThanOrEqual(3);
      const fams = s.item.mods.flatMap((r) => gd.mods[r.m].f);
      expect(new Set(fams).size).toBe(fams.length);
      expect(familiesOn(gd, s.item).size).toBe(fams.length);
    }
  });

  it('greater/perfect orbs respect minimum modifier level', () => {
    for (let seed = 1; seed < 200; seed++) {
      const s = rare(seed);
      const before = new Set(s.item.mods.map((r) => r.m));
      if (s.check('pexalt')) continue;
      s.apply('pexalt');
      const added = s.item.mods.filter((r) => !before.has(r.m));
      for (const r of added) expect(gd.mods[r.m].l).toBeGreaterThanOrEqual(50);
    }
  });

  it('omens restrict sides and are consumed', () => {
    const s = rare(7);
    while (!s.check('exalt', ['dextral_exaltation'])) {
      const st = s.apply('exalt', ['dextral_exaltation']);
      expect(st.added.every((r) => gd.mods[r.m].g === 'suffix')).toBe(true);
      expect(st.used).toContain('Omen of Dextral Exaltation');
    }
    expect(counts(gd, s.item)[1]).toBe(3);
  });

  it('greys out currencies that cannot be used', () => {
    const s = CraftSession.fresh(eng, ring, 82, 1);
    expect(s.check('exalt')).toBeTruthy();
    expect(s.check('chaos')).toBeTruthy();
    expect(s.check('transmute')).toBeNull();
    s.apply('vaal');
    expect(s.check('transmute')).toMatch(/Corrupted/);
  });

  it('desecration + reveal produces a desecrated mod', () => {
    const s = rare(3);
    s.apply('preserved_collarbone');
    expect(s.item.mods.some((r) => r.un)).toBe(true);
    const opts = s.revealChoices();
    expect(opts.length).toBeGreaterThan(0);
    s.apply('reveal', [], { p: 0 });
    expect(s.item.mods.some((r) => r.un)).toBe(false);
    expect(s.item.mods.some((r) => r.ds)).toBe(true);
  });

  it("Hinekora's Lock preview equals the real outcome", () => {
    const s = rare(11);
    s.apply('hinekora');
    const pv = s.preview('chaos');
    s.apply('chaos');
    expect(JSON.stringify(pv!.mods)).toBe(JSON.stringify(s.item.mods));
  });
});

describe('share codes', () => {
  it('replay the exact same item', async () => {
    const s = rare(99);
    for (let i = 0; i < 50; i++) s.apply('chaos');
    s.undo(); s.undo();
    s.apply('exalt');
    const code = await encodeShare(toPayload(s));
    const s2 = fromPayload(eng, await decodeShare(code));
    expect(JSON.stringify(s2.item.mods)).toBe(JSON.stringify(s.item.mods));
    expect(s2.steps.length).toBe(s.steps.length);
  });
});

describe('parser', () => {
  it('parses a plain Ctrl+C rare', () => {
    const { item, warnings } = parseItemText(gd, `Item Class: Rings
Rarity: Rare
Gale Coil
Iron Ring
--------
Requires: Level 56
--------
Item Level: 81
--------
Adds 1 to 4 Physical Damage to Attacks (implicit)
--------
+75 to maximum Life
+12% to Fire Resistance
+33% to Cold Resistance
+21 to Dexterity
`);
    expect(warnings).toEqual([]);
    expect(item.ilvl).toBe(81);
    expect(item.mods.map((r) => modLines(gd, r)[0])).toEqual(['+75 to maximum Life', '+12% to Fire Resistance', '+33% to Cold Resistance', '+21 to Dexterity']);
  });
  it('round-trips a crafted item through its own text', () => {
    for (let seed = 1; seed < 40; seed++) {
      const s = rare(seed);
      while (!s.check('exalt')) s.apply('exalt');
      const it = s.item;
      const text = ['Item Class: Rings', 'Rarity: Rare', it.name, 'Iron Ring', '--------', `Item Level: ${it.ilvl}`, '--------',
        ...it.mods.flatMap((r) => modLines(gd, r))].join('\n');
      const p = parseItemText(gd, text);
      expect(p.item.mods.map((r) => gd.mods[r.m].t).sort()).toEqual(it.mods.map((r) => gd.mods[r.m].t).sort());
    }
  });
});

describe('simulator', () => {
  it('runs a strategy deterministically', () => {
    const strat = {
      base: 'Iron Ring', ilvl: 82,
      target: { all: [{ text: 'maximum life', minTier: 3 }] },
      rules: [
        { if: { rarity: 'normal' }, use: 'transmute' },
        { if: { rarity: 'magic', lacks: { all: [{ text: 'maximum life', minTier: 3 }] } }, use: 'annul' },
        { if: { rarity: 'magic' }, use: 'aug' },
      ],
    };
    const a = runStrategy(eng, strat, { runs: 200, seed: 5 });
    const b = runStrategy(eng, strat, { runs: 200, seed: 5 });
    expect(a.avgCostEx).toBe(b.avgCostEx);
    expect(a.successRate).toBeGreaterThan(0.9);
  });
});

void newItem;

describe('quality & sockets', () => {
  it('quality currencies add 5/2/1% by rarity and cap at 20', () => {
    const b = gd.findBase('Warlord Cuirass')!;
    const s = CraftSession.fresh(eng, b, 82, 3);
    s.apply('scrap');
    expect(s.item.quality).toBe(5);
    s.apply('transmute'); s.apply('scrap');
    expect(s.item.quality).toBe(7);
    while (!s.check('scrap')) s.apply('scrap');
    expect(s.item.quality).toBe(20);
    expect(s.check('whetstone')).toMatch(/Only/);
  });
  it('artificer respects max sockets and runes fill them', () => {
    const b = gd.findBase('Warlord Cuirass')!;
    const s = CraftSession.fresh(eng, b, 82, 3);
    s.apply('artificer'); s.apply('artificer');
    expect(s.check('artificer')).toMatch(/maximum/);
    const rune = Object.keys(gd.page(b).sock!)[0];
    s.apply('sock:' + rune); s.apply('sock:' + rune);
    expect(s.item.runes).toEqual([rune, rune]);
    expect(s.check('sock:' + rune)).toMatch(/filled/);
    const ring = CraftSession.fresh(eng, gd.findBase('Iron Ring')!, 82, 3);
    expect(ring.check('artificer')).toMatch(/cannot have sockets/);
  });
  it('catalysts set quality type on rings and boost matching mods', async () => {
    const s = rare(5);
    s.apply('cat:Flesh Catalyst');
    expect(s.item.qtype).toBe('life');
    expect(s.item.quality).toBe(1);
    const code = await encodeShare(toPayload(s));
    const s2 = fromPayload(eng, await decodeShare(code));
    expect(s2.item.qtype).toBe('life');
  });
});

describe('runes affect properties', () => {
  it('an Iron Rune raises energy shield on int boots', () => {
    const pg = 'Boots_int';
    const b = gd.bases.findIndex((x) => x.p === pg && x.pr.energy_shield);
    const s = CraftSession.fresh(eng, b, 82, 1);
    const before = computeProps(gd, s.item).props.find((p) => p.label === 'Energy Shield')!.value;
    s.apply('artificer');
    s.apply('sock:Greater Iron Rune');
    const after = computeProps(gd, s.item).props.find((p) => p.label === 'Energy Shield')!.value;
    expect(+after).toBeGreaterThan(+before);
  });
});

describe('forgemarks', () => {
  it('marks a chosen modifier and reforges it into a fractured modifier', () => {
    const s = rare(21);
    while (!s.check('exalt')) s.apply('exalt');
    const target = s.item.mods[2];
    s.apply('vermilion_gold', [], { p: 2 });
    expect(s.item.mods.some((r) => r.fm === 1)).toBe(true);
    expect(s.item.mods).not.toContain(target);
    s.apply('reforge');
    expect(s.item.mods.filter((r) => r.fr).length).toBe(1);
    expect(s.item.mods.length).toBe(6);
    expect(s.check('vermilion_gold')).toMatch(/Fractured/);
  });
  it('bloodmarks only replace suffixes and become Bloodforged modifiers', () => {
    const s = rare(22);
    while (!s.check('exalt')) s.apply('exalt');
    const pre = s.item.mods.findIndex((r) => gd.mods[r.m].g === 'prefix');
    expect(() => s.apply('bloodvial_rithva', [], { p: pre })).toThrow();
    const suf = s.item.mods.findIndex((r) => gd.mods[r.m].g === 'suffix');
    s.apply('bloodvial_rithva', [], { p: suf });
    expect(s.check('bloodvial_rithva')).toMatch(/single Bloodmark/);
    s.apply('reforge');
    const blood = s.item.mods.find((r) => r.fr)!;
    expect(gd.mods[blood.m].d).toBe('conquerors');
  });
});

describe('planner', () => {
  it('finds a finishing strategy for a simple target', () => {
    const base = gd.findBase('Iron Ring')!;
    const res = optimise(eng, { base, ilvl: 82, quick: true, target: { conds: [{ text: 'maximum life', minTier: 4 }] } });
    expect(res.length).toBeGreaterThan(0);
    expect(res[0].successRate).toBeGreaterThan(0.9);
    expect(isFinite(res[0].costPerSuccessEx)).toBe(true);
  }, 60000);
  it('rejects impossible targets', () => {
    const base = gd.findBase('Iron Ring')!;
    const conds = ['maximum life', 'maximum mana', 'evasion rating', 'increased fire damage'].map((t) => resolveText(gd, base, t));
    const info = analyseTarget(gd, base, 82, { conds });
    expect(info.problems.length).toBeGreaterThan(0);
  });
});
