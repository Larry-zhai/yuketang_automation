const ExporterCore = (() => {
  'use strict';

  const TYPES = {
    '单选': 'single',
    '多选': 'multiple',
    '判断': 'judge',
    '填空': 'blank',
    '主观': 'subjective',
  };

  function cleanText(value) {
    return String(value || '')
      .normalize('NFKC')
      .replace(/\u00a0/g, ' ')
      .replace(/\r/g, '')
      .split('\n')
      .map(line => line.replace(/[\t ]+/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function imageMarkdown(source, alternative, baseUrl) {
    const value = String(source || '').trim();
    if (!value) throw new Error('图片缺少地址，已停止。');
    let url;
    try { url = new URL(value, baseUrl); } catch { throw new Error('图片地址无效，已停止。'); }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('图片地址不是 HTTP(S)，已停止。');
    const label = (cleanText(alternative) || '图片')
      .replace(/\\/g, '\\\\')
      .replace(/([\[\]])/g, '\\$1');
    const href = url.href.replace(/\(/g, '%28').replace(/\)/g, '%29');
    return `![${label}](${href})`;
  }

  function isRedundantLoadingImage(node) {
    if (!node || node.tagName !== 'IMG') return false;
    const source = node.currentSrc || node.getAttribute('src');
    const next = node.nextElementSibling;
    const nextSource = next?.tagName === 'IMG' ? next.currentSrc || next.getAttribute('src') : '';
    return !source && /^loading_/.test(String(node.id || '')) &&
      node.getAttribute('preview') === 'preview0' && !node.getAttribute('alt') && Boolean(nextSource);
  }

  function parseHeader(value) {
    const text = cleanText(value);
    const match = text.match(/^(\d+)\s*[.．、]?\s*(单选|多选|判断|填空|主观)\s*题?/);
    if (!match) throw new Error(`无法识别题号或题型：${text.slice(0, 60)}`);
    return {
      order: Number(match[1]),
      type: TYPES[match[2]],
      typeLabel: match[2] + '题',
      raw: text,
    };
  }

  function findStem(body, type) {
    const standard = body.querySelector('.problem-body');
    if (standard) return standard;
    const problemCommon = body.querySelector('.problem-common__body');
    if (problemCommon) return problemCommon;
    // 考试系统（examination.xuetangx.com）题干使用明文 h4.exam-font。
    const examStem = body.querySelector('h4.exam-font');
    if (examStem) return examStem;
    return type === 'blank' ? body.firstElementChild : null;
  }

  // 考试存在选项乱序：input.value 是后端原始字母，.radioInput/.checkboxInput 文本才是学生看到的字母。
  // 判断题 input.value 为 true/false，对应 A（正确）/B（错误）。
  function optionLetter(type, letterText, inputValue) {
    if (type === 'judge') {
      const mapped = { true: 'A', false: 'B' }[inputValue];
      if (!mapped) throw new Error('无法确认判断题的正误选项，已停止。');
      return mapped;
    }
    const shown = String(letterText || '').trim().toUpperCase();
    if (/^[A-Z]$/.test(shown)) return shown;
    const raw = String(inputValue || '').toUpperCase();
    return /^[A-Z]$/.test(raw) ? raw : '';
  }

  function examMetaFromStore(storeState, headerTitle) {
    if (!storeState || typeof storeState !== 'object') throw new Error('未读取到考试页面 Vuex 状态，已停止。');
    const courseId = String(storeState.coverInfo?.classroom_id ?? '');
    if (!/^\d+$/.test(courseId)) throw new Error('无法从考试状态确认课程 ID（classroom_id），已停止。');
    const storeTitle = cleanText(storeState.paperName || storeState.coverInfo?.title || '');
    const domTitle = cleanText(headerTitle);
    if (!domTitle || (storeTitle && storeTitle !== domTitle)) {
      throw new Error(`考试标题不一致（状态“${storeTitle}”/页面“${domTitle}”），已停止。`);
    }
    const expectedCount = Number(storeState.coverInfo?.problem_count || 0);
    return {
      courseId,
      title: domTitle,
      expectedCount: Number.isInteger(expectedCount) && expectedCount > 0 ? expectedCount : 0,
      hasSubmit: Boolean(storeState.hasSubmit),
    };
  }

  function parseChoiceAnswer(value) {
    const text = cleanText(value);
    const match = text.match(/正确答案\s*[:：]\s*([A-Z]+)/i);
    if (!match) return null;
    const answer = [...new Set(match[1].toUpperCase().split(''))].sort().join('');
    return answer || null;
  }

  function parseJudgeAnswer(value) {
    const text = cleanText(value);
    const match = text.match(/正确答案\s*[:：]\s*(正确|错误)(?=\s|$|[（(])/);
    return match ? (match[1] === '正确' ? 'A' : 'B') : null;
  }

  function parseBlankAnswers(value) {
    const text = cleanText(value);
    const answers = [];
    const pattern = /填空\s*(\d+)\s*[:：]\s*([\s\S]*?)(?=填空\s*\d+\s*[:：]|(?:答案|试题)?解析\s*[:：]|$)/g;
    for (const match of text.matchAll(pattern)) {
      const answer = cleanText(match[2])
        .replace(/\s*[（(]?可乱序作答[）)]?\s*$/, '')
        .trim();
      if (!answer) throw new Error(`填空 ${match[1]} 的正确答案为空，已停止。`);
      answers.push({ blank: Number(match[1]), answer });
    }
    answers.sort((left, right) => left.blank - right.blank);
    for (let i = 0; i < answers.length; i++) {
      if (answers[i].blank !== i + 1) throw new Error('填空答案编号不连续，已停止。');
    }
    return answers.length ? answers : null;
  }

  function revealedAnswer(type, remark) {
    if (type === 'blank') return parseBlankAnswers(remark);
    if (type === 'judge') return parseJudgeAnswer(remark) || parseChoiceAnswer(remark);
    // 主观题没有已验证的结构化答案格式；保留原始备注，但不猜测 correctAnswer。
    if (type === 'subjective') return null;
    return parseChoiceAnswer(remark);
  }

  function grade(button) {
    if (!button) return 'unknown';
    if (button.querySelector('.icon-status.half-danger, .text-status.half-danger')) return 'half';
    if (button.querySelector('.icon-status.danger, .text-status.danger')) return 'wrong';
    if (button.querySelector('.icon-status.success, .text-status.success')) return 'correct';
    return button.classList.contains('primary') ? 'submitted' : 'unsubmitted';
  }

  function routeFromPath(pathname) {
    let match = pathname.match(/^(?:\/v2\/web)?\/ai-workspace\/lms-graph\/(\d+)\/exercise\/(\d+)\/?$/);
    if (match) return { page: 'exercise', courseId: match[1], exerciseId: match[2] };
    match = pathname.match(/^\/v2\/web\/iframe-exercise\/(\d+)\/(\d+)\/?$/);
    if (match) return { page: 'exercise', courseId: match[1], exerciseId: match[2], frame: true };
    match = pathname.match(/^(?:\/v2\/web)?\/studentLog\/(\d+)\/?$/);
    if (match) return { page: 'list', courseId: match[1] };
    // 考试试卷页 URL 不含课程号，courseId 由 examMetaFromStore 从页面 Vuex 状态读取。
    match = pathname.match(/^\/exam\/(\d+)\/?$/);
    if (match) return { page: 'exam', courseId: null, examId: match[1] };
    return null;
  }

  function routeMatchesCourse(pathname, courseId) {
    const route = routeFromPath(pathname);
    return Boolean(route && route.courseId && route.courseId === String(courseId));
  }

  function exerciseRoute(pathname) {
    const match = pathname.match(/^\/v2\/web\/iframe-exercise\/(\d+)\/(\d+)\/?$/);
    return match ? { courseId: match[1], exerciseId: match[2] } : null;
  }

  function studyContentEntry(data, courseId) {
    const type = { 5: '考试', 6: '作业' }[Number(data?.leaf_type)];
    const key = String(data?.id ?? '');
    const chapterId = String(data?.chapter_id ?? '');
    const classroomId = String(courseId ?? '');
    if (!type || !/^\d+$/.test(key) || !/^\d+$/.test(chapterId) || !/^\d+$/.test(classroomId)) return null;
    return {
      key,
      type,
      title: cleanText(data.name) || `章节 ${key}`,
      url: `/ai-workspace/lms-graph/${classroomId}/exercise/${key}?is_chapter=1&node_id=${chapterId}`,
    };
  }

  function rectIntersectsViewport(rect, width, height) {
    return Boolean(rect && rect.width > 0 && rect.height > 0 && width > 0 && height > 0 &&
      rect.right > 0 && rect.bottom > 0 && rect.left < width && rect.top < height);
  }

  function decodeText(value, mapping) {
    let output = '';
    for (const character of String(value || '')) {
      if (/\s/u.test(character)) {
        output += character;
        continue;
      }
      const cipher = character.codePointAt(0).toString(16);
      const plain = mapping && mapping[cipher];
      if (!plain) throw new Error(`字体映射缺少字符 ${character}（U+${cipher.toUpperCase()}）。`);
      output += String.fromCodePoint(Number.parseInt(plain, 16));
    }
    return output;
  }

  function selectedChoiceAnswer(choices) {
    const answer = choices.filter(choice => choice.selected).map(choice => choice.letter).sort().join('');
    return answer || null;
  }

  function blankSubmission(values) {
    if (!values.length || values.some(value => !cleanText(value))) return null;
    return values.map((value, index) => ({ blank: index + 1, answer: cleanText(value) }));
  }

  function shouldResumeQueue(state, exerciseId) {
    return Boolean(exerciseId && state.queueMode && state.activeKey === exerciseId &&
      state.queue.some(item => item.key === exerciseId));
  }

  function summarize(chapters) {
    const summary = { chapters: chapters.length, questions: 0, revealed: 0, correctSubmission: 0, missing: 0 };
    for (const chapter of chapters) {
      for (const question of chapter.questions || []) {
        summary.questions++;
        if (question.answerSource === 'revealed') summary.revealed++;
        else if (question.answerSource === 'correct-submission') summary.correctSubmission++;
        else summary.missing++;
      }
    }
    return summary;
  }

  return {
    blankSubmission,
    cleanText,
    decodeText,
    examMetaFromStore,
    exerciseRoute,
    findStem,
    grade,
    imageMarkdown,
    isRedundantLoadingImage,
    optionLetter,
    parseBlankAnswers,
    parseChoiceAnswer,
    parseHeader,
    parseJudgeAnswer,
    rectIntersectsViewport,
    revealedAnswer,
    routeFromPath,
    routeMatchesCourse,
    selectedChoiceAnswer,
    shouldResumeQueue,
    studyContentEntry,
    summarize,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = ExporterCore;
