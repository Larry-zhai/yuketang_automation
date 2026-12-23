const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const { decodeFont, decodeMappedText, plainPreference } = require('../tools/decode-font.cjs');

const sampleMap = {
  '8282': '4e07',
  '4ee4': '4e09',
  '897f': '4e0a',
  '7c7b': '4e0b',
  '6620': '4e0d',
};

test('decodeMappedText 还原加密文字并保留空白', () => {
  assert.equal(decodeMappedText('节令 西类\n映', sampleMap), '万三 上下\n不');
});

test('decodeMappedText 遇到缺失映射时停止', () => {
  assert.throws(() => decodeMappedText('未映射', sampleMap), /字体映射缺少字符/);
});

test('普通汉字优先于同形的部首或兼容字符', () => {
  assert.ok(plainPreference(0x4e00) < plainPreference(0x2f00));
  assert.ok(plainPreference(0x4e0d) < plainPreference(0xf967));
});

test('真实字体集成测试', {
  skip: !(process.env.YKT_ENCRYPTED_FONT && process.env.YKT_REFERENCE_FONT),
  timeout: 120000,
}, () => {
  const result = decodeFont(
    fs.readFileSync(process.env.YKT_ENCRYPTED_FONT),
    fs.readFileSync(process.env.YKT_REFERENCE_FONT),
  );
  for (const [cipher, plain] of Object.entries(sampleMap)) {
    assert.equal(result.mapping[cipher], plain);
  }
  assert.equal(result.report.mappedCodePoints, 882);
  assert.ok(result.report.maxShapeDistance <= 24);
});
