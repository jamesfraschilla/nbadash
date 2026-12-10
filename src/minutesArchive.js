// Completed-game snapshots are separate from editable rotation charts. IndexedDB
// avoids localStorage quota pressure and retains both teams in each game feed.
let database;
function openArchive() {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  database ||= new Promise((resolve) => {
    const request = indexedDB.open("nba-minutes-archive", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("games", { keyPath: "gameId" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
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
      tx.objectStore("games").put({ ...data, gameId: String(data.gameId) });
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
