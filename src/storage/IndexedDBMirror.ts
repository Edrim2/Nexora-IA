// Espelho durável em IndexedDB (web, Electron e WebView do Android).
//
// O localStorage continua sendo o cache síncrono de abertura (o app abre
// na hora, mesmo offline/sem IDB); o IndexedDB é a segunda camada, gravada
// a cada mudança. Tudo defensivo: sem IndexedDB ou com qualquer erro,
// as funções retornam false/null e o app segue só com o cache.

import type { MemoryState } from "./StorageService";

const DB_NAME = "nexora-memory";
const DB_VERSION = 1;
const STORE_NAME = "memory";
const STATE_KEY = "state";

function openDb(): Promise<IDBDatabase | null> {
  return new Promise(resolve => {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(STORE_NAME);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveMemoryToIndexedDB(state: MemoryState): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(state, STATE_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      try { db.close(); } catch { /* já fechado */ }
      resolve(false);
    }
  });
}

export async function loadMemoryFromIndexedDB(): Promise<MemoryState | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise(resolve => {
    try {
      const request = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get(STATE_KEY);
      request.onsuccess = () => {
        db.close();
        const value = request.result as MemoryState | undefined;
        resolve(value && typeof value === "object" ? value : null);
      };
      request.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      try { db.close(); } catch { /* já fechado */ }
      resolve(null);
    }
  });
}
