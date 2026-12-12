// Czytnik archiwów SuperMemo UX (-SMArch-): course.smpak, course.smdif, smdif2, smdif3.
// Czyta tylko potrzebne fragmenty pliku (Blob.slice), więc nawet 1 GB otwiera się natychmiast.
const td = new TextDecoder();
const u32 = (b, o) => b[o] | (b[o+1] << 8) | (b[o+2] << 16) | (b[o+3] << 24) >>> 0;

async function bytes(blob, start, len) {
  return new Uint8Array(await blob.slice(start, start + len).arrayBuffer());
}

/** Otwiera archiwum i zwraca Map: nazwa pliku (małe litery) -> {blob, off, size, packed}. */
export async function openArchive(blob) {
  const h = await bytes(blob, 0, 0x30);
  if (td.decode(h.subarray(0, 8)) !== '-SMArch-') throw new Error('To nie jest archiwum SuperMemo');
  const v2 = h[9] === 2;
  const eo = u32(h, v2 ? 0x1a : 0x0c) >>> 0, no = u32(h, v2 ? 0x1e : 0x10) >>> 0;
  const n = u32(await bytes(blob, eo, 4), 0) >>> 0;
  const raw = await bytes(blob, eo + 4, 16 * n);
  // nazwy: uint32 liczba znaków + napis .NET (długość 7-bitowa) w UTF-8
  const nh = await bytes(blob, no, 4 + 5);
  let p = 4, len = 0, sh = 0, b;
  do { b = nh[p++]; len |= (b & 0x7f) << sh; sh += 7; } while (b & 0x80);
  const str = td.decode(await bytes(blob, no + p, len));
  const ents = [];
  for (let i = 0; i < n; i++) {
    const o = i * 16;
    ents.push({ nameoff: u32(raw, o) >>> 0, flags: u32(raw, o + 4) >>> 0, off: u32(raw, o + 8) >>> 0, size: u32(raw, o + 12) >>> 0 });
  }
  // nazwy: v2 rozdzielone '|', v1 sklejone -> granice wg kolejnych przesunięć
  const offs = [...new Set(ents.map(e => e.nameoff))].sort((a, c) => a - c);
  const next = new Map(offs.map((o, i) => [o, i + 1 < offs.length ? offs[i + 1] : str.length]));
  const map = new Map();
  for (const e of ents) {
    let name = str.slice(e.nameoff, next.get(e.nameoff));
    if (name.endsWith('|')) name = name.slice(0, -1);
    name = name.replace(/\\/g, '/').toLowerCase();
    map.set(name, { blob, off: e.off, size: e.size, packed: (e.flags & 0x10000) !== 0, flags: e.flags });
  }
  return map;
}
