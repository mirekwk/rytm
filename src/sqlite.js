// Minimalny czytnik plików SQLite (tylko odczyt tabel), bez bibliotek.
// Wystarcza do wczytania bazy SuperMemo UX (Repetitions.dat).
export function openSqlite(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(buf);
  if (new TextDecoder().decode(u8.subarray(0, 15)) !== 'SQLite format 3') throw new Error('To nie jest baza SQLite');
  let ps = dv.getUint16(16); if (ps === 1) ps = 65536;
  const usable = ps - u8[20];
  const enc = dv.getUint32(56);
  const tdec = new TextDecoder(enc === 2 ? 'utf-16le' : enc === 3 ? 'utf-16be' : 'utf-8');

  function varint(p) {
    let v = 0;
    for (let i = 0; i < 8; i++) { const b = u8[p + i]; v = v * 128 + (b & 0x7f); if (!(b & 0x80)) return [v, p + i + 1]; }
    return [v * 256 + u8[p + 8], p + 9];
  }
  // zawartość komórki (z obsługą stron przepełnienia)
  function payload(p, size) {
    const X = usable - 35;
    if (size <= X) return u8.subarray(p, p + size);
    const M = Math.floor((usable - 12) * 32 / 255) - 23;
    const K = M + (size - M) % (usable - 4);
    const local = K <= X ? K : M;
    const out = new Uint8Array(size); out.set(u8.subarray(p, p + local));
    let got = local, ov = dv.getUint32(p + local);
    while (got < size && ov) {
      const o = (ov - 1) * ps, n = Math.min(size - got, usable - 4);
      out.set(u8.subarray(o + 4, o + 4 + n), got); got += n; ov = dv.getUint32(o);
    }
    return out;
  }
  function record(b) {
    const rdv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let [hl, p] = (() => { let v = 0, i = 0; for (; i < 9; i++) { const x = b[i]; v = v * 128 + (x & 0x7f); if (!(x & 0x80)) break; } return [v, i + 1]; })();
    const types = [];
    while (p < hl) { let v = 0; for (;;) { const x = b[p++]; v = v * 128 + (x & 0x7f); if (!(x & 0x80)) break; } types.push(v); }
    let q = hl; const vals = [];
    for (const t of types) {
      let v = null;
      switch (t) {
        case 0: break;
        case 1: v = rdv.getInt8(q); q += 1; break;
        case 2: v = rdv.getInt16(q); q += 2; break;
        case 3: v = (rdv.getInt8(q) << 16) | rdv.getUint16(q + 1); q += 3; break;
        case 4: v = rdv.getInt32(q); q += 4; break;
        case 5: v = rdv.getInt16(q) * 4294967296 + rdv.getUint32(q + 2); q += 6; break;
        case 6: v = Number(rdv.getBigInt64(q)); q += 8; break;
        case 7: v = rdv.getFloat64(q); q += 8; break;
        case 8: v = 0; break;
        case 9: v = 1; break;
        default:
          if (t >= 12) { const n = (t - (t & 1 ? 13 : 12)) / 2; const s = b.subarray(q, q + n); v = t & 1 ? tdec.decode(s) : s.slice(); q += n; }
      }
      vals.push(v);
    }
    return vals;
  }
  // przejście drzewa B tabeli: wywołuje fn(rowid, wartości) dla każdego wiersza
  function walk(page, fn) {
    const base = (page - 1) * ps, h = page === 1 ? base + 100 : base;
    const type = u8[h], n = dv.getUint16(h + 3);
    const cells = h + (type === 5 || type === 2 ? 12 : 8);
    for (let i = 0; i < n; i++) {
      let p = base + dv.getUint16(cells + 2 * i);
      if (type === 13) {
        let size, rowid; [size, p] = varint(p); [rowid, p] = varint(p);
        fn(rowid, record(payload(p, size)));
      } else if (type === 5) walk(dv.getUint32(p), fn);
    }
    if (type === 5) walk(dv.getUint32(h + 8), fn);
  }
  const schema = [];
  walk(1, (id, v) => schema.push({ type: v[0], name: v[1], root: v[3], sql: v[4] }));

  function columns(sql) {
    const body = sql.slice(sql.indexOf('(') + 1, sql.lastIndexOf(')'));
    const parts = []; let d = 0, cur = '';
    for (const ch of body) { if (ch === '(') d++; if (ch === ')') d--; if (ch === ',' && !d) { parts.push(cur); cur = ''; } else cur += ch; }
    parts.push(cur);
    return parts.map(s => s.trim()).filter(s => !/^(PRIMARY|UNIQUE|CHECK|FOREIGN|CONSTRAINT)\b/i.test(s))
      .map(s => ({ name: s.split(/\s+/)[0].replace(/["`\[\]]/g, ''), alias: /^\S+\s+integer\s+PRIMARY\s+KEY/i.test(s) }));
  }
  return {
    tables: schema.filter(s => s.type === 'table').map(s => s.name),
    /** Definicja tabeli (CREATE TABLE …) albo null. */
    sql(name) { return schema.find(s => s.type === 'table' && s.name === name)?.sql || null; },
    /** Surowe wiersze: {cols, rows: [[rowid, ...wartości]]} (do porównywania baz). */
    raw(name) {
      const t = schema.find(s => s.type === 'table' && s.name === name);
      if (!t) return { cols: [], rows: [] };
      const cols = columns(t.sql), rows = [];
      walk(t.root, (rowid, v) => rows.push([rowid, ...cols.map((c, i) => c.alias ? rowid : (i < v.length ? v[i] : null))]));
      return { cols: cols.map(c => c.name), rows };
    },
    /** Zwraca wszystkie wiersze tabeli jako obiekty {kolumna: wartość}. */
    rows(name) {
      const t = schema.find(s => s.type === 'table' && s.name === name);
      if (!t) return [];
      const cols = columns(t.sql), out = [];
      walk(t.root, (rowid, v) => {
        const o = {};
        cols.forEach((c, i) => { o[c.name] = c.alias ? rowid : (i < v.length ? v[i] : null); });
        out.push(o);
      });
      return out;
    }
  };
}
