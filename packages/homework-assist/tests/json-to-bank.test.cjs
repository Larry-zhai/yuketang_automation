const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const { buildBank, serializeBank } = require('../tools/json-to-bank.cjs');

function choice(type, order, correctAnswer, answerSource, stem = `题干 ${order}`) {
  const judge = type === 'judge';
  return {
    order,
    type,
    stem,
    options: judge ? [
      { letter: 'A', text: '正确' },
      { letter: 'B', text: '错误' },
    ] : [
      { letter: 'A', text: `选项 A${order}` },
      { letter: 'B', text: `选项 B${order}` },
      { letter: 'C', text: `选项 C${order}` },
    ],
    correctAnswer,
    answerSource,
  };
}

function blank(order, correctAnswer, answerSource, stem = '包含 [填空1] 和 [填空2] 的题干') {
  return {
    order,
    type: 'blank',
    stem,
    options: [],
    blankCount: 2,
    correctAnswer,
    answerSource,
  };
}

function subjective(order = 1, correctAnswer = null, answerSource = 'missing') {
  return {
    order,
    type: 'subjective',
    stem: '请自行论述',
    options: [],
    blankCount: 0,
    correctAnswer,
    answerSource,
  };
}

function document(questions, title = '第一讲:习题') {
  return {
    format: 'yuketang-question-bank',
    version: 1,
    courseId: '12345',
    chapters: [{
      key: '90001',
      exerciseId: '90001',
      title,
      status: 'complete',
      questions,
    }],
  };
}

test('只有 AI 作答版时保留 AI 标注，并区分平台答案与待核题', () => {
  const { bank, stats } = buildBank(document([
    choice('single', 1, 'B', 'ai'),
    choice('judge', 2, 'A', 'revealed'),
    choice('multiple', 3, null, 'missing'),
  ]));
  assert.equal(bank['第一讲'][0][0], '单');
  assert.equal(bank['第一讲'][0][3], 'B');
  assert.equal(bank['第一讲'][0][4], 'ai');
  assert.equal(bank['第一讲'][1][3], 'A');
  assert.equal(bank['第一讲'][1][4], '');
  assert.equal(bank['第一讲'][2][3], '');
  assert.match(bank['第一讲'][2][4], /缺少答案/);
  assert.deepEqual(stats, {
    chapters: 1,
    questions: 3,
    platformVerified: 1,
    ai: 1,
    pending: 1,
    fromSecondExport: 0,
  });
});

test('二次导出版逐题覆盖平台答案，仍缺失的题保留 AI 答案', () => {
  const ai = document([
    choice('single', 1, 'B', 'ai'),
    choice('multiple', 2, 'AC', 'ai'),
    choice('judge', 3, null, 'missing'),
  ]);
  const exported = document([
    choice('single', 1, 'C', 'revealed'),
    {
      ...choice('multiple', 2, null, 'missing'),
      submittedAnswer: 'AB',
      submissionStatus: 'wrong',
    },
    choice('judge', 3, 'B', 'correct-submission'),
  ]);
  const { bank, stats } = buildBank(ai, exported);
  assert.deepEqual(bank['第一讲'].map(question => [question[3], question[4]]), [
    ['C', ''],
    ['AC', 'ai'],
    ['B', ''],
  ]);
  assert.equal(stats.platformVerified, 2);
  assert.equal(stats.ai, 1);
  assert.equal(stats.pending, 0);
  assert.equal(stats.fromSecondExport, 2);
});

test('二次导出版可以只包含部分章节和题目', () => {
  const ai = document([
    choice('single', 1, 'A', 'ai'),
    choice('single', 2, 'B', 'ai'),
  ]);
  ai.chapters.push({
    key: '90002',
    exerciseId: '90002',
    title: '第二讲：习题',
    status: 'complete',
    questions: [choice('judge', 1, 'A', 'ai', '另一章题干')],
  });
  const exported = document([choice('single', 2, 'C', 'revealed')]);
  const { bank, stats } = buildBank(ai, exported);
  assert.equal(bank['第一讲'][0][3], 'A');
  assert.equal(bank['第一讲'][1][3], 'C');
  assert.equal(bank['第二讲'][0][3], 'A');
  assert.equal(stats.chapters, 2);
  assert.equal(stats.fromSecondExport, 1);
});

test('AI 作答版的页面题号必须从 1 开始连续', () => {
  const doc = document([choice('single', 2, 'A', 'ai')]);
  assert.throws(() => buildBank(doc), /题号不连续/);
  const reordered = document([choice('single', 1, 'A', 'ai'), choice('single', 3, 'B', 'ai')]);
  assert.throws(() => buildBank(reordered), /题号不连续/);
});

test('题干或选项不一致时停止合并，避免答案错题', () => {
  const ai = document([choice('single', 1, 'A', 'ai', '原题干')]);
  const changedStem = document([choice('single', 1, 'B', 'revealed', '改过的题干')]);
  assert.throws(() => buildBank(ai, changedStem), /题干、题型或选项不一致/);
  const changedOption = document([choice('single', 1, 'B', 'revealed')]);
  changedOption.chapters[0].questions[0].options[1].text = '不同选项';
  assert.throws(() => buildBank(ai, changedOption), /题干、题型或选项不一致/);
});

test('课程、章节和题号必须匹配', () => {
  const ai = document([choice('single', 1, 'A', 'ai')]);
  const otherCourse = document([choice('single', 1, 'A', 'revealed')]);
  otherCourse.courseId = '99999';
  assert.throws(() => buildBank(ai, otherCourse), /课程 ID 不一致/);
  const extraChapter = document([choice('single', 1, 'A', 'revealed')]);
  extraChapter.chapters[0].exerciseId = 'different';
  assert.throws(() => buildBank(ai, extraChapter), /AI 作答版没有的习题/);
  const extraQuestion = document([
    choice('single', 1, 'A', 'revealed'),
    choice('single', 2, 'B', 'revealed'),
  ]);
  assert.throws(() => buildBank(ai, extraQuestion), /在 AI 作答版中不存在/);
});

test('填空题保留逐空答案和 AI 标注，二次导出平台答案优先', () => {
  const ai = document([blank(1, [
    { blank: 1, answer: '  AI甲  ' },
    { blank: 2, answer: 'AI乙' },
  ], 'ai')]);
  const exported = document([blank(1, [
    { blank: 1, answer: '平台甲' },
    { blank: 2, answer: '平台乙' },
  ], 'revealed')]);
  const aiOnly = buildBank(ai);
  assert.deepEqual(aiOnly.bank['第一讲'][0], [
    '填', '包含 [填空1] 和 [填空2] 的题干', [],
    [{ blank: 1, answer: 'AI甲' }, { blank: 2, answer: 'AI乙' }], 'ai',
  ]);
  const merged = buildBank(ai, exported);
  assert.deepEqual(merged.bank['第一讲'][0][3], [
    { blank: 1, answer: '平台甲' },
    { blank: 2, answer: '平台乙' },
  ]);
  assert.equal(merged.bank['第一讲'][0][4], '');
  assert.equal(merged.stats.fromSecondExport, 1);
});

test('填空缺答案可以生成待核占位，但编号、数量和空答案必须有效', () => {
  const missing = buildBank(document([blank(1, null, 'missing')]));
  assert.equal(missing.bank['第一讲'][0][3], '');
  assert.match(missing.bank['第一讲'][0][4], /缺少答案/);
  const wrongCount = document([blank(1, [{ blank: 1, answer: '甲' }], 'ai')]);
  assert.throws(() => buildBank(wrongCount), /长度必须等于 blankCount/);
  const skipped = document([blank(1, [
    { blank: 1, answer: '甲' },
    { blank: 3, answer: '乙' },
  ], 'ai')]);
  assert.throws(() => buildBank(skipped), /从 1 开始连续编号/);
  const empty = document([blank(1, [
    { blank: 1, answer: '甲' },
    { blank: 2, answer: '   ' },
  ], 'ai')]);
  assert.throws(() => buildBank(empty), /答案为空/);
  const multiline = document([blank(1, [
    { blank: 1, answer: '甲' },
    { blank: 2, answer: '乙\n丙' },
  ], 'ai')]);
  assert.throws(() => buildBank(multiline), /不能包含换行/);
});

test('主观题只生成人工作答停止占位，不接受 AI 自动答案', () => {
  const { bank, stats } = buildBank(document([subjective()]));
  assert.deepEqual(bank['第一讲'][0], [
    '主', '请自行论述', [], '', '主观题请自行作答；习题助手不会填写或提交。',
  ]);
  assert.equal(stats.pending, 1);
  assert.throws(() => buildBank(document([subjective(1, 'AI 代写', 'ai')])), /主观题.*不接受 AI/);
});

test('不支持的题型和无效选择题答案明确停止', () => {
  const unsupported = document([{ ...choice('single', 1, 'A', 'ai'), type: 'unknown' }]);
  assert.throws(() => buildBank(unsupported), /题型 unknown 不受支持/);
  assert.throws(
    () => buildBank(document([choice('single', 1, 'AB', 'ai')])),
    /单选题.*只能有一个/,
  );
  assert.throws(
    () => buildBank(document([choice('judge', 1, 'C', 'ai')])),
    /答案超出本题选项范围/,
  );
  assert.throws(
    () => buildBank(document([choice('single', 1, 'A', 'missing')])),
    /标为 missing 却填有 correctAnswer/,
  );
});

test('输出是可执行的按课程注册 banks JavaScript 片段', () => {
  const { bank, courseId } = buildBank(document([
    choice('multiple', 1, 'CA', 'ai', '包含“引号”和\\路径'),
  ]));
  const output = serializeBank(bank, courseId);
  const evaluated = new Function(`const banks = {};\n${output}\nreturn banks;`)();
  assert.deepEqual(evaluated[courseId], bank);
  assert.equal(evaluated[courseId]['第一讲'][0][3], 'AC');
  assert.match(output, /^banks\["12345"\] = \{/);
});

test('命令行生成文件，默认不覆盖已有文件', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'json-to-bank-'));
  const input = path.join(directory, 'ai.json');
  const output = path.join(directory, 'bank.js');
  fs.writeFileSync(input, JSON.stringify(document([choice('single', 1, 'A', 'ai')])));
  const tool = path.resolve(__dirname, '../tools/json-to-bank.cjs');
  const first = spawnSync(process.execPath, [tool, input, '--output', output], { encoding: 'utf8' });
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /AI 待核对 1/);
  assert.ok(fs.existsSync(output));
  const second = spawnSync(process.execPath, [tool, input, '--output', output], { encoding: 'utf8' });
  assert.equal(second.status, 1);
  assert.match(second.stderr, /输出文件已存在/);
});
