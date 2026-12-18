import { useState } from 'preact/hooks';
import { rangeText } from '../../engine';
import { applyCurrency, gd, omens, revealOpen, session } from '../state';

export function RevealModal() {
  const s = session.value!;
  const g = gd.value!;
  const [rerolled, setRerolled] = useState(false);
  const opts = s.revealChoices(rerolled);
  const echoes = omens.value.has('abyssal_echoes');
  const close = () => { revealOpen.value = false; setRerolled(false); };
  return (
    <div class="modal-back" onClick={close}>
      <div class="modal reveal" onClick={(e) => e.stopPropagation()}>
        <h2>Well of Souls</h2>
        <p class="muted">Choose the modifier to reveal.</p>
        <div class="reveal-opts">
          {opts.map((mi, i) => {
            const m = g.mods[mi];
            const t = g.tier(g.bases[s.item.base].p, mi);
            return (
              <button class={'reveal-opt' + (g.raw.pages[g.bases[s.item.base].p].des.some(([d]) => d === mi) ? ' lord' : '')} key={mi}
                onClick={() => { applyCurrency('reveal', { p: i, ...(rerolled ? { rr: 1 as const } : {}) }); close(); }}>
                <div class="ro-head">{m.g === 'prefix' ? 'Prefix' : 'Suffix'} "{m.n}" {t && <span class={'tier t' + Math.min(t.tier, 5)}>T{t.tier}</span>}</div>
                {rangeText(m).split('\n').map((l, k) => <div class="ro-line" key={k}>{l}</div>)}
              </button>
            );
          })}
          {!opts.length && <div class="muted">No eligible modifiers — revealing will remove the placeholder.</div>}
        </div>
        <div class="row-end">
          {echoes && !rerolled && <button onClick={() => setRerolled(true)}>Reroll options (Omen of Abyssal Echoes)</button>}
          <button onClick={close}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
