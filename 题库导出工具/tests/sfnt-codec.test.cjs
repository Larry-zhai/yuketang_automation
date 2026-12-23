const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { webcrypto } = require('node:crypto');
const codec = require('../src/sfnt-codec.cjs');

function fontWithCmap(subtable, platform = 3, encoding = 1) {
  const cmapLength = 12 + subtable.length;
  const font = new Uint8Array(28 + cmapLength);
  const view = new DataView(font.buffer);
  view.setUint32(0, 0x00010000);
  view.setUint16(4, 1);
  font.set([0x63, 0x6d, 0x61, 0x70], 12);
  view.setUint32(20, 28);
  view.setUint32(24, cmapLength);
  view.setUint16(30, 1);
  view.setUint16(32, platform);
  view.setUint16(34, encoding);
  view.setUint32(36, 12);
  font.set(subtable, 40);
  return font;
}

function format4() {
  const table = new Uint8Array(32);
  const view = new DataView(table.buffer);
  table.set([0, 4, 0, 32], 0);
  view.setUint16(6, 4);
  view.setUint16(14, 0x42);
  view.setUint16(16, 0xffff);
  view.setUint16(20, 0x41);
  view.setUint16(22, 0xffff);
  view.setUint16(24, 2 - 0x41);
  view.setUint16(26, 1);
  return table;
}

function format12() {
  const table = new Uint8Array(28);
  const view = new DataView(table.buffer);
  view.setUint16(0, 12);
  view.setUint32(4, 28);
  view.setUint32(12, 1);
  view.setUint32(16, 0x1f600);
  view.setUint32(20, 0x1f601);
  view.setUint32(24, 2);
  return table;
}

test('解析 TrueType cmap format 4 并按字形索引还原字符', async () => {
  const font = fontWithCmap(format4());
  const cmap = codec.cmap(font);
  assert.equal(cmap.get(0x41), 2);
  assert.equal(cmap.get(0x42), 3);
  assert.deepEqual(codec.mappingFromFont(font, { 2: '4e00', 3: '4e09' }), { '41': '4e00', '42': '4e09' });
  const signature = await codec.fingerprint(font, webcrypto.subtle);
  assert.match(signature, /^[a-f0-9]{64}$/);
});

test('解析 cmap format 12 的补充平面字符', () => {
  const font = fontWithCmap(format12(), 3, 10);
  assert.deepEqual(codec.mappingFromFont(font, { 2: '1f600', 3: '1f601' }), { '1f600': '1f600', '1f601': '1f601' });
});

test('三份真实字体的自动映射与轮廓验证结果逐项一致', {
  skip: !process.env.YKT_FONT_VARIANTS,
  timeout: 120000,
}, async () => {
  const root = path.resolve(__dirname, '..');
  const profile = JSON.parse(fs.readFileSync(path.join(root, 'font-maps', 'glyph-profile-source-han-2.004.json'), 'utf8'));
  for (const variant of process.env.YKT_FONT_VARIANTS.split(';')) {
    const [fontPath, mapPath] = variant.split('|');
    const data = fs.readFileSync(fontPath);
    assert.equal(await codec.fingerprint(data, webcrypto.subtle), profile.fingerprint);
    assert.deepEqual(codec.mappingFromFont(data, profile.glyphs), JSON.parse(fs.readFileSync(mapPath, 'utf8')).mapping);
  }
});
