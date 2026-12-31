const assert = require('node:assert/strict');
const test = require('node:test');
const core = require('../src/exporter-core.cjs');

test('识别目录、工作区和习题 iframe 路由', () => {
  assert.deepEqual(core.routeFromPath('/v2/web/studentLog/33556364'), { page: 'list', courseId: '33556364' });
  assert.deepEqual(core.routeFromPath('/studentLog/33451874'), { page: 'list', courseId: '33451874' });
  assert.deepEqual(core.routeFromPath('/ai-workspace/lms-graph/33451874/exercise/90568707'), {
    page: 'exercise', courseId: '33451874', exerciseId: '90568707',
  });
  assert.deepEqual(core.routeFromPath('/v2/web/iframe-exercise/33556364/90399782'), {
    page: 'exercise', courseId: '33556364', exerciseId: '90399782', frame: true,
  });
  assert.equal(core.routeFromPath('/other/page'), null);
  assert.deepEqual(core.routeFromPath('/exam/4595038'), { page: 'exam', courseId: null, examId: '4595038' });
  assert.deepEqual(core.routeFromPath('/exam/4595038/'), { page: 'exam', courseId: null, examId: '4595038' });
  assert.equal(core.routeMatchesCourse('/exam/4595038', '33556364'), false);
  assert.equal(core.routeMatchesCourse('/v2/web/studentLog/33451874', '33451874'), true);
  assert.equal(core.routeMatchesCourse('/v2/web/studentLog/33556364', '33451874'), false);
  assert.equal(core.routeMatchesCourse('/other/page', '33451874'), false);
});

test('学习内容目录使用真实 leafData 生成同源习题地址', () => {
  assert.deepEqual(core.studyContentEntry({
    id: 89075948,
    chapter_id: 16947283,
    leaf_type: 6,
    name: '第一讲：习题',
  }, 33311258), {
    key: '89075948',
    type: '作业',
    title: '第一讲:习题',
    url: '/ai-workspace/lms-graph/33311258/exercise/89075948?is_chapter=1&node_id=16947283',
  });
  assert.equal(core.studyContentEntry({ id: 1, chapter_id: 2, leaf_type: 5, name: '期末考试题' }, 33311258).type, '考试');
  assert.equal(core.studyContentEntry({ id: 1, chapter_id: 2, leaf_type: 0, name: '视频' }, 33311258), null);
  assert.equal(core.studyContentEntry({ id: '未知', chapter_id: 2, leaf_type: 6 }, 33311258), null);
});

test('核验容器必须与视口相交，屏幕外容器不算可见核验', () => {
  assert.equal(core.rectIntersectsViewport({ left: 0, top: -1000000, right: 300, bottom: -999850, width: 300, height: 150 }, 1699, 888), false);
  assert.equal(core.rectIntersectsViewport({ left: 20, top: 20, right: 320, bottom: 170, width: 300, height: 150 }, 1699, 888), true);
  assert.equal(core.rectIntersectsViewport({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }, 1699, 888), false);
});

test('识别五种已支持题型', () => {
  for (const [raw, order, type] of [
    ['1、单选题（1分）', 1, 'single'],
    ['2. 多选题', 2, 'multiple'],
    ['3、判断题', 3, 'judge'],
    ['4、填空题', 4, 'blank'],
    ['44.主观题 (10分)', 44, 'subjective'],
  ]) {
    const parsed = core.parseHeader(raw);
    assert.equal(parsed.order, order);
    assert.equal(parsed.type, type);
  }
  assert.throws(() => core.parseHeader('5、论述题'), /无法识别题号或题型/);
});

test('主观题使用标准题干容器，但不把文本备注猜成答案', () => {
  const standard = { id: 'subjective-stem' };
  const body = { querySelector: selector => selector === '.problem-body' ? standard : null };
  assert.equal(core.findStem(body, 'subjective'), standard);
  assert.equal(core.revealedAnswer('subjective', '正确答案：ABC'), null);
  assert.equal(core.revealedAnswer('subjective', '参考答案：自由作答'), null);
});

test('填空题题干不依赖可选的编辑器样式类', () => {
  const first = { id: 'fill-content' };
  const body = { querySelector: () => null, firstElementChild: first };
  assert.equal(core.findStem(body, 'blank'), first);
  assert.equal(core.findStem(body, 'single'), null);
  const standard = { id: 'standard' };
  assert.equal(core.findStem({ querySelector: () => standard, firstElementChild: first }, 'blank'), standard);
});

test('新版题目使用 problem-common__body 作为题干容器', () => {
  const modern = { id: 'problem-common-body' };
  const body = {
    querySelector: selector => selector === '.problem-common__body' ? modern : null,
    firstElementChild: { id: 'fallback' },
  };
  assert.equal(core.findStem(body, 'single'), modern);
  assert.equal(core.findStem(body, 'blank'), modern);
});

test('考试题干支持 h4.exam-font，选项字母优先取页面显示字母以兼容乱序', () => {
  const examStem = { id: 'exam-stem' };
  const body = { querySelector: selector => (selector === 'h4.exam-font' ? examStem : null) };
  assert.equal(core.findStem(body, 'single'), examStem);
  assert.equal(core.findStem(body, 'judge'), examStem);

  // 考试乱序示例：显示字母 A 的 input.value 为 B。
  assert.equal(core.optionLetter('single', '\n A \n', 'B'), 'A');
  assert.equal(core.optionLetter('multiple', 'E', 'C'), 'E');
  assert.equal(core.optionLetter('single', '', 'D'), 'D');
  assert.equal(core.optionLetter('judge', '', 'true'), 'A');
  assert.equal(core.optionLetter('judge', '', 'false'), 'B');
  assert.throws(() => core.optionLetter('judge', '', 'yes'), /判断题/);
});

test('考试元数据核对 Vuex classroom_id、paperName 与页面标题一致', () => {
  const meta = core.examMetaFromStore({
    paperName: '期末考试',
    hasSubmit: false,
    coverInfo: { classroom_id: 33556364, title: '期末考试', problem_count: 25 },
  }, ' 期末考试 ');
  assert.deepEqual(meta, { courseId: '33556364', title: '期末考试', expectedCount: 25, hasSubmit: false });
  assert.throws(() => core.examMetaFromStore({ paperName: '期中', coverInfo: { classroom_id: 33556364, title: '期中' } }, '期末考试'), /标题不一致/);
  assert.throws(() => core.examMetaFromStore({ paperName: '期末考试', coverInfo: {} }, '期末考试'), /课程 ID/);
  assert.throws(() => core.examMetaFromStore(null, '期末考试'), /Vuex/);
});

test('图片题干和选项保留为可校验的 Markdown 图片链接', () => {
  assert.equal(
    core.imageMarkdown('/ue/example.png', '新的图片', 'https://www.yuketang.cn/v2/web/iframe-exercise/1/2'),
    '![新的图片](https://www.yuketang.cn/ue/example.png)',
  );
  assert.equal(core.imageMarkdown('https://cdn.example.com/a(1).png', '', 'https://www.yuketang.cn'),
    '![图片](https://cdn.example.com/a%281%29.png)');
  assert.throws(() => core.imageMarkdown('', '图片', 'https://www.yuketang.cn'), /图片缺少地址/);
  assert.throws(() => core.imageMarkdown('data:image/png;base64,AA==', '图片', 'https://www.yuketang.cn'), /不是 HTTP/);
});

test('只忽略紧邻真实图片的平台 loading 占位图', () => {
  const image = ({ id = 'loading_1', src = '', alt = null, preview = 'preview0', currentSrc = src, next = null } = {}) => ({
    tagName: 'IMG', id, currentSrc, nextElementSibling: next,
    getAttribute: name => ({ src, alt, preview })[name],
  });
  const real = image({ id: 'real', src: 'https://cdn.example.com/real.png', preview: 'preview1' });
  assert.equal(core.isRedundantLoadingImage(image({ next: real })), true);
  assert.equal(core.isRedundantLoadingImage(image()), false);
  assert.equal(core.isRedundantLoadingImage(image({ id: 'content', next: real })), false);
  assert.equal(core.isRedundantLoadingImage(image({ alt: '实际内容', next: real })), false);
  assert.equal(core.isRedundantLoadingImage(image({ next: image() })), false);
});

test('选择题答案统一为去重排序的大写字母', () => {
  assert.equal(core.parseChoiceAnswer('正确答案：C'), 'C');
  assert.equal(core.parseChoiceAnswer('正确答案： ｃａｂ'), 'ABC');
  assert.equal(core.parseChoiceAnswer('答案解析：没有公布'), null);
});

test('判断题把页面公布的正确或错误识别为字母答案', () => {
  assert.equal(core.parseJudgeAnswer('本题得分:1\n\n正确答案:正确'), 'A');
  assert.equal(core.parseJudgeAnswer('正确答案：错误'), 'B');
  assert.equal(core.revealedAnswer('judge', '正确答案：正确'), 'A');
  assert.equal(core.revealedAnswer('judge', '正确答案：B'), 'B');
  assert.equal(core.revealedAnswer('judge', '答案解析：没有公布'), null);
});

test('解析多行及连续填空答案，不把可乱序说明并入答案', () => {
  assert.deepEqual(core.parseBlankAnswers('填空1：注意力网络\n填空2：人工智能\n可乱序作答'), [
    { blank: 1, answer: '注意力网络' },
    { blank: 2, answer: '人工智能' },
  ]);
  assert.deepEqual(core.parseBlankAnswers('填空1：甲填空2：乙'), [
    { blank: 1, answer: '甲' },
    { blank: 2, answer: '乙' },
  ]);
  assert.throws(() => core.parseBlankAnswers('填空2：乙'), /编号不连续/);
});

test('字体解码保留空白，缺字时拒绝静默输出', () => {
  const map = { '8282': '4e07', '4ee4': '4e09' };
  assert.equal(core.decodeText('节 令\n', map), '万 三\n');
  assert.throws(() => core.decodeText('未映射', map), /字体映射缺少字符/);
});

test('新版答题卡的 active 当前题状态不被误判为已提交', () => {
  const current = {
    querySelector: () => null,
    classList: { contains: className => className === 'active' },
  };
  assert.equal(core.grade(current), 'unsubmitted');
});

test('作答内容仅在确认全对时才能作为答案回退', () => {
  const choices = [{ letter: 'A', selected: true }, { letter: 'B', selected: false }, { letter: 'C', selected: true }];
  assert.equal(core.selectedChoiceAnswer(choices), 'AC');
  assert.equal(core.blankSubmission(['甲', '乙']).length, 2);
  assert.equal(core.blankSubmission(['甲', '']), null);
});

test('核验或停止后继续当前章时保留原队列模式', () => {
  const queued = { queueMode: true, activeKey: '23', queue: [{ key: '22' }, { key: '23' }] };
  assert.equal(core.shouldResumeQueue(queued, '23'), true);
  assert.equal(core.shouldResumeQueue({ ...queued, queueMode: false }, '23'), false);
  assert.equal(core.shouldResumeQueue({ ...queued, activeKey: '22' }, '23'), false);
  assert.equal(core.shouldResumeQueue(queued, '999'), false);
});

test('汇总分别统计公布答案、全对回退和缺答案', () => {
  const summary = core.summarize([{ questions: [
    { answerSource: 'revealed' },
    { answerSource: 'correct-submission' },
    { answerSource: 'missing' },
  ] }]);
  assert.deepEqual(summary, { chapters: 1, questions: 3, revealed: 1, correctSubmission: 1, missing: 1 });
});
