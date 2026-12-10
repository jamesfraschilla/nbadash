// Completed-game snapshots are separate from editable rotation charts. IndexedDB
// avoids localStorage quota pressure and retains both teams in each game feed.
let database;
function openArchive() {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  database ||= new Promise((resolve) => {
    const request = indexedDB.open("nba-minutes-archive", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("games", { keyPath: "gameId" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => resolve(null);
  });
  return database;
}
export async function archiveMinutes(data) {
  if (Number(data?.gameStatus) !== 3 || !data?.periods?.length) return;
  try {
    const db = await openArchive();
    if (!db) return;
    await new Promise(resolve => {
      const tx = db.transaction("games", "readwrite");
      tx.objectStore("games").put({ ...data, gameId: String(data.gameId), _browserArchiveSavedAt: Date.now() });
      tx.oncomplete = tx.onerror = tx.onabort = resolve;
    });
  } catch { /* Archiving must not interrupt the live Minutes view. */ }
}
export async function readArchivedMinutes(gameId) {
  try {
    const db = await openArchive();
    if (!db) return null;
    return await new Promise(resolve => {
      const request = db.transaction("games").objectStore("games").get(String(gameId));
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => resolve(null);
    });
  } catch { return null; }
}

export function createRequestLimiter(limit = 4) {
  let active = 0;
  const queue = [];
  const run = () => {
    while (active < limit && queue.length) {
      const { task, resolve, reject } = queue.shift();
      active++;
      Promise.resolve().then(task).then(resolve, reject).finally(() => { active--; run(); });
    }
  };
  return task => new Promise((resolve, reject) => { queue.push({ task, resolve, reject }); run(); });
}
const limitPatternRequest = createRequestLimiter(4);
export async function fetchPatternMinutes(gameId, fetcher) {
  const cached = await readArchivedMinutes(gameId);
  if (cached && !cached._archive?.stale && Date.now() - Number(cached._browserArchiveSavedAt || 0) < 5 * 60_000) return cached;
  return limitPatternRequest(async () => {
    try {
      const data = await fetcher(gameId);
      await archiveMinutes(data);
      return data;
    } catch (error) {
      if (cached) return { ...cached, _archive: { ...cached._archive, stale: true, checkedAt: cached._archive?.checkedAt || new Date(cached._browserArchiveSavedAt || 0).toISOString() } };
      throw error;
    }
  });
}
