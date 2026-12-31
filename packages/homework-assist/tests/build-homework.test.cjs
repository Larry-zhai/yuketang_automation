const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { buildHomeworkAssist } = require('../tools/build-homework.cjs');

test('习题助手构建合并多课程题库和共享字体运行时，产物可独立解析', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'homework-build-'));
  const result = buildHomeworkAssist(root);
  const output = fs.readFileSync(result.outputPath, 'utf8');
  assert.deepEqual(result.courseIds, ['33451874', '33556364']);
  assert.equal(result.fontCount, 3);
  for (const courseId of ['33311258', '33451874', '33556364']) assert.ok(output.includes(courseId));
  for (const marker of ['__COURSE_BANKS__', '__EXPORTER_CORE__', '__SFNT_CODEC__', '__FONT_CONTEXT__', '__RISK_CHALLENGE__', '__FONT_MAPS__', '__FONT_PROFILE__']) {
    assert.ok(!output.includes(marker), `产物仍含 ${marker}`);
  }
  assert.ok(output.includes('const RiskChallengeSolver ='));
  assert.ok(output.includes('const FontContext ='));
  assert.ok(output.includes('const ExporterCore ='));
  assert.ok(!output.includes('__yktHomeworkTest'));
  assert.doesNotThrow(() => new vm.Script(output));
});
