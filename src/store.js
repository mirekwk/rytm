// Pamięć ustawień: uchwyty do folderu kursów i pliku bazy (IndexedDB) + drobne preferencje (localStorage).
const DB = 'rytm', ST = 'kv';
function idb() {
  return new Promise((ok, err) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(ST); r.onsuccess = () => ok(r.result); r.onerror = () => err(r.error); });
}
export async function kvGet(k) { try { const d = await idb(); return await new Promise(ok => { const r = d.transaction(ST).objectStore(ST).get(k); r.onsuccess = () => ok(r.result); r.onerror = () => ok(undefined); }); } catch { return undefined; } }
export async function kvSet(k, v) { try { const d = await idb(); await new Promise(ok => { const t = d.transaction(ST, 'readwrite'); t.objectStore(ST).put(v, k); t.oncomplete = ok; t.onerror = ok; }); } catch {} }
export async function kvDel(k) { try { const d = await idb(); await new Promise(ok => { const t = d.transaction(ST, 'readwrite'); t.objectStore(ST).delete(k); t.oncomplete = ok; t.onerror = ok; }); } catch {} }
export const pref = {
  get(k, d) { try { const v = localStorage.getItem('rytm.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('rytm.' + k, JSON.stringify(v)); } catch {} },
};
/** Sprawdza/prosi o dostęp do zapamiętanego uchwytu. ask=true tylko po kliknięciu użytkownika. */
export async function permitted(handle, ask, mode = 'read') {
  if (!handle?.queryPermission) return false;
  const o = { mode };
  if ((await handle.queryPermission(o)) === 'granted') return true;
  return ask ? (await handle.requestPermission(o)) === 'granted' : false;
}
