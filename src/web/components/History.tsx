import { useState } from 'preact/hooks';
import type { Item, ModRoll, Step } from '../../engine';
import { modLines, OMEN_BY_ID, QTYPE_LABEL } from '../../engine';
import { eng, gd, jumpTo, redo, session, tick, undo } from '../state';

function short(r: ModRoll) {
  const l = modLines(gd.value!, r)[0] ?? '';
  return l.length > 46 ? l.slice(0, 44) + '…' : l;
}

function otherChanges(prev: Item | undefined, cur: Item): string[] {
  if (!prev) return [];
  const out: string[] = [];
  if (prev.quality !== cur.quality || prev.qtype !== cur.qtype) out.push(`quality ${prev.quality}% → ${cur.quality}%${cur.qtype ? ` (${QTYPE_LABEL.get(cur.qtype)})` : ''}`);
  if ((prev.sockets ?? 0) !== (cur.sockets ?? 0)) out.push(`sockets ${prev.sockets ?? 0} → ${cur.sockets ?? 0}`);
  const pr = prev.runes?.length ?? 0;
  if ((cur.runes?.length ?? 0) > pr) out.push(`socketed ${cur.runes!.slice(pr).join(', ')}`);
  if (!prev.corrupted && cur.corrupted) out.push('corrupted');
  if (prev.rarity !== cur.rarity) out.push(`${prev.rarity} → ${cur.rarity}`);
  if (!prev.foresee && cur.foresee) out.push('foreseeing next currency');
  if (!prev.mods.some((r) => r.fr) && cur.mods.some((r) => r.fr)) out.push('fractured a modifier');
  return out;
}

function StepLine({ s, i, current }: { s: Step; i: number; current: boolean }) {
  const ses = session.value!;
  const prev = i === 0 ? ses.start : ses.steps[i - 1]?.item;
  const other = otherChanges(prev, s.item);
  return (
    <div class={'hstep' + (current ? ' current' : '')} onClick={() => jumpTo(i)} title="Go back to this point">
      <span class="hnum">{i + 1}</span>
      <div class="hbody">
        {s.removed.map((r, k) => <div class="hrem" key={'r' + k}>− {short(r)}</div>)}
        {s.added.map((r, k) => <div class="hadd" key={'a' + k}>+ {short(r)}</div>)}
        {other.length > 0 && <div class="hother">{other.join(' · ')}</div>}
        {!s.added.length && !s.removed.length && !other.length && <div class="hnone">{s.log.join(' · ') || (s.a.c === 'divine' ? 'values rerolled' : 'no modifier change')}</div>}
      </div>
    </div>
  );
}

interface Group { key: string; label: string; from: number; to: number; omens: string[]; cycle: number }

function groupSteps(steps: Step[]): Group[] {
  // collapse runs of the same action, and repeating cycles (e.g. Transmute → Fresh base → Transmute → …)
  const out: Group[] = [];
  const e = eng.value!;
  const key = (s: Step) => s.a.c + '|' + (s.a.o ?? []).join(',');
  let i = 0;
  while (i < steps.length) {
    let bestK = 1, bestReps = 1;
    for (const k of [1, 2, 3]) {
      if (steps[i].a.c === 'reveal' || i + k > steps.length) continue;
      let reps = 1;
      while (i + (reps + 1) * k <= steps.length) {
        let same = true;
        for (let j = 0; j < k; j++) if (key(steps[i + reps * k + j]) !== key(steps[i + j])) { same = false; break; }
        if (!same) break;
        reps++;
      }
      if (reps >= 2 && reps * k > bestReps * bestK) { bestK = k; bestReps = reps; }
    }
    const len = bestK * bestReps;
    const names = steps.slice(i, i + bestK).map((s) => e.byId.get(s.a.c)?.name ?? s.a.c);
    out.push({ key: steps.slice(i, i + bestK).map(key).join('>'), label: names.join(' → '), from: i, to: i + len - 1, omens: steps[i].a.o ?? [], cycle: bestK > 1 ? bestReps : 0 });
    i += len;
  }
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
        const icon = g.icon(gr.label.split(' → ')[0]);
        return (
          <div class="hgroup" key={id}>
            <div class={'hghead' + (cur >= gr.from && cur <= gr.to && !isOpen ? ' current' : '')}
              onClick={() => (n > 1 ? setOpen({ ...open, [id]: !isOpen }) : jumpTo(gr.from))}>
              {n > 1 && <span class="caret">{isOpen ? '▾' : '▸'}</span>}
              {icon && <img src={icon} width={20} height={20} alt="" />}
              <span class="hglabel">{gr.label}{gr.cycle ? <b> ×{gr.cycle}</b> : n > 1 && <b> ×{n}</b>}</span>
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
