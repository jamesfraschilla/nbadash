import styles from './Superman.module.css';
export function SupermanTagButton({ state, action, canEdit = true, onSaved }) {
  const p = state.forAction(action);
  if (!p) return null;
  return <div className={styles.tagAction}>
    <button type="button" disabled={!canEdit || !state.ready || state.busy} onClick={async () => { if (await state.toggle(action)) onSaved?.(); }} aria-pressed={state.tagged(action)}>
      {state.busy ? 'Saving…' : state.tagged(action) ? 'Remove Superman possession' : '“Superman” possession'}
    </button>
    {!canEdit && <span>Sign in to tag possessions.</span>}
    {state.error && <span role="alert">{state.error}</span>}
  </div>;
}
export default function Superman({ state }) {
  if (!state.team) return null;
  const s = state.stats;
  const rate = n => n == null ? '—' : `${n.toFixed(1)}%`;
  const cells = [s.possessions, s.ppp == null ? '—' : s.ppp.toFixed(2), `${s.threesMade}/${s.threesAttempted}`, rate(s.drebPercent), rate(s.tovPercent)];
  return <section className={styles.section} aria-label="Superman stats">
    <h3>Superman</h3>
    <table><thead><tr>{['Possessions', 'PPP', '3P', 'DREB%', 'TOV%'].map(t => <th key={t} scope="col">{t}</th>)}</tr></thead>
      <tbody><tr>{cells.map((v, i) => <td key={i}>{state.ready ? v : '—'}</td>)}</tr></tbody></table>
    {state.error && <p role="alert">{state.error}</p>}
  </section>;
}
