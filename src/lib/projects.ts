import type { SimState } from '../state/store';

export interface SavedProject {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  thumbnail: string;
  state: Partial<SimState>;
  synced?: boolean;
}

const DB = 'aiec-motion';
const STORE = 'projects';

function openDB(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

const LS_KEY = 'aiec-projects-fallback';
function lsAll(): SavedProject[] {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) ?? '[]');
  } catch {
    return [];
  }
}
function lsWrite(list: SavedProject[]) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(list));
  } catch {
    /* quota */
  }
}

export async function listProjects(): Promise<SavedProject[]> {
  const db = await openDB();
  if (!db) return lsAll().sort((a, b) => b.updatedAt - a.updatedAt);
  return new Promise((resolve) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).getAll();
    req.onsuccess = () => resolve((req.result as SavedProject[]).sort((a, b) => b.updatedAt - a.updatedAt));
    req.onerror = () => resolve([]);
  });
}

export async function saveProject(p: SavedProject): Promise<void> {
  const db = await openDB();
  if (!db) {
    const list = lsAll().filter((x) => x.id !== p.id);
    list.push(p);
    lsWrite(list);
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(p);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteProject(id: string): Promise<void> {
  const db = await openDB();
  if (!db) {
    lsWrite(lsAll().filter((x) => x.id !== id));
    return;
  }
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

/** Strip transient/user-pref fields before saving a project snapshot. */
export function snapshotState(s: SimState): Partial<SimState> {
  const { prefs: _p, selectedKey: _k, ...rest } = s;
  void _p;
  void _k;
  const clean = Object.fromEntries(Object.entries(rest).filter(([, v]) => typeof v !== 'function'));
  return JSON.parse(JSON.stringify(clean));
}

export function newId() {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
