// MindWeave IndexedDB storage layer. Zero dependencies. Local-only; nothing leaves the browser except the user's own LLM endpoint at runtime.
const DB_NAME = 'mindweave';
const DB_VERSION = 1;
const STORE = 'notes';

let _db = null;

function open() {
  if (_db) return Promise.resolve(_db);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
        store.createIndex('createdAt', 'createdAt');
        store.createIndex('category', 'category');
      }
    };
    req.onsuccess = () => { _db = req.result; resolve(_db); };
    req.onerror = () => reject(req.error);
  });
}

function tx(mode) {
  return open().then((db) => db.transaction(STORE, mode).objectStore(STORE));
}

export async function addNote(note) {
  const store = await tx('readwrite');
  return new Promise((resolve, reject) => {
    const now = Date.now();
    const rec = Object.assign({ createdAt: now, updatedAt: now, tags: [], category: '', summary: '', source: '', date: '', embedding: null }, note);
    const req = store.add(rec);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function putNote(note) {
  const store = await tx('readwrite');
  return new Promise((resolve, reject) => {
    note.updatedAt = Date.now();
    const req = store.put(note);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getNote(id) {
  const store = await tx('readonly');
  return new Promise((resolve, reject) => {
    const req = store.get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export async function getAllNotes() {
  const store = await tx('readonly');
  return new Promise((resolve, reject) => {
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteNote(id) {
  const store = await tx('readwrite');
  return new Promise((resolve, reject) => {
    const req = store.delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function bulkAdd(notes) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, 'readwrite');
    const store = t.objectStore(STORE);
    let ok = 0;
    notes.forEach((n) => {
      const now = Date.now();
      const rec = Object.assign({ createdAt: now, updatedAt: now, tags: [], category: '', summary: '', source: '', date: '', embedding: null }, n);
      store.add(rec);
      ok++;
    });
    t.oncomplete = () => resolve(ok);
    t.onerror = () => reject(t.error);
  });
}

export async function countNotes() {
  const store = await tx('readonly');
  return new Promise((resolve, reject) => {
    const req = store.count();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
