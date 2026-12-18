import { useEffect, useState } from 'preact/hooks';
import { ItemTooltip } from './components/ItemTooltip';
import { CurrencyPanel } from './components/CurrencyPanel';
import { History } from './components/History';
import { CostPanel } from './components/CostPanel';
import { ModPool } from './components/ModPool';
import { PastePanel, SavesPanel, TopBar } from './components/TopBar';
import { RevealModal } from './components/RevealModal';
import { SimPanel } from './components/SimPanel';
import { PlannerPanel } from './components/PlannerPanel';
import { applyCurrency, eng, gd, hoverPreview, item, markMode, pasteText, redo, revealOpen, session, showTiers, tick, toast, undo } from './state';

function Help() {
  return (
    <div class="panel-body help">
      <h4>Practise crafting with the game's real modifier pool</h4>
      <ul>
        <li><b>Pick a base</b> at the top or <b>paste an item</b>: in game hover an item and press <kbd>Ctrl</kbd>+<kbd>C</kbd> (or <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>C</kbd> for exact tiers), then <kbd>Ctrl</kbd>+<kbd>V</kbd> here.</li>
        <li><b>Use currency</b> from the right. Greyed-out currency can't be used on the current item — hover to see why.</li>
        <li><b>Omens</b> work like in game: activate them, and the next matching currency consumes them.</li>
        <li><b>Desecration</b>: use a bone, then the Well of Souls to choose 1 of 3 modifiers.</li>
        <li><b>Hinekora's Lock</b>: afterwards, hovering a currency shows exactly what it will do.</li>
        <li><b>Back</b> (<kbd>Ctrl</kbd>+<kbd>Z</kbd>) / <b>Forward</b> (<kbd>Ctrl</kbd>+<kbd>Y</kbd>), or click any history step. Repeated currency is collapsed (“Chaos Orb ×20”) — expand to see each roll.</li>
        <li><b>Cost</b> uses live poe.ninja prices (click a price to override it). “Total spent” includes undone attempts.</li>
        <li><b>Share</b> copies a link that replays your exact craft from its seed. <b>Saves</b> are kept in your browser.</li>
        <li><b>Simulate</b> runs a strategy thousands of times to estimate the real cost of a craft.</li>
      </ul>
      <p class="muted small">Modifier data: game files via RePoE; spawn weights: poe2db (community-sourced). Classes without published weights use estimates and are marked. Not affiliated with Grinding Gear Games.</p>
    </div>
  );
}

export function App() {
  tick.value;
  const [panel, setPanel] = useState<string | null>(null);
  const [tab, setTab] = useState<'history' | 'pool'>('history');
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.clipboardData?.getData('text') ?? '';
      const tgt = e.target as HTMLElement;
      if (tgt && (tgt.tagName === 'TEXTAREA' || tgt.tagName === 'INPUT')) return;
      if (pasteText(t)) { e.preventDefault(); setPanel(null); }
    };
    const onKey = (e: KeyboardEvent) => {
      const tgt = e.target as HTMLElement;
      if (tgt && (tgt.tagName === 'TEXTAREA' || tgt.tagName === 'INPUT')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
      else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { e.preventDefault(); redo(); }
      else if (e.key === 'Escape') { setPanel(null); revealOpen.value = false; markMode.value = null; }
      else if (e.key === 'Alt') { e.preventDefault(); showTiers.value = !showTiers.value; }
    };
    window.addEventListener('paste', onPaste);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('paste', onPaste); window.removeEventListener('keydown', onKey); };
  }, []);
  const g = gd.value!;
  const it = item.value!;
  const preview = hoverPreview.value;
  const titles: Record<string, string> = { paste: 'Paste an item', saves: 'Saved crafts', sim: 'Strategy simulator', help: 'How it works', plan: 'Craft planner — cheapest way to make this item' };
  return (
    <div class="app">
      <TopBar onPanel={setPanel} />
      <main>
        <section class="stage">
          <div class="stage-inner">
            <div class="item-wrap">
              {g.baseIcon(it.base) && <img class="item-art" src={g.baseIcon(it.base)} alt="" onError={(e) => ((e.target as HTMLImageElement).style.visibility = 'hidden')} />}
              {markMode.value && (
                <div class="mark-banner">
                  {eng.value!.byId.get(markMode.value)?.name}: click the modifier to mark · <button onClick={() => (markMode.value = null)}>Cancel</button>
                </div>
              )}
              <ItemTooltip gd={g} it={it} adv={showTiers.value || !!markMode.value}
                pickMod={markMode.value ? {
                  check: (i) => eng.value!.byId.get(markMode.value!)!.interactiveMod!(g, it, i),
                  onPick: (i) => { const c = markMode.value!; markMode.value = null; applyCurrency(c, { p: i }); },
                } : undefined} />
            </div>
            {preview && (
              <div class="item-wrap preview">
                <div class="preview-label">{it.foresee ? 'Foreseen result' : 'Preview'}</div>
                <ItemTooltip gd={g} it={preview} adv={showTiers.value} compare={it} />
              </div>
            )}
          </div>
          <div class="stage-hint muted small">
            {session.value!.steps.length === 0 ? <>Tip: press <kbd>Ctrl</kbd>+<kbd>V</kbd> with an item copied from the game to craft on it. Hold <kbd>Alt</kbd> to toggle tiers.</> :
              <>Step {session.value!.steps.length} · <kbd>Ctrl</kbd>+<kbd>Z</kbd> to go back</>}
          </div>
          <div class="lower">
            <div class="tabs">
              <button class={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')}>History &amp; cost</button>
              <button class={tab === 'pool' ? 'on' : ''} onClick={() => setTab('pool')}>Modifier pool</button>
            </div>
            {tab === 'history' ? (
              <div class="hist-cost">
                <History />
                <CostPanel />
              </div>
            ) : <ModPool />}
          </div>
        </section>
        <aside class="sidebar">
          <CurrencyPanel />
        </aside>
      </main>
      {panel && (
        <div class="modal-back" onClick={() => setPanel(null)}>
          <div class={'modal ' + panel} onClick={(e) => e.stopPropagation()}>
            <div class="modal-head"><h2>{titles[panel]}</h2><button onClick={() => setPanel(null)}>✕</button></div>
            {panel === 'paste' && <PastePanel close={() => setPanel(null)} />}
            {panel === 'saves' && <SavesPanel close={() => setPanel(null)} />}
            {panel === 'sim' && <SimPanel />}
            {panel === 'plan' && <PlannerPanel close={() => setPanel(null)} />}
            {panel === 'help' && <Help />}
          </div>
        </div>
      )}
      {revealOpen.value && <RevealModal />}
      {toast.value && <div class={'toast ' + toast.value.kind}>{toast.value.msg}</div>}
      <footer class="foot muted small">
        Game data {g.version} · built {g.raw.built} · <a href="https://github.com/XtremeBOSSNL/crafted-exile" target="_blank" rel="noopener">GitHub</a> · fan-made, not affiliated with Grinding Gear Games
      </footer>
    </div>
  );
}
