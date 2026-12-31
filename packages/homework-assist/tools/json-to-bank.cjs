const fs = require('node:fs');
const path = require('node:path');

const TYPES = {
  single: '单',
  multiple: '多',
  judge: '判',
  blank: '填',
  subjective: '主',
};
const PLATFORM_SOURCES = new Set(['revealed', 'correct-submission']);
const SOURCES = new Set([...PLATFORM_SOURCES, 'ai', 'missing']);

function fail(message) {
  throw new Error(message);
}

function normalizeText(value) {
  return String(value || '').normalize('NFKC').replace(/\s+/g, '');
}

function questionLabel(chapter, question) {
  return `章节“${chapter.title || chapter.exerciseId || chapter.key}”第 ${question.order} 题`;
}

function lessonFromTitle(title) {
  const normalized = String(title || '').trim().replace(/[\s：:]/g, '');
  if (!normalized) fail('章节缺少标题，无法生成 bank 键。');
  return normalized.endsWith('习题') ? normalized.slice(0, -2) : normalized;
}

function indexDocument(document, label, requireComplete) {
  if (!document || document.format !== 'yuketang-question-bank' || document.version !== 1 ||
      !document.courseId || !Array.isArray(document.chapters)) {
    fail(`${label}不是有效的 yuketang-question-bank v1 JSON。`);
  }
  const chapters = new Map();
  for (const chapter of document.chapters) {
    const exerciseId = String(chapter.exerciseId || chapter.key || '').trim();
    if (!exerciseId) fail(`${label}存在缺少 exerciseId/key 的章节。`);
    if (chapters.has(exerciseId)) fail(`${label}存在重复习题 ID：${exerciseId}。`);
    if (requireComplete && chapter.status !== 'complete') {
      fail(`${label}章节“${chapter.title || exerciseId}”尚未完整导出，不能转换。`);
    }
    if (!Array.isArray(chapter.questions)) fail(`${label}章节“${chapter.title || exerciseId}”缺少题目数组。`);
    const questions = new Map();
    for (const question of chapter.questions) {
      if (!Number.isInteger(question.order) || question.order < 1) {
        fail(`${label}章节“${chapter.title || exerciseId}”存在无效题号。`);
      }
      if (questions.has(question.order)) fail(`${label}${questionLabel(chapter, question)}题号重复。`);
      questions.set(question.order, question);
    }
    chapters.set(exerciseId, {
      chapter,
      lesson: lessonFromTitle(chapter.title),
      questions,
    });
  }
  return { courseId: String(document.courseId), chapters };
}

function readAnswer(chapter, question, label) {
  const source = question.answerSource || 'missing';
  const answer = question.correctAnswer;
  const where = `${label}${questionLabel(chapter, question)}`;
  if (!SOURCES.has(source)) fail(`${where}的 answerSource 不受支持：${source}。`);
  if (source === 'missing' && answer !== null && answer !== undefined) {
    fail(`${where}标为 missing 却填有 correctAnswer，请先标清答案来源。`);
  }
  if (source !== 'missing' && (answer === null || answer === undefined)) {
    fail(`${where}标为 ${source} 却没有 correctAnswer。`);
  }
  return { source, answer };
}

function validateSupportedQuestion(chapter, question) {
  const where = questionLabel(chapter, question);
  if (!TYPES[question.type]) {
    fail(`${where}的题型 ${question.type} 不受支持；可转换单选、多选、判断、填空，并为主观题生成停止占位。`);
  }
  if (typeof question.stem !== 'string' || !question.stem.trim()) fail(`${where}题干为空。`);
  if (!Array.isArray(question.options)) fail(`${where}缺少选项数组。`);
  const choice = ['single', 'multiple', 'judge'].includes(question.type);
  if (choice && !question.options.length) fail(`${where}选项为空。`);
  if (!choice && question.options.length) fail(`${where}不是选择题，选项数组必须为空。`);
  if (question.type === 'blank' && (!Number.isInteger(question.blankCount) || question.blankCount < 1)) {
    fail(`${where}缺少有效的 blankCount。`);
  }
  question.options.forEach((option, index) => {
    const expectedLetter = String.fromCharCode(65 + index);
    if (!option || option.letter !== expectedLetter || typeof option.text !== 'string' || !option.text.trim()) {
      fail(`${where}的选项 ${expectedLetter} 缺失、顺序异常或文字为空。`);
    }
  });
  if (question.type === 'judge' && question.options.length !== 2) {
    fail(`${where}的判断题选项数量不是 2。`);
  }
}

function normalizeChoiceAnswer(chapter, question, answer) {
  const where = questionLabel(chapter, question);
  if (typeof answer !== 'string') fail(`${where}的答案必须是由选项字母组成的字符串。`);
  const compact = answer.trim().toUpperCase().replace(/\s+/g, '');
  if (!/^[A-Z]+$/.test(compact)) fail(`${where}的答案包含无效字母：${answer}。`);
  const letters = [...compact];
  if (new Set(letters).size !== letters.length) fail(`${where}的答案包含重复字母：${answer}。`);
  const allowed = new Set(question.options.map(option => option.letter));
  if (letters.some(letter => !allowed.has(letter))) fail(`${where}的答案超出本题选项范围：${answer}。`);
  if (question.type === 'single' && letters.length !== 1) fail(`${where}是单选题，答案必须且只能有一个字母。`);
  if (question.type === 'judge' && (letters.length !== 1 || !['A', 'B'].includes(letters[0]))) {
    fail(`${where}是判断题，答案只能是 A（正确）或 B（错误）。`);
  }
  return letters.sort().join('');
}

function normalizeBlankAnswer(chapter, question, answer) {
  const where = questionLabel(chapter, question);
  if (!Array.isArray(answer) || answer.length !== question.blankCount) {
    fail(`${where}的答案数组长度必须等于 blankCount（${question.blankCount}）。`);
  }
  return answer.map((entry, index) => {
    if (!entry || entry.blank !== index + 1 || typeof entry.answer !== 'string') {
      fail(`${where}的填空答案必须从 1 开始连续编号，并包含字符串答案。`);
    }
    if (/[\r\n]/.test(entry.answer)) fail(`${where}的填空 ${index + 1} 答案不能包含换行。`);
    const text = entry.answer.normalize('NFKC').replace(/\u00a0/g, ' ').replace(/[\t ]+/g, ' ').trim();
    if (!text) fail(`${where}的填空 ${index + 1} 答案为空。`);
    return { blank: index + 1, answer: text };
  });
}

function normalizeAnswer(chapter, question, answer) {
  return question.type === 'blank' ?
    normalizeBlankAnswer(chapter, question, answer) : normalizeChoiceAnswer(chapter, question, answer);
}

function assertSameQuestion(aiChapter, aiQuestion, exportChapter, exportQuestion) {
  const where = questionLabel(aiChapter, aiQuestion);
  if (aiQuestion.type !== exportQuestion.type ||
      normalizeText(aiQuestion.stem) !== normalizeText(exportQuestion.stem) ||
      (aiQuestion.blankCount || 0) !== (exportQuestion.blankCount || 0) ||
      aiQuestion.options.length !== exportQuestion.options.length ||
      aiQuestion.options.some((option, index) => {
        const other = exportQuestion.options[index];
        return option.letter !== other.letter || normalizeText(option.text) !== normalizeText(other.text);
      })) {
    fail(`${where}在 AI 作答版与二次导出版中的题干、题型或选项不一致，已停止合并。`);
  }
}

function buildBank(aiDocument, exportedDocument = null) {
  const ai = indexDocument(aiDocument, 'AI 作答版', true);
  const exported = exportedDocument ? indexDocument(exportedDocument, '二次导出版', false) : null;
  if (exported && exported.courseId !== ai.courseId) {
    fail(`两次 JSON 的课程 ID 不一致：${ai.courseId} 与 ${exported.courseId}。`);
  }
  if (exported) {
    for (const [exerciseId, exportedChapter] of exported.chapters) {
      const aiChapter = ai.chapters.get(exerciseId);
      if (!aiChapter) fail(`二次导出版包含 AI 作答版没有的习题：${exerciseId}。`);
      for (const order of exportedChapter.questions.keys()) {
        if (!aiChapter.questions.has(order)) {
          fail(`二次导出版的${questionLabel(exportedChapter.chapter, { order })}在 AI 作答版中不存在。`);
        }
      }
    }
  }

  const bank = {};
  const stats = {
    chapters: 0,
    questions: 0,
    platformVerified: 0,
    ai: 0,
    pending: 0,
    fromSecondExport: 0,
  };

  for (const { chapter, lesson, questions } of ai.chapters.values()) {
    if (bank[lesson]) fail(`多个章节生成了相同的 bank 键“${lesson}”，请先调整章节标题。`);
    const exportedChapter = exported?.chapters.get(String(chapter.exerciseId || chapter.key));
    const entries = [];
    for (const question of questions.values()) {
      if (question.order !== entries.length + 1) fail(`${questionLabel(chapter, question)}题号不连续，不能按页面题号生成题库。`);
      validateSupportedQuestion(chapter, question);
      const exportedQuestion = exportedChapter?.questions.get(question.order);
      if (exportedQuestion) {
        validateSupportedQuestion(exportedChapter.chapter, exportedQuestion);
        assertSameQuestion(chapter, question, exportedChapter.chapter, exportedQuestion);
      }
      const aiAnswer = readAnswer(chapter, question, 'AI 作答版');
      if (question.type === 'subjective' && aiAnswer.source !== 'missing') {
        fail(`${questionLabel(chapter, question)}是主观题，不接受 AI 或平台答案作为自动作答内容。`);
      }
      const exportAnswer = exportedQuestion ?
        readAnswer(exportedChapter.chapter, exportedQuestion, '二次导出版') : null;
      const useExport = question.type !== 'subjective' && exportAnswer && PLATFORM_SOURCES.has(exportAnswer.source);
      const selected = useExport ? exportAnswer : aiAnswer;
      let answer = '';
      let note = question.type === 'subjective' ?
        '主观题请自行作答；习题助手不会填写或提交。' : '缺少答案，需 AI 作答或人工核实。';
      if (question.type !== 'subjective' && selected.source !== 'missing') {
        answer = normalizeAnswer(chapter, question, selected.answer);
        note = selected.source === 'ai' ? 'ai' : '';
        if (selected.source === 'ai') stats.ai += 1;
        else stats.platformVerified += 1;
      } else {
        stats.pending += 1;
      }
      if (useExport) stats.fromSecondExport += 1;
      entries.push([
        TYPES[question.type],
        question.stem,
        question.options.map(option => option.text),
        answer,
        note,
      ]);
      stats.questions += 1;
    }
    bank[lesson] = entries;
    stats.chapters += 1;
  }

  return { bank, courseId: ai.courseId, stats };
}

function serializeBank(bank, courseId) {
  if (!/^\d+$/.test(String(courseId || ''))) fail('序列化 banks 片段需要有效的数字课程 ID。');
  const chapters = Object.entries(bank).map(([lesson, questions]) => {
    const entries = questions.map(question => `    ${JSON.stringify(question)}`).join(',\n');
    return `  ${JSON.stringify(lesson)}: [\n${entries}\n  ]`;
  });
  return `banks[${JSON.stringify(String(courseId))}] = {\n${chapters.join(',\n')}\n};\n`;
}

function parseArguments(argv) {
  const positional = [];
  let outputPath = '';
  let force = false;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--output' || argument === '-o') {
      outputPath = argv[++index] || '';
    } else if (argument === '--force') {
      force = true;
    } else {
      positional.push(argument);
    }
  }
  if (positional.length < 1 || positional.length > 2 || !outputPath) {
    fail('用法：node packages/homework-assist/tools/json-to-bank.cjs <AI作答版.json> [二次导出版.json] --output <bank.js> [--force]');
  }
  return { aiPath: positional[0], exportPath: positional[1] || null, outputPath, force };
}

function main(argv = process.argv.slice(2)) {
  const { aiPath, exportPath, outputPath, force } = parseArguments(argv);
  if (fs.existsSync(outputPath) && !force) {
    fail(`输出文件已存在：${outputPath}；请更换路径，或明确使用 --force 覆盖。`);
  }
  const aiDocument = JSON.parse(fs.readFileSync(aiPath, 'utf8'));
  const exportedDocument = exportPath ? JSON.parse(fs.readFileSync(exportPath, 'utf8')) : null;
  const { bank, courseId, stats } = buildBank(aiDocument, exportedDocument);
  fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true });
  fs.writeFileSync(outputPath, serializeBank(bank, courseId));
  console.log(
    `已生成 ${outputPath}：${stats.chapters} 章、${stats.questions} 题；` +
    `平台验证 ${stats.platformVerified}，AI 待核对 ${stats.ai}，待核 ${stats.pending}；` +
    `二次导出覆盖 ${stats.fromSecondExport}。`,
  );
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { buildBank, serializeBank, main };
