const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { buildExporter } = require('../tools/build-exporter.cjs');

const root = path.resolve(__dirname, '../../..');

test('构建产物内嵌核心代码和字体映射，不依赖运行时模块', () => {
  const result = buildExporter(root);
  const output = fs.readFileSync(result.outputPath, 'utf8');
  assert.equal(result.outputPath, path.join(root, 'dist', 'yuketang-question-exporter.user.js'));
  assert.equal(result.fontCount, 3);
  assert.ok(output.includes('exam_font_406141f644fa4418843e43aba5cc6ae5.ttf'));
  assert.ok(output.includes('exam_font_20022e72bd82453fbd2504d4202da2d8.ttf'));
  assert.ok(output.includes('exam_font_90fd3dccda9f4416b105ac4cde467cac.ttf'));
  assert.ok(output.includes('00d1420d0b7137137767b5b79690b10da158e18ddc75d24aa90244a70e191da7'));
  assert.ok(output.includes('"8282":"4e07"'));
  assert.ok(!output.includes('/*__EXPORTER_CORE__*/'));
  assert.ok(!output.includes('/*__SFNT_CODEC__*/'));
  assert.ok(!output.includes('/*__FONT_CONTEXT__*/'));
  assert.ok(output.includes('const FontContext ='));
  assert.ok(!output.includes('/*__FONT_MAPS__*/'));
  assert.ok(!output.includes('/*__FONT_PROFILE__*/'));
  assert.ok(!output.includes("require('opentype.js')"));
  assert.ok(output.includes('// @noframes'));
});
