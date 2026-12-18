// Prices: produced hourly by a GitHub Action from poe.ninja (public/data/prices.json).
// Values are stored relative to one "primary" currency; we convert to whatever unit the user picks.

export interface PriceTable {
  league: string;
  updated: string;
  source: string;
  /** item name -> value in Exalted Orbs */
  ex: Record<string, number>;
}

export type Unit = 'Exalted Orb' | 'Chaos Orb' | 'Divine Orb';

export const DEFAULT_PRICES: PriceTable = {
  league: 'fallback',
  updated: '',
  source: 'built-in estimates (no live data loaded)',
  ex: {
    'Exalted Orb': 1, 'Chaos Orb': 8, 'Divine Orb': 230, 'Orb of Transmutation': 0.05, 'Orb of Augmentation': 0.07,
    'Regal Orb': 0.4, 'Orb of Alchemy': 0.3, 'Orb of Annulment': 15, 'Vaal Orb': 2.6, 'Fracturing Orb': 60,
    "Hinekora's Lock": 300, 'Greater Orb of Transmutation': 0.3, 'Greater Orb of Augmentation': 0.5,
    'Greater Regal Orb': 1, 'Greater Exalted Orb': 5, 'Greater Chaos Orb': 35, 'Perfect Orb of Transmutation': 2,
    'Perfect Orb of Augmentation': 3, 'Perfect Regal Orb': 8, 'Perfect Exalted Orb': 60, 'Perfect Chaos Orb': 230,
  },
};

export function priceOf(p: PriceTable, name: string): number | undefined {
  return p.ex[name];
}

export function convert(p: PriceTable, ex: number, unit: Unit): number {
  const u = p.ex[unit] ?? DEFAULT_PRICES.ex[unit] ?? 1;
  return ex / u;
}

export function totalCost(p: PriceTable, counts: Record<string, number>) {
  let ex = 0;
  const missing: string[] = [];
  for (const [k, n] of Object.entries(counts)) {
    const v = priceOf(p, k);
    if (v === undefined) missing.push(k);
    else ex += v * n;
  }
  return { ex, missing };
}

export function fmt(v: number): string {
  if (!isFinite(v)) return '∞';
  if (v >= 100) return Math.round(v).toLocaleString();
  if (v >= 10) return v.toFixed(1);
  if (v >= 1) return v.toFixed(2);
  return v.toPrecision(2);
}
