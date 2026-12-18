import { useState } from 'preact/hooks';
import type { ModRoll, Step } from '../../engine';
import { modLines, OMEN_BY_ID } from '../../engine';
import { eng, gd, jumpTo, redo, session, tick, undo } from '../state';

function short(r: ModRoll) {
  const l = modLines(gd.value!, r)[0] ?? '';
  return l.length > 46 ? l.slice(0, 44) + '…' : l;
}

function StepLine({ s, i, current }: { s: Step; i: number; current: boolean }) {
  return (
    <div class={'hstep' + (current ? ' current' : '')} onClick={() => jumpTo(i)} title="Go back to this point">
      <span class="hnum">{i + 1}</span>
      <div class="hbody">
        {s.removed.map((r, k) => <div class="hrem" key={'r' + k}>− {short(r)}</div>)}
        {s.added.map((r, k) => <div class="hadd" key={'a' + k}>+ {short(r)}</div>)}
        {!s.added.length && !s.removed.length && <div class="hnone">{s.log.join(' · ') || (s.a.c === 'divine' ? 'values rerolled' : 'no modifier change')}</div>}
      </div>
    </div>
  );
}

interface Group { key: string; label: string; from: number; to: number; omens: string[] }

function groupSteps(steps: Step[]): Group[] {
  const out: Group[] = [];
  const e = eng.value!;
  steps.forEach((s, i) => {
    const key = s.a.c + '|' + (s.a.o ?? []).join(',');
    const last = out[out.length - 1];
    if (last && last.key === key && s.a.c !== 'reveal') last.to = i;
    else out.push({ key, label: e.byId.get(s.a.c)?.name ?? s.a.c, from: i, to: i, omens: s.a.o ?? [] });
  });
  return out;
}

export function History() {
  tick.value;
  const s = session.value!;
  const groups = groupSteps(s.steps);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const cur = s.steps.length - 1;
  const g = gd.value!;
  return (
    <div class="history">
      <div class="hist-head">
        <h3>History <span class="sub">{s.steps.length} steps</span></h3>
        <div class="hist-btns">
          <button onClick={undo} disabled={!s.steps.length} title="Undo (Ctrl+Z)">⟲ Back</button>
          <button onClick={redo} disabled={!s.redoStack.length} title="Redo (Ctrl+Y)">Forward ⟳</button>
        </div>
      </div>
      <div class={'hstep start' + (cur === -1 ? ' current' : '')} onClick={() => jumpTo(-1)}>
        <span class="hnum">0</span><div class="hbody">Start — {g.bases[s.start.base].n} (ilvl {s.start.ilvl}, {s.start.rarity})</div>
      </div>
      {groups.map((gr) => {
        const n = gr.to - gr.from + 1;
        const id = gr.from + ':' + gr.key;
        const isOpen = open[id] ?? n === 1;
        const icon = g.icon(gr.label);
        return (
          <div class="hgroup" key={id}>
            <div class={'hghead' + (cur >= gr.from && cur <= gr.to && !isOpen ? ' current' : '')}
              onClick={() => (n > 1 ? setOpen({ ...open, [id]: !isOpen }) : jumpTo(gr.from))}>
              {n > 1 && <span class="caret">{isOpen ? '▾' : '▸'}</span>}
              {icon && <img src={icon} width={20} height={20} alt="" />}
              <span class="hglabel">{gr.label}{n > 1 && <b> ×{n}</b>}</span>
              {gr.omens.length > 0 && <span class="homens">+ {gr.omens.map((o) => OMEN_BY_ID.get(o)?.name.replace('Omen of ', '')).join(', ')}</span>}
              <span class="hrange">{n > 1 ? `${gr.from + 1}–${gr.to + 1}` : ''}</span>
            </div>
            {isOpen && (n > 1 ? (
              <div class="hlist">
                {s.steps.slice(gr.from, gr.to + 1).slice(0, 500).map((st, k) => (
                  <StepLine key={k} s={st} i={gr.from + k} current={gr.from + k === cur} />
                ))}
                {n > 500 && <div class="muted small">…{n - 500} more</div>}
              </div>
            ) : <StepLine s={s.steps[gr.from]} i={gr.from} current={gr.from === cur} />)}
          </div>
        );
      })}
      {s.redoStack.length > 0 && <div class="muted small redo-note">{s.redoStack.length} undone step(s) — Forward to restore, or craft on to branch off.</div>}
    </div>
  );
}
