// FontFace.load() guarantees a valid font, not glyph coverage. The designated
// local Noto Sans SC variable TTF has an OpenType Unicode format-12 cmap.
// Reject unsupported faces and .notdef rather than letting Chromium substitute.
export function checkGlyphs(font, title) {
  if (font.readUInt32BE(0) !== 0x00010000) throw new Error('Expected a TrueType font');
  const tables = font.readUInt16BE(4);
  for (let i = 0; i < tables; i++) {
    const record = 12 + 16 * i;
    if (font.toString('ascii', record, record + 4) !== 'cmap') continue;
    const cmap = font.readUInt32BE(record + 8);
    const subtables = font.readUInt16BE(cmap + 2);
    for (let j = 0; j < subtables; j++) {
      const offset = cmap + 4 + j * 8;
      const platform = font.readUInt16BE(offset);
      const table = cmap + font.readUInt32BE(offset + 4);
      if ((platform !== 0 && platform !== 3) || font.readUInt16BE(table) !== 12) continue;
      const count = font.readUInt32BE(table + 12);
      const covered = (code) => {
        let low = 0;
        let high = count - 1;
        while (low <= high) {
          const mid = Math.floor((low + high) / 2);
          const group = table + 16 + mid * 12;
          const start = font.readUInt32BE(group);
          if (code < start) high = mid - 1;
          else if (code > font.readUInt32BE(group + 4)) low = mid + 1;
          else return font.readUInt32BE(group + 8) + code - start !== 0;
        }
        return false;
      };
      if (![...title].every((char) => covered(char.codePointAt(0)))) {
        throw new Error('Chapter font lacks required glyphs');
      }
      return;
    }
  }
  throw new Error('Missing Unicode font map');
}
