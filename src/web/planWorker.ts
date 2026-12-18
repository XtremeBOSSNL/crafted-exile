/// <reference lib="webworker" />
// Evaluates a batch of planner strategies (one round of the optimiser) off the main thread.
import { CraftEngine, GameData, analyseTarget, evaluate } from '../engine';
import type { Item, PlanParams, PlanTarget, PriceTable } from '../engine';

let eng: CraftEngine | null = null;

self.onmessage = async (e: MessageEvent) => {
  const m = e.data as { id: number; dataUrl: string; start: Item; base: number; ilvl: number; target: PlanTarget; params: PlanParams[]; runs: number; seed: number; prices: PriceTable; cap: number };
  try {
    if (!eng) eng = new CraftEngine(new GameData(await fetch(m.dataUrl).then((r) => r.json())));
    const info = analyseTarget(eng.gd, m.base, m.ilvl, m.target);
    for (const p of m.params) {
      const res = evaluate(eng, m.start, info.infos, p, m.runs, m.seed, m.prices, 2500, m.cap);
      (self as unknown as Worker).postMessage({ id: m.id, res });
    }
    (self as unknown as Worker).postMessage({ id: m.id, done: true });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id: m.id, error: String((err as Error).message ?? err) });
  }
};
