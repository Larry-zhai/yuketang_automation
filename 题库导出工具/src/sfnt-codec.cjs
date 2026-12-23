const ExporterFont = (() => {
  'use strict';

  const MAX_CODEPOINTS = 200000;

  function bytesOf(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    throw new TypeError('字体数据必须是 ArrayBuffer 或 Uint8Array。');
  }

  function sfnt(input) {
    const data = bytesOf(input);
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (data.length < 12) throw new Error('字体文件过短。');
    const version = view.getUint32(0);
    if (version !== 0x00010000 && version !== 0x74727565) throw new Error('目前只支持 TrueType SFNT 字体。');
    const count = view.getUint16(4);
    if (12 + count * 16 > data.length) throw new Error('字体表目录不完整。');
    const tables = [];
    for (let i = 0; i < count; i++) {
      const record = 12 + i * 16;
      const tag = String.fromCharCode(...data.subarray(record, record + 4));
      const offset = view.getUint32(record + 8);
      const length = view.getUint32(record + 12);
      if (offset > data.length || length > data.length - offset) throw new Error(`字体表 ${tag} 越界。`);
      tables.push({ tag, offset, length });
    }
    return { data, view, tables };
  }

  async function fingerprint(input, subtle = globalThis.crypto?.subtle) {
    if (!subtle) throw new Error('当前环境不支持 SHA-256。');
    const { data, tables } = sfnt(input);
    const included = tables.filter(table => table.tag !== 'cmap' && table.tag !== 'head')
      .sort((left, right) => left.tag.localeCompare(right.tag));
    const length = included.reduce((total, table) => total + 8 + table.length, 0);
    const payload = new Uint8Array(length);
    const view = new DataView(payload.buffer);
    let cursor = 0;
    for (const table of included) {
      for (let i = 0; i < 4; i++) payload[cursor + i] = table.tag.charCodeAt(i);
      view.setUint32(cursor + 4, table.length);
      cursor += 8;
      payload.set(data.subarray(table.offset, table.offset + table.length), cursor);
      cursor += table.length;
    }
    const digest = await subtle.digest('SHA-256', payload);
    return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
  }

  function parseFormat4(data, start, length, output) {
    if (length < 16 || start + length > data.length) throw new Error('cmap format 4 长度无效。');
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const segmentCount = view.getUint16(start + 6) / 2;
    if (!Number.isInteger(segmentCount) || !segmentCount || 16 + segmentCount * 8 > length) {
      throw new Error('cmap format 4 段表不完整。');
    }
    const endCodes = start + 14;
    const startCodes = endCodes + segmentCount * 2 + 2;
    const deltas = startCodes + segmentCount * 2;
    const rangeOffsets = deltas + segmentCount * 2;
    for (let segment = 0; segment < segmentCount; segment++) {
      const end = view.getUint16(endCodes + segment * 2);
      const first = view.getUint16(startCodes + segment * 2);
      const delta = view.getUint16(deltas + segment * 2);
      const rangeOffsetPosition = rangeOffsets + segment * 2;
      const rangeOffset = view.getUint16(rangeOffsetPosition);
      if (end < first) throw new Error('cmap format 4 的字符段顺序无效。');
      for (let code = first; code <= end; code++) {
        if (code === 0xffff) continue;
        let glyph = 0;
        if (rangeOffset === 0) {
          glyph = (code + delta) & 0xffff;
        } else {
          const position = rangeOffsetPosition + rangeOffset + (code - first) * 2;
          if (position + 2 > start + length) throw new Error('cmap format 4 的字形索引越界。');
          glyph = view.getUint16(position);
          if (glyph) glyph = (glyph + delta) & 0xffff;
        }
        if (glyph) output.set(code, glyph);
      }
    }
  }

  function parseFormat12(data, start, length, output) {
    if (length < 16 || start + length > data.length) throw new Error('cmap format 12 长度无效。');
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const groupCount = view.getUint32(start + 12);
    if (16 + groupCount * 12 > length) throw new Error('cmap format 12 分组不完整。');
    let additions = 0;
    for (let group = 0; group < groupCount; group++) {
      const position = start + 16 + group * 12;
      const first = view.getUint32(position);
      const end = view.getUint32(position + 4);
      const firstGlyph = view.getUint32(position + 8);
      if (end < first || end > 0x10ffff) throw new Error('cmap format 12 的字符分组无效。');
      additions += end - first + 1;
      if (additions > MAX_CODEPOINTS) throw new Error('字体字符数量异常，已停止解析。');
      for (let code = first; code <= end; code++) {
        const glyph = firstGlyph + code - first;
        if (glyph) output.set(code, glyph);
      }
    }
  }

  function cmap(input) {
    const { data, view, tables } = sfnt(input);
    const table = tables.find(item => item.tag === 'cmap');
    if (!table || table.length < 4) throw new Error('字体缺少 cmap 表。');
    const start = table.offset;
    const count = view.getUint16(start + 2);
    if (4 + count * 8 > table.length) throw new Error('cmap 编码记录不完整。');
    const candidates = [];
    for (let i = 0; i < count; i++) {
      const position = start + 4 + i * 8;
      const platform = view.getUint16(position);
      const encoding = view.getUint16(position + 2);
      const offset = view.getUint32(position + 4);
      const subtable = start + offset;
      if (offset + 2 > table.length) continue;
      const format = view.getUint16(subtable);
      if (format !== 4 && format !== 12) continue;
      let priority = format === 12 ? 100 : 50;
      if (platform === 3 && encoding === 10) priority += 20;
      else if (platform === 0) priority += 10;
      else if (platform === 3 && encoding === 1) priority += 5;
      candidates.push({ format, subtable, priority });
    }
    candidates.sort((left, right) => right.priority - left.priority);
    let lastError = null;
    for (const candidate of candidates) {
      try {
        const output = new Map();
        if (candidate.format === 4) {
          const length = view.getUint16(candidate.subtable + 2);
          parseFormat4(data, candidate.subtable, length, output);
        } else {
          if (candidate.subtable + 16 > data.length) continue;
          const length = view.getUint32(candidate.subtable + 4);
          parseFormat12(data, candidate.subtable, length, output);
        }
        if (output.size) return output;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error('字体没有支持的 Unicode cmap format 4/12。');
  }

  function mappingFromFont(input, glyphs) {
    const mapping = {};
    for (const [codepoint, glyph] of cmap(input)) {
      const plain = glyphs[glyph];
      if (!plain) throw new Error(`字符 U+${codepoint.toString(16).toUpperCase()} 指向未知字形 ${glyph}。`);
      mapping[codepoint.toString(16)] = plain;
    }
    return mapping;
  }

  return { cmap, fingerprint, mappingFromFont, sfnt };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = ExporterFont;
