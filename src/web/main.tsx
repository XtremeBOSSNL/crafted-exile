import { render } from 'preact';
import '@fontsource/alegreya-sc/latin-400.css';
import '@fontsource/alegreya-sc/latin-700.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-600.css';
import './style.css';
import { App } from './App';
import { CraftEngine, GameData, PriceTable } from '../engine';
import { defaultItem, eng, gd, leagueName, loadShareCode, prices, restoreCurrent, startFromItem } from './state';
import { DATA_URL, PRICES_URL, TRADE_STATS_URL } from './config';
import { loadTradeStats } from './trade';

async function boot() {
  const root = document.getElementById('app')!;
  const raw = await fetch(DATA_URL).then((r) => r.json());
  const g = new GameData(raw);
  gd.value = g;
  eng.value = new CraftEngine(g);
  fetch(PRICES_URL).then((r) => (r.ok ? r.json() : null)).then((p: PriceTable | null) => {
    if (p && p.ex) { prices.value = p; leagueName.value = p.league; }
  }).catch(() => {});
  void loadTradeStats(TRADE_STATS_URL);
  const m = location.hash.match(/c=([A-Za-z0-9_-]+)/);
  if (m) await loadShareCode(m[1]);
  else if (!(await restoreCurrent())) startFromItem(defaultItem(g));
  root.innerHTML = '';
  render(<App />, root);
}
boot().catch((e) => {
  document.getElementById('app')!.innerHTML = `<div class="boot-error">Failed to load: ${String(e?.message ?? e)}</div>`;
});
