const SECTIONS = ["restrictions", "depth"];
export function createPreferenceSync({ userId, initial = {}, read, write, load, save, notify = () => {}, uuid = () => crypto.randomUUID() }) {
  let state;
  try { state = JSON.parse(read() || "null"); } catch { /* Ignore malformed local cache. */ }
  state = state?.version === 2 ? state : { version: 2, sections: Object.fromEntries(SECTIONS.map(section => [section, {
    collapsed: Boolean(initial[section]), revision: 0,
    ...(initial.updatedAt ? { pending: { collapsed: Boolean(initial[section]), baseRevision: 0, operationId: uuid() } } : {}),
  }])) };
  let running = null, generation = 0;
  let snapshot;
  const publish = (error = "") => {
    snapshot = { ...Object.fromEntries(SECTIONS.map(section => [section, Boolean(state.sections[section]?.collapsed)])), error };
    write(JSON.stringify(state));
    notify();
  };
  publish();
  const apply = (section, row) => {
    state.sections[section] = { collapsed: Boolean(row.collapsed), revision: Number(row.revision) };
  };
  const sync = () => {
    if (!userId) return Promise.resolve();
    if (running) return running;
    running = (async () => {
      try {
        // Read first, but never overwrite a pending local action during the read.
        const remote = await load(userId);
        for (const row of remote) {
          if (SECTIONS.includes(row.section) && !state.sections[row.section]?.pending) apply(row.section, row);
        }
        publish();
        let conflict = false;
        for (const section of SECTIONS) {
          while (state.sections[section]?.pending) {
            const action = state.sections[section].pending;
            const row = await save(userId, section, action);
            const current = state.sections[section];
            if (current.pending?.operationId === action.operationId) {
              apply(section, row);
              conflict ||= Boolean(row.conflict);
            } else {
              // A newer click was made while the previous request was in flight.
              // Rebase it on the response, then send it as a separate operation.
              current.revision = Number(row.revision);
              current.pending.baseRevision = Number(row.revision);
            }
            publish();
          }
        }
        if (conflict) publish("A table preference changed on another device. Its saved setting was kept; toggle again to change it.");
      } catch {
        publish("Table preferences are saved on this device. Account sync will retry automatically.");
      }
    })().finally(() => { running = null; });
    return running;
  };
  return {
    getSnapshot: () => snapshot,
    sync,
    toggle(section) {
      if (!SECTIONS.includes(section)) return;
      const current = state.sections[section] || { collapsed: false, revision: 0 };
      const collapsed = !current.collapsed;
      state.sections[section] = { ...current, collapsed,
        ...(userId ? { pending: { collapsed, baseRevision: current.revision, operationId: uuid() } } : {}) };
      generation++;
      publish();
      void sync();
    },
    reload() {
      // Other tabs share the durable cache. Do not replace a local in-flight edit.
      if (running || SECTIONS.some(section => state.sections[section]?.pending)) return;
      try {
        const incoming = JSON.parse(read() || "null");
        if (incoming?.version === 2) { state = incoming; publish(); }
      } catch { /* Keep the current snapshot. */ }
    },
    get generation() { return generation; },
  };
}
