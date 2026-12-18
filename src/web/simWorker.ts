/// <reference lib="webworker" />
// Runs strategy simulations off the main thread so the UI stays smooth.
import { CraftEngine, GameData, runStrategy, Strategy, PriceTable } from '../engine';

let eng: CraftEngine | null = null;

self.onmessage = async (e: MessageEvent) => {
  const { dataUrl, strategy, runs, prices, seed } = e.data as { dataUrl: string; strategy: Strategy; runs: number; prices: PriceTable; seed: number };
  try {
    if (!eng) eng = new CraftEngine(new GameData(await fetch(dataUrl).then((r) => r.json())));
    const t0 = performance.now();
    const res = runStrategy(eng, strategy, { runs, prices, seed, keepExamples: 0 });
    (self as unknown as Worker).postMessage({ ok: true, res, ms: performance.now() - t0 });
  } catch (err) {
    (self as unknown as Worker).postMessage({ ok: false, error: String((err as Error).message ?? err) });
  }
};
