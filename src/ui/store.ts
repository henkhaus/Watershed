import type { Save } from '../worker/protocol';

/** One history of a world. Rewinding starts a new one and keeps the old. */
export interface Timeline {
  id: number;
  name: string;
  save: Save;
}

/** Everything the browser keeps between visits. */
export interface Stored {
  v: 1;
  current: number;
  timelines: Timeline[];
}

const DB = 'watershed',
  STORE = 'worlds',
  KEY = 'current';

function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

/** The saved world, or null when there is none or the browser keeps no storage. */
export async function loadStored(): Promise<Stored | null> {
  try {
    const db = await open();
    const got = await new Promise<unknown>((res, rej) => {
      const r = db.transaction(STORE).objectStore(STORE).get(KEY);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    db.close();
    const s = got as Stored | undefined;
    return s && s.v === 1 && s.timelines?.some((t) => t.id === s.current) ? s : null;
  } catch {
    return null;
  }
}

/** Keep the world for the next visit. Failing to save is never an error for the player. */
export async function saveStored(s: Stored): Promise<void> {
  try {
    const db = await open();
    await new Promise<void>((res, rej) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(s, KEY);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
    db.close();
  } catch {
    // Private windows and full disks land here. The world still runs.
  }
}
