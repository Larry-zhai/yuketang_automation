// ==UserScript==
// @name         雨课堂题库只读导出器
// @namespace    yuketang-question-exporter
// @version      0.4.7
// @description  只读导出当前习题、考试整卷或目录中的全部作业，解码加密字体并保存 JSON；不自动提交答案
// @match        https://www.yuketang.cn/studentLog/*
// @match        https://www.yuketang.cn/v2/web/studentLog/*
// @match        https://www.yuketang.cn/ai-workspace/lms-graph/*/exercise/*
// @match        https://www.yuketang.cn/v2/web/ai-workspace/lms-graph/*/exercise/*
// @match        https://www.yuketang.cn/v2/web/iframe-exercise/*/*
// @match        https://examination.xuetangx.com/exam/*
// @run-at       document-idle
// @noframes
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  function showBootstrapError(error) {
    console.error('[雨课堂题库导出器] 启动失败', error);
    const panel = document.createElement('pre');
    panel.id = 'yuketang-question-exporter-error';
    panel.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:2147483647;max-width:520px;max-height:60vh;overflow:auto;white-space:pre-wrap;padding:16px;border:2px solid #b42318;border-radius:8px;background:#fff;color:#b42318;font:14px/1.5 Microsoft YaHei,sans-serif;box-shadow:0 8px 30px #0004';
    panel.textContent = `题库导出器启动失败：\n${error?.stack || error}\n\n当前路径：${location.pathname}`;
    (document.body || document.documentElement).appendChild(panel);
  }

  try {
  console.info('[雨课堂题库导出器] 已注入', location.pathname);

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


  const FONT_MAPS = {"https://fe-static-yuketang.yuketang.cn/fe_font/product/exam_font_20022e72bd82453fbd2504d4202da2d8.ttf":{"5047":"5c40","5065":"4f4e","5143":"5e7f","5145":"53f7","5148":"5c71","5149":"6210","5165":"80fd","5168":"60c5","5171":"9488","5173":"4ef7","5174":"5229","5176":"9769","5177":"654f","5185":"7532","5199":"6599","5206":"4f60","5207":"4fc3","5212":"80b2","5217":"8bb8","5219":"6848","5224":"9a6c","5229":"627f","5230":"7559","5236":"5f62","5242":"5b57","5305":"4eea","5316":"949f","5317":"795e","5341":"9152","5347":"8d26","5355":"592a","5357":"53d1","5361":"52bf","5370":"575a","5371":"5206","5373":"70b9","5386":"98df","5404":"7c7b","5408":"9879","5411":"5047","5426":"4e14","5438":"964d","5458":"515a","5468":"653e","5546":"58f0","5584":"534f","5668":"4f30","5706":"5065","5728":"88ab","5730":"7528","5740":"529f","5747":"4e9b","5757":"8c61","5883":"6982","5904":"603b","5907":"996e","5916":"5b58","5927":"675f","5929":"793e","5931":"4e1c","5934":"66f2","5973":"8bed","5982":"5bfc","6001":"8005","6025":"8bd5","6027":"6fc0","6162":"5e76","6210":"7ed3","6211":"6cbb","6216":"866b","6218":"6b3e","6237":"8d23","6240":"7279","6253":"5bf9","6258":"8b66","6267":"4e8b","6269":"4e70","6279":"4e92","6280":"989d","6295":"7eb3","6297":"6e05","6298":"51b2","6301":"8d1f","6307":"5c3a","6309":"822c","6362":"4eff","6392":"6b62","6536":"6211","6539":"8bba","6545":"4e34","6548":"7403","6551":"6240","6559":"8bca","6563":"6295","6570":"628a","6574":"5f39","6587":"538b","6597":"7c73","6599":"54c1","6613":"76ee","6620":"5361","6700":"5408","6708":"8d28","6709":"4ecb","6742":"9aa8","6743":"7f8e","6746":"6253","6750":"6837","6761":"8c03","6765":"5883","6781":"72ec","6784":"63a8","6790":"793a","6807":"6821","6821":"8f93","6837":"5f20","6838":"771f","6839":"57f9","6848":"89c2","6863":"671f","6977":"786c","6982":"6ce2","7136":"9891","7167":"4e66","7231":"6258","7247":"9886","7259":"767d","7269":"9662","7279":"80ce","7387":"63a5","7403":"8d22","7406":"810f","7528":"8868","7531":"4fbf","7532":"4e48","7533":"53f3","7535":"6cd5","7537":"7d20","7559":"56f4","7565":"9632","7597":"907f","7624":"5fb7","7684":"8272","7740":"8303","7801":"7ee7","7814":"9ad8","7834":"53ca","7840":"706d","7968":"6781","8001":"5747","8003":"901a","8005":"7ea7","8054":"9519","8102":"7a7a","8109":"53e3","8111":"8f83","8131":"7ec4","8154":"94fe","8179":"8d77","8239":"5148","8272":"62a4","8282":"5171","8303":"547d","8425":"54cd","8651":"5929","8840":"6da6","8861":"4ec0","8865":"56de","8868":"7259","8981":"4e1a","9000":"708e","9001":"57ce","9002":"4e0d","9009":"7ae0","9020":"7a81","9053":"897f","9152":"8fc7","9176":"961f","9178":"8bef","9488":"8df5","9500":"9762","9519":"6c11","9632":"9650","9633":"5e08","9634":"7ea2","9636":"80c6","9644":"62a5","9645":"674e","9650":"96c5","9662":"5ba2","9664":"95ed","9669":"6ca1","9694":"5341","9700":"5934","9752":"97f3","9759":"751f","9762":"7684","9769":"7eaa","9875":"670d","9879":"518d","9884":"9000","9886":"7231","9891":"52a9","9898":"900f","9996":"7247","5fb7":"4e00","810f":"4e07","4fdd":"4e09","800c":"4e0a","4e73":"4e0b","6bb5":"4e0e","5e02":"4e13","5f80":"4e16","51b7":"4e24","836f":"4e25","53e3":"4e2a","5c31":"4e2d","53f6":"4e3a","654f":"4e3b","6c28":"4e49","63a5":"4e4b","4ed6":"4e50","548c":"4e59","53c2":"4e5f","4e0d":"4e60","80a0":"4e73","4efb":"4e86","4e8c":"4e88","8bd5":"4e89","82f1":"4e8c","7fa4":"4e8e","540e":"4e94","552e":"4e9a","73b0":"4ea4","540d":"4ea7","51c6":"4eba","64ad":"4ece","81ea":"4ed6","4e25":"4ed8","675f":"4ee3","53f7":"4ee4","5f0f":"4ee5","7b26":"4eec","884c":"4ef6","76ae":"4efb","56fa":"4efd","53ea":"4f01","7f3a":"4f17","764c":"4f18","793a":"4f1a","8bc1":"4f20","88c2":"4f24","8f6f":"4f46","65b9":"4f4d","4e88":"4f4f","6db2":"4f53","5df2":"4f55","8ba9":"4f59","80a2":"4f5c","996e":"4f7f","8fd0":"4f8b","54cd":"4f9b","80bf":"4f9d","75be":"4fa7","88c5":"4fdd","4e13":"4fe1","67e5":"4fee","751f":"501f","677f":"503a","533b":"503c","90a3":"504f","4f1a":"505a","738b":"505c","7b97":"50a8","56fe":"50cf","5ba2":"513f","5de5":"5143","897f":"5145","86cb":"5149","91cd":"514b","7d20":"514d","8d77":"5165","503a":"5168","6c14":"516c","819c":"5173","6d3b":"5174","5e74":"5176","4e09":"517b","5bdf":"5185","590d":"5199","7ed3":"519b","70b9":"519c","90fd":"51b3","5c71":"51b5","7c92":"51b7","65ad":"51c6","6bd4":"51cf","8fbe":"51dd","7acb":"51e0","7ef4":"51fa","6ce2":"51fb","7ed9":"51fd","597d":"5207","671f":"5212","8d23":"5217","4f4e":"5219","8bca":"521b","8fc7":"521d","5b54":"5224","5fd7":"522b","795e":"5230","793e":"5236","547d":"5242","7a76":"524d","6bdb":"529b","989d":"529e","8d39":"52a0","822a":"52a1","901f":"52a8","6d41":"52b3","5c3f":"5305","575a":"5316","9a6c":"5317","4f18":"533a","89c1":"533b","5f3a":"5347","65cb":"534a","7eed":"534e","6e90":"5355","56f4":"5357","8bad":"536b","8fd9":"5370","653f":"5371","5e72":"5373","91ca":"5386","653e":"539f","817a":"53bb","4e14":"53c2","524d":"53c8","54ea":"53cc","7ebf":"53cd","683c":"53d6","8bc4":"53d7","7f29":"53d8","7d22":"53d9","53d1":"53e4","5c81":"53e5","53f2":"53ea","56e2":"53ef","8eab":"53f0","6b7b":"53f2","706d":"53f6","5e7c":"53f8","80b2":"5404","63a7":"540c","5b9e":"540d","53cd":"540e","5f62":"5411","8b66":"5426","673a":"542b","8f74":"5438","5c3a":"544a","628a":"5458","4e2d":"5468","6a21":"547c","573a":"548c","7f51":"54ea","4fee":"552e","52bf":"5546","4e0e":"5584","5f84":"56db","6fc0":"56e0","4f59":"56e2","72ec":"56fa","75ab":"56fd","955c":"56fe","4f5c":"5706","5f8b":"571f","51e0":"5728","5b8b":"5730","5bb6":"573a","4e86":"5740","58f0":"574f","706b":"5757","4e9a":"578b","6d4e":"57df","76d8":"57fa","7a0e":"585e","8f66":"586b","6b65":"589e","4efd":"58eb","80f8":"5904","586b":"5907","6cfd":"590d","786c":"5916","6ca1":"591a","4f24":"591f","4f30":"5927","80c3":"592e","51fa":"5931","80fd":"5973","7ad9":"597d","80ce":"5982","8bf4":"59cb","8ba1":"59d4","515a":"5b50","5c04":"5b54","4f55":"5b66","4fa7":"5b83","53ef":"5b89","5e8a":"5b8b","5b57":"5b8c","8bfb":"5b9a","5f02":"5b9c","4ef6":"5b9e","5b89":"5ba1","6bd2":"5ba4","8bba":"5bab","7b56":"5bb3","4fbf":"5bb6","5b83":"5bb9","5e7f":"5bc6","76d1":"5bcc","5e38":"5bdf","59d4":"5c01","7ea7":"5c04","8ddd":"5c06","53ca":"5c0f","611f":"5c11","7eb3":"5c14","7b2c":"5c31","60a3":"5c3f","62c9":"5c42","62a5":"5c55","9a8c":"5c5e","5fc3":"5c81","6c7d":"5de5","4e9b":"5de6","987b":"5dee","62bd":"5df1","7c73":"5df2","963b":"5df4","51b2":"5e01","672f":"5e02","4e0b":"5e03","51cf":"5e26","80a1":"5e38","901a":"5e72","4e2a":"5e73","529e":"5e74","878d":"5e7c","83b7":"5e8a","7b7e":"5e8f","660e":"5e93","76ee":"5e94","4f8b":"5e95","8f7d":"5e9c","53d7":"5ea6","89e6":"5eb7","5bb9":"5ef6","547c":"5efa","679c":"5f00","5dee":"5f02","4e89":"5f0f","7ea2":"5f15","5feb":"5f3a","7edd":"5f53","65c5":"5f55","7ec7":"5f71","4ef7":"5f80","786e":"5f81","4e48":"5f84","94f6":"5f88","7a33":"5f8b","5b58":"5f97","808c":"5faa","5bcc":"5fae","754c":"5fc3","4e92":"5fc5","8bbe":"5fd7","7b51":"5feb","866b":"5ff5","7aef":"6001","5f20":"601d","7a81":"6025","51fb":"6027","7efc":"606f","533a":"60a3","5de6":"60f3","4ed8":"610f","827a":"611f","6e38":"6162","73af":"6216","4fe1":"6218","52a9":"6237","8c03":"623f","91cf":"624b","7a7a":"624d","51b3":"6267","5c0f":"6269","8db3":"6279","5c5e":"6280","77e5":"6297","5f00":"6298","5c01":"62bd","5ff5":"62c5","80ba":"62c9","5e08":"62e9","79cd":"62ec","5ea6":"6301","5f97":"6307","8d2d":"6309","949f":"635f","663e":"6362","8be5":"636e","80de":"6392","77f3":"63a7","606f":"63aa","516c":"63cf","4e34":"63d0","5c55":"64ad","78c1":"64cd","4e94":"652f","7edf":"6536","95ee":"6539","9aa8":"653f","753b":"6545","4f7f":"6548","8a00":"6551","6b21":"6559","900f":"6563","591f":"6570","952e":"6574","7b54":"6587","8f6c":"6597","8fde":"65ad","503c":"65af","8ba4":"65b0","505c":"65b9","95e8":"65bd","8bed":"65c5","529b":"65cb","957f":"65cf","7eaa":"65e0","571f":"65e5","5c06":"65e9","65cf":"65f6","5e8f":"660e","601d":"6613","81f4":"6620","7ea4":"662f","70ed":"663e","961f":"666e","8ff0":"666f","4e5f":"66f4","4ee5":"6700","8fdb":"6708","79bb":"6709","5b50":"672a","7ba1":"672c","53d8":"672f","82e5":"673a","65f6":"6742","6d77":"6743","62a4":"6746","672a":"6750","534a":"6761","5e93":"6765","8f7b":"677f","4ee4":"6784","77db":"6790","5e76":"679c","534e":"67d0","4e8b":"67d3","63cf":"67e5","4eea":"6807","517b":"6838","8c61":"6839","52a0":"683c","5bf9":"6863","8d27":"68c0","91d1":"6977","964d":"6a21","8f91":"6b21","51fd":"6b63","65af":"6b64","6ee1":"6b65","670d":"6b7b","8bc6":"6bb5","5efa":"6bcd","89d2":"6bcf","907f":"6bd2","6e05":"6bd4","6df1":"6bdb","521d":"6c14","56fd":"6c27","57ce":"6c28","8bdd":"6c34","592e":"6c42","75c7":"6c7d","63d0":"6cb9","578b":"6ce8","4e00":"6cfd","5e01":"6d3b","624d":"6d41","66f2":"6d4b","591a":"6d4e","513f":"6d53","62ec":"6d77","8bcd":"6d88","52a8":"6db2","89c2":"6df1","77ed":"6df7","5b9c":"6e29","538b":"6e38","8bb8":"6e7f","67d0":"6e90","542b":"6eb6","4e59":"6ed1","5f53":"6ee1","8fb9":"706b","610f":"706f","7c7b":"70ed","501f":"7136","63aa":"7167","53f8":"71c3","8d85":"7269","652f":"72b6","76f4":"7387","4eff":"738b","5bc6":"73af","4f01":"73b0","7ecf":"7406","4eba":"7531","4f60":"7533","666f":"7535","8d8a":"7537","8f93":"753b","6e7f":"754c","4eec":"7565","5ba4":"7597","7f16":"75ab","770b":"75be","5bb3":"75c5","4ee3":"75c7","635f":"75db","8fdc":"7624","5faa":"764c","6cd5":"76ae","627f":"76ca","8fd1":"76d1","57df":"76d8","5b9a":"76f4","6e29":"76f8","6c34":"76fe","7ec4":"770b","4e50":"773c","53bb":"7740","75db":"77db","8d44":"77e5","544a":"77ed","89c6":"77f3","6ed1":"7801","771f":"7814","4f20":"7834","514d":"7840","83cc":"786e","8bef":"78b1","5e94":"78c1","5e03":"7968","8bb0":"79bb","534f":"79cd","4e3a":"79d1","8d22":"79ef","7cd6":"79f0","4e8e":"79fb","5e9c":"7a0b","592a":"7a0e","5e26":"7a33","6cb9":"7a76","56db":"7acb","4e4b":"7ad9","62e9":"7aef","57fa":"7b26","7cfb":"7b2c","63a8":"7b49","73ed":"7b51","8d26":"7b54","968f":"7b56","5c42":"7b7e","504f":"7b80","809d":"7b97","4f9b":"7ba1","79fb":"7c92","5df1":"7cbe","66f4":"7cd6","6b3e":"7cfb","519b":"7d22","7ec8":"7d27","672c":"7ea4","91cc":"7ea6","5bab":"7ebf","80be":"7ec6","518d":"7ec7","7b80":"7ec8","4e3b":"7ecf","8fd8":"7ed9","5df4":"7edc","7f8e":"7edd","4e16":"7edf","514b":"7eed","53e4":"7ef4","7f6e":"7efc","4e66":"7f16","51b5":"7f29","6cbb":"7f3a","5f81":"7f51","90e8":"7f6e","8d70":"7fa4","52a1":"8001","5f39":"8003","6b64":"800c","539f":"804c","6bcf":"8054","80c6":"808c","6d4b":"809d","97f3":"80a0","88ab":"80a1","5ef6":"80a2","76ca":"80be","4e24":"80bf","6d88":"80c3","50cf":"80f8","4f4f":"8102","4e70":"8109","6b62":"8111","4f4d":"8131","4ea4":"8154","5b8c":"8179","843d":"817a","54c1":"819c","624b":"81ea","56de":"81f3","6c42":"81f4","914d":"822a","9ec4":"8239","95f4":"826f","6bcd":"827a","64cd":"8282","96f6":"82b1","65e9":"82e5","8d28":"82f1","6b63":"836f","52b3":"83b7","89e3":"83cc","7d27":"8425","5c14":"843d","91c7":"8651","59cb":"86cb","8d1f":"878d","8bae":"8840","65e5":"884c","7ea6":"8861","94c1":"8865","585e":"88c2","81f3":"88c5","589e":"8981","5f55":"89c1","987a":"89c4","89c4":"89c6","6c11":"89c9","78b1":"89d2","5e73":"89e3","79d1":"89e6","4f46":"8a00","79ef":"8ba1","5eb7":"8ba4","4e07":"8ba9","522b":"8bad","72b6":"8bae","4f53":"8bb0","6eb6":"8bbe","529f":"8bc1","5fc5":"8bc4","89c9":"8bc6","666e":"8bcd","62c5":"8bdd","96c6":"8be5","57f9":"8bf4","98df":"8bf7","65b0":"8bfb","804c":"8bfe","603b":"8d27","8f6e":"8d2d","51dd":"8d39","7b49":"8d44","5ba1":"8d70","521b":"8d85","9ad8":"8d8a","773c":"8db3","76f8":"8ddd","5f71":"8def","4f9d":"8eab","56e0":"8f66","8bf7":"8f6c","8df5":"8f6e","68c0":"8f6f","540c":"8f74","4e0a":"8f7b","623f":"8f7d","60f3":"8f91","5e95":"8fb9","8fdd":"8fbe","65bd":"8fd0","53cc":"8fd1","4f17":"8fd8","4e1a":"8fd9","4e1c":"8fdb","5f88":"8fdc","96be":"8fdd","82b1":"8fde","674e":"8ff0","75c5":"9001","53e5":"9002","4e49":"9009","574f":"901f","7ec6":"9020","536b":"9053","6d53":"90a3","706f":"90e8","98ce":"90fd","969c":"914d","79f0":"9176","76fe":"9178","7ee7":"91c7","5bfc":"91ca","53d9":"91cc","53f3":"91cd","53c8":"91cf","8def":"91d1","7ae0":"94c1","96c5":"94f6","6da6":"9500","505a":"952e","519c":"955c","8bfe":"957f","4fc3":"95e8","708e":"95ee","7edc":"95f4","5f15":"9633","5b66":"9634","822c":"9636","6df7":"963b","5c11":"9644","4ec0":"9645","53f0":"9664","5c40":"9669","636e":"968f","4e60":"9694","71c3":"969c","7cbe":"96be","50a8":"96c6","5fae":"96f6","60c5":"9700","4ea7":"9752","826f":"9759","7a0b":"975e","662f":"9875","6c27":"987a","4ece":"987b","6ce8":"9884","4ecb":"9898","9ed1":"98ce","767d":"9996","8f83":"9a8c","58eb":"9ec4","65e0":"9ed1","975e":"5668","53d6":"5177","95ed":"73ed","94fe":"80ba","67d3":"80de"},"https://fe-static-yuketang.yuketang.cn/fe_font/product/exam_font_406141f644fa4418843e43aba5cc6ae5.ttf":{"5047":"7ea4","5065":"63cf","5143":"5404","5145":"652f","5148":"7403","5149":"4e2a","5165":"8bf4","5168":"81f4","5171":"88c2","5173":"585e","5174":"8bbe","5176":"9009","5177":"7f8e","5185":"6b65","5199":"6746","5206":"67e5","5207":"7f29","5212":"5206","5217":"4e13","5219":"7231","5224":"673a","5229":"8c61","5230":"4e48","5236":"91cd","5242":"53d1","5305":"8bae","5316":"89c2","5317":"666f","5341":"8d22","5347":"6db2","5355":"793e","5357":"6253","5361":"5bfc","5370":"9886","5371":"8fbe","5373":"5b8b","5386":"504f","5404":"5929","5408":"6cfd","5411":"666e","5426":"5c31","5438":"8bfb","5458":"540c","5468":"6211","5546":"6d88","5584":"975e","5668":"4eec","5706":"5eb7","5728":"5438","5730":"8ba4","5740":"65bd","5747":"4f7f","5757":"53f3","5883":"671f","5904":"5f53","5907":"52a1","5916":"653f","5927":"5b66","5929":"6309","5931":"826f","5934":"6551","5973":"800c","5982":"5b9c","6001":"65c5","6025":"5f39","6027":"6d41","6162":"5f84","6210":"9875","6211":"6c34","6216":"6e05","6218":"50cf","6237":"521d","6240":"6539","6253":"80c6","6258":"7968","6267":"519c","6269":"53d9","6279":"5faa","6280":"6563","6295":"53bb","6297":"9645","6298":"7247","6301":"501f","6307":"7a0b","6309":"5c3f","6362":"95ee","6392":"9ed1","6536":"519b","6539":"6d4e","6545":"6210","6548":"75be","6551":"8154","6559":"4f20","6563":"4f5c","6570":"8bed","6574":"8f6e","6587":"4e1c","6597":"5f8b","6599":"8bb8","6613":"5c11","6620":"4e0d","6700":"5224","6708":"7f16","6709":"8f74","6742":"8840","6743":"6cbb","6746":"96c5","6750":"4fbf","6761":"987b","6765":"795e","6781":"8005","6784":"8111","6790":"5883","6807":"5f15","6821":"8865","6837":"6863","6838":"5934","6839":"8651","6848":"51dd","6863":"4f4d","6977":"8d85","6982":"6750","7136":"533a","7167":"822a","7231":"89d2","7247":"6298","7259":"76fe","7269":"6ca1","7279":"5931","7387":"8eab","7403":"8131","7406":"6027","7528":"7ebf","7531":"534a","7532":"654f","7533":"5168","7535":"4ea4","7537":"4f30","7559":"91cc","7565":"8f66","7597":"79cd","7624":"7b56","7684":"804c","7740":"534e","7801":"5b8c","7814":"7b26","7834":"7597","7840":"4e73","7968":"539f","8001":"4e2d","8003":"7b49","8005":"5065","8054":"83b7","8102":"6cd5","8109":"8def","8111":"773c","8131":"9519","8154":"82e5","8179":"89c1","8239":"6362","8272":"7532","8282":"4e07","8303":"8861","8425":"63aa","8651":"7136","8840":"6279","8861":"7b7e","8865":"4e34","8868":"591a","8981":"900f","9000":"8ff0","9001":"7ad9","9002":"575a","9009":"63a7","9020":"90a3","9053":"878d","9152":"610f","9176":"4e59","9178":"674e","9488":"597d","9500":"72ec","9519":"67d3","9632":"5e9c","9633":"6b7b","9634":"5165","9636":"7cbe","9644":"884c","9645":"65b0","9650":"9178","9662":"4e94","9664":"5e38","9669":"53c8","9694":"8a00","9700":"4eff","9752":"75ab","9759":"7c92","9762":"5feb","9769":"5df1","9875":"514d","9879":"5584","9884":"81ea","9886":"8272","9891":"75c7","9898":"6b21","9996":"5f80","519c":"4e00","4ee4":"4e09","897f":"4e0a","7c7b":"4e0b","653f":"4e0e","5e7c":"4e14","7cd6":"4e16","6ce2":"4e1a","6b65":"4e24","8f6f":"4e25","810f":"4e3a","77db":"4e3b","674e":"4e49","505a":"4e4b","4eea":"4e50","6bb5":"4e5f","64cd":"4e60","4e59":"4e66","6fc0":"4e70","5df1":"4e86","8f6e":"4e88","4e73":"4e89","50cf":"4e8b","59d4":"4e8c","5c42":"4e8e","7ed3":"4e92","5f88":"4e9a","809d":"4e9b","827a":"4ea7","5c14":"4eba","51dd":"4ec0","606f":"4ecb","51cf":"4ece","75be":"4ed6","5e72":"4ed8","5e26":"4ee3","7b2c":"4ee4","501f":"4ee5","8d28":"4eea","53e4":"4ef6","7b51":"4ef7","57f9":"4efb","94c1":"4efd","706b":"4f01","7f8e":"4f17","533b":"4f18","4f7f":"4f1a","7a76":"4f24","56e0":"4f46","610f":"4f4e","795e":"4f4f","89c4":"4f53","5b89":"4f55","4e0e":"4f59","77e5":"4f60","70ed":"4f8b","8bc6":"4f9b","8f83":"4f9d","79d1":"4fa7","4f17":"4fc3","5faa":"4fdd","5f0f":"4fe1","94fe":"4fee","4e5f":"503a","5e03":"503c","518d":"5047","738b":"505a","6b62":"505c","51b2":"50a8","4ed8":"513f","5ba1":"5143","601d":"5145","636e":"5148","65cf":"5149","7b56":"514b","91cf":"515a","5ea6":"516c","7c92":"5171","8ba1":"5173","4ee5":"5174","878d":"5176","65b0":"517b","4f55":"5185","8fd8":"518d","4f18":"5199","5dee":"51b2","51b3":"51b3","65af":"51b5","5f3a":"51b7","786e":"51c6","4e8c":"51cf","4e09":"51e0","80f8":"51fa","5c0f":"51fb","5b9a":"51fd","94f6":"5207","5df2":"5212","81ea":"5217","89d2":"5219","975e":"521b","5f62":"5229","7b26":"522b","4fc3":"5230","76f4":"5236","5b66":"5242","89c1":"524d","6bd4":"529b","4e2a":"529e","53ea":"529f","89c9":"52a0","8b66":"52a8","7a33":"52a9","90fd":"52b3","706d":"52bf","53f2":"5305","8ff0":"5316","8f93":"5317","7f29":"533b","8bef":"5341","5b9c":"5347","4f01":"534f","753b":"5355","5b8c":"5357","7efc":"5361","80c6":"536b","575a":"5370","7a0e":"5371","4e13":"5373","53d9":"5386","5bb9":"538b","6cfd":"53c2","76d1":"53ca","6b64":"53cc","91ca":"53cd","95ed":"53d6","8fd9":"53d7","80a2":"53d8","5e9c":"53e3","4e3b":"53e4","505c":"53e5","86cb":"53ea","5bfc":"53ef","536b":"53f0","4f60":"53f2","4fbf":"53f6","708e":"53f7","987a":"53f8","8fb9":"5408","5c71":"540d","62bd":"540e","8bca":"5411","767d":"5426","6d4e":"542b","6d77":"544a","53d6":"5458","8f91":"5468","6da6":"547c","5bf9":"547d","4ef7":"548c","95e8":"54c1","5e76":"54cd","65b9":"54ea","7ba1":"552e","573a":"5546","5b50":"56db","6c14":"56de","53f3":"56e0","8d26":"56e2","67e5":"56f4","4e3a":"56fa","4fee":"56fd","67d0":"56fe","8fdc":"5706","5ba4":"571f","7cbe":"5728","4e50":"5730","52a9":"573a","624d":"5740","7ecf":"5747","4e88":"574f","901a":"5757","6d88":"578b","5c55":"57ce","5f8b":"57df","539f":"57f9","8d85":"57fa","75db":"586b","65e9":"589e","666f":"58eb","529e":"58f0","82e5":"5904","544a":"5907","7f51":"590d","624b":"5916","611f":"591f","8f6c":"5927","96c6":"592a","5e93":"592e","52bf":"5973","79f0":"5982","786c":"59cb","4e34":"59d4","673a":"5b50","6cd5":"5b54","4e14":"5b57","5e01":"5b58","5b57":"5b83","8ba9":"5b89","503c":"5b9a","548c":"5b9e","540d":"5ba1","83b7":"5ba2","8def":"5ba4","8fd0":"5bab","8d27":"5bb3","522b":"5bb6","4e9b":"5bb9","5b83":"5bc6","7ea7":"5bcc","52b3":"5bdf","5f97":"5bf9","53ca":"5c01","652f":"5c04","623f":"5c06","5e8f":"5c0f","81f4":"5c14","4ea4":"5c3a","4e8e":"5c40","57fa":"5c42","80c3":"5c55","5c04":"5c5e","949f":"5c71","8fc7":"5c81","793e":"5de5","60a3":"5de6","62e9":"5dee","62c5":"5df2","7ec4":"5df4","5bb6":"5e01","884c":"5e02","82b1":"5e03","900f":"5e08","7aef":"5e26","5bab":"5e72","80de":"5e73","58eb":"5e74","8bf4":"5e76","89e3":"5e7c","6df1":"5e7f","7ec8":"5e8a","6d4b":"5e8f","53c2":"5e93","6bdb":"5e94","6c7d":"5e95","63d0":"5ea6","53f0":"5ef6","8d44":"5efa","65ad":"5f00","8bdd":"5f02","4e2d":"5f0f","754c":"5f20","54cd":"5f3a","53c8":"5f55","671f":"5f62","76ee":"5f71","4e0a":"5f81","907f":"5f88","5f71":"5f97","8f66":"5fae","6b3e":"5fb7","6cbb":"5fc3","534a":"5fc5","4fa7":"5fd7","8ba4":"5ff5","534e":"6001","53d7":"601d","89e6":"6025","79ef":"603b","5f55":"606f","83cc":"60a3","504f":"60c5","77f3":"60f3","4ea7":"611f","7ea2":"6162","60c5":"6216","4f59":"6218","7a81":"6237","6db2":"623f","91d1":"6240","8bed":"624b","78b1":"624d","7a7a":"6258","65f6":"6267","9ed1":"6269","5ff5":"627f","5eb7":"6280","5e02":"628a","4eff":"6295","4fe1":"6297","79cd":"62a4","542b":"62a5","56fa":"62bd","8bfe":"62c5","5efa":"62c9","6bcd":"62e9","75c7":"62ec","4e25":"6301","67d3":"6307","4f46":"635f","4ed6":"636e","547c":"6392","751f":"63a5","4e48":"63a8","68c0":"63d0","547d":"64ad","516c":"64cd","7f3a":"6536","660e":"653e","4e66":"6545","914d":"6548","4f1a":"6559","6cb9":"6570","51b5":"6574","5e8a":"6587","826f":"6597","7d22":"6599","89c6":"65ad","79bb":"65af","5df4":"65b9","955c":"65cb","5b9e":"65cf","5f80":"65e0","63cf":"65e5","571f":"65e9","8d23":"65f6","683c":"660e","76ae":"6613","6c28":"6620","90a3":"662f","521b":"663e","964d":"66f2","4e49":"66f4","7ae0":"6700","5c01":"6708","8bcd":"6709","6b21":"670d","80bf":"672a","5e94":"672c","7b7e":"672f","9a8c":"6742","4eba":"6743","53ef":"675f","538b":"6761","95f4":"6765","804c":"677f","6d3b":"6781","63aa":"6784","5f81":"6790","8bb8":"679c","513f":"67d0","503a":"6807","5f20":"6821","4e4b":"6837","73b0":"6838","7eaa":"6839","8bad":"683c","7ed9":"6848","6ed1":"68c0","64ad":"6977","662f":"6982","5f15":"6a21","822a":"6b3e","56de":"6b62","76f8":"6b63","8c61":"6b64","4f9d":"6bb5","7edd":"6bcd","6b7b":"6bcf","961f":"6bd2","57ce":"6bd4","770b":"6bdb","71c3":"6c11","98df":"6c14","53f8":"6c27","4ec0":"6c28","52a8":"6c42","57df":"6c7d","514d":"6cb9","4e07":"6ce2","8df5":"6ce8","666e":"6d3b","8c03":"6d4b","996e":"6d53","521d":"6d77","5c11":"6da6","963b":"6df1","533a":"6df7","5fd7":"6e29","8d8a":"6e38","7edf":"6e7f","957f":"6e90","53e5":"6eb6","8bfb":"6ed1","7ea4":"6ee1","7edc":"6fc0","6ce8":"706b","578b":"706d","7ee7":"706f","5e73":"708e","8d39":"70b9","706f":"70ed","969c":"7167","5c06":"71c3","72ec":"7259","4e86":"7269","6d41":"7279","4f9b":"72b6","4ee3":"7387","4e60":"738b","7d27":"73af","6e05":"73b0","8fde":"7406","95ee":"751f","4e89":"7528","98ce":"7531","9aa8":"7533","529b":"7535","4f24":"7537","88c5":"753b","7eed":"754c","6e7f":"7559","88ab":"7565","53cc":"75c5","51e0":"75db","5bc6":"7624","670d":"764c","592e":"767d","968f":"7684","59cb":"76ae","591a":"76ca","7b49":"76d1","628a":"76d8","675f":"76ee","4ecb":"76f4","5c3a":"76f8","654f":"770b","5bcc":"771f","96f6":"7740","771f":"77db","586b":"77e5","96c5":"77ed","4f5c":"77f3","4f30":"7801","677f":"7814","88c2":"7834","53f6":"7840","96be":"786c","80a1":"786e","589e":"78b1","8ddd":"78c1","663e":"793a","901f":"79bb","4e92":"79d1","653e":"79ef","4e94":"79f0","97f3":"79fb","5e7f":"7a0e","866b":"7a33","8d2d":"7a76","6d53":"7a7a","8f7b":"7a81","5fc5":"7acb","62ec":"7ae0","73af":"7aef","4f53":"7b2c","7a0b":"7b51","5f00":"7b54","52a1":"7b80","9ad8":"7b97","8bae":"7ba1","76d8":"7c73","5feb":"7c7b","4efb":"7cd6","4f8b":"7cfb","519b":"7d20","590d":"7d22","62a4":"7d27","7c73":"7ea2","843d":"7ea6","54c1":"7ea7","793a":"7eaa","4e1c":"7eb3","524d":"7ec4","51fb":"7ec6","6e29":"7ec7","4ece":"7ec8","952e":"7ecf","82f1":"7ed3","5fc3":"7ed9","514b":"7edc","540c":"7edd","9a6c":"7edf","5c5e":"7ee7","8f7d":"7eed","764c":"7ef4","66f2":"7efc","585e":"7f3a","5e95":"7f51","53cd":"7f6e","53bb":"7fa4","8fdb":"8001","73ed":"8003","51fd":"8054","72b6":"808c","5e38":"809d","534f":"80a0","7b97":"80a1","6eb6":"80a2","80ba":"80b2","6e38":"80be","7f16":"80bf","7acb":"80c3","65e5":"80ce","819c":"80f8","8bbe":"80fd","603b":"8102","52a0":"8109","65e0":"810f","989d":"8179","5c31":"817a","7b54":"819c","6c42":"81f3","672c":"822c","836f":"8239","51c6":"827a","7ad9":"8282","8fbe":"82b1","65cb":"82f1","817a":"8303","517b":"836f","8bd5":"83cc","591f":"8425","6c27":"843d","8f74":"866b","4eec":"86cb","5bdf":"8868","76fe":"88ab","81f3":"88c5","62c9":"897f","552e":"8981","7cfb":"89c4","4e00":"89c6","8db3":"89c9","89c2":"89e3","529f":"89e6","8fdd":"8b66","8a00":"8ba1","63a5":"8ba9","5b54":"8bad","5de6":"8bb0","91c7":"8bba","6c34":"8bc1","7ea6":"8bc4","4e16":"8bc6","91cd":"8bca","5f84":"8bcd","50a8":"8bd5","76ca":"8bdd","4e24":"8be5","56fe":"8bef","7f6e":"8bf7","56f4":"8bfe","5e74":"8c03","5b58":"8d1f","6ca1":"8d23","8eab":"8d26","5c40":"8d27","4e9a":"8d28","515a":"8d2d","75c5":"8d39","65bd":"8d44","53d1":"8d70","63a7":"8d77","808c":"8d8a","90e8":"8db3","80fd":"8ddd","6b63":"8df5","5ef6":"8f6c","800c":"8f6f","8be5":"8f7b","627f":"8f7d","62a5":"8f83","54ea":"8f91","7ec7":"8f93","7eb3":"8fb9","56e2":"8fc7","56fd":"8fd0","8d22":"8fd1","5e08":"8fd8","4f20":"8fd9","679c":"8fdb","9ec4":"8fdc","4e0b":"8fdd","8bc1":"8fde","79fb":"9000","8bf7":"9001","5c3f":"9002","75ab":"901a","5f02":"901f","6bd2":"9020","4f4d":"9053","8bba":"907f","7ec6":"90e8","7ebf":"90fd","80ce":"914d","77ed":"9152","5bb3":"9176","51fa":"91c7","63a8":"91ca","773c":"91cf","53e3":"91d1","51b7":"9488","592a":"949f","8d77":"94c1","78c1":"94f6","56db":"94fe","6df7":"9500","80be":"952e","4ef6":"955c","80a0":"957f","7b80":"95e8","60f3":"95ed","91cc":"95f4","6a21":"961f","58f0":"9632","5f53":"9633","574f":"9634","53f7":"9636","987b":"963b","5fae":"9644","8fd1":"964d","540e":"9650","6c11":"9662","7fa4":"9664","6e90":"9669","8d70":"968f","8bb0":"9694","53d8":"969c","6bcf":"96be","5c81":"96c6","597d":"96f6","5ba2":"9700","5b8b":"9752","8d1f":"9759","6ee1":"9762","672a":"9769","4fdd":"97f3","5f39":"9879","5fb7":"987a","4e0d":"9884","822c":"9891","4f4f":"9898","8bc4":"989d","5de5":"98ce","4e70":"98df","4efd":"996e","635f":"9996","65c5":"9a6c","672f":"9a8c","4e1a":"9aa8","4e8b":"9ad8","66f4":"9ec4","4f4e":"5668","80b2":"5177","70b9":"73ed","7d20":"80ba","7ef4":"80de"},"https://fe-static-yuketang.yuketang.cn/fe_font/product/exam_font_90fd3dccda9f4416b105ac4cde467cac.ttf":{"5047":"624b","5065":"4e34","5143":"7b54","5145":"964d","5148":"9000","5149":"80a0","5165":"9886","5168":"5728","5171":"5929","5173":"969c","5174":"4e70","5176":"654f","5177":"5065","5185":"529b","5199":"809d","5206":"5faa","5207":"4e25","5212":"7f16","5217":"7f8e","5219":"8f6c","5224":"5fc3","5229":"8bc6","5230":"53d7","5236":"5219","5242":"6297","5305":"751f","5316":"5305","5317":"6267","5341":"548c","5347":"5ef6","5355":"5bcc","5357":"4eff","5361":"6742","5370":"91d1","5371":"4fe1","5373":"5c14","5386":"866b","5404":"8ba1","5408":"4fee","5411":"8272","5426":"8bcd","5438":"6e38","5458":"7968","5468":"4e94","5546":"7edd","5584":"5468","5668":"5bdf","5706":"4ed8","5728":"597d","5730":"90a3","5740":"5e7f","5747":"6ce8","5757":"907f","5883":"5047","5904":"5f62","5907":"800c","5916":"53e5","5927":"53bb","5929":"8303","5931":"8be5","5934":"611f","5973":"7ec4","5982":"56f4","6001":"7834","6025":"4e2a","6027":"5b54","6162":"88c2","6210":"7b2c","6211":"76fe","6216":"9500","6218":"5371","6237":"80fd","6240":"80ba","6253":"5165","6258":"8d27","6267":"96f6","6269":"5c5e","6279":"52a8","6280":"8f7d","6295":"5b9c","6297":"75db","6298":"76f4","6301":"8bdd","6307":"7d20","6309":"53f7","6362":"4eba","6392":"65b9","6536":"88ab","6539":"8d23","6545":"9636","6548":"65ad","6551":"4e09","6559":"80be","6563":"5706","6570":"4e73","6574":"4ee4","6587":"517b","6597":"81f4","6599":"5f53","6613":"5904","6620":"8bef","6700":"961f","6708":"8840","6709":"5230","6742":"586b","6743":"4e0e","6746":"6570","6750":"82e5","6761":"65af","6765":"738b","6781":"5b57","6784":"9650","6790":"56fa","6807":"5e8a","6821":"5236","6837":"8fdd","6838":"878d","6839":"601d","6848":"5148","6863":"79d1","6977":"540c","6982":"624d","7136":"7624","7167":"9664","7231":"6790","7247":"4f60","7259":"4f4e","7269":"6982","7279":"89c6","7387":"7403","7403":"6c11","7406":"503c","7528":"58eb","7531":"7eaa","7532":"8d44","7533":"6ed1","7535":"8131","7537":"52b3","7559":"6b3e","7565":"7ba1","7597":"4e8c","7624":"996e","7684":"58f0","7740":"80de","7801":"8651","7814":"5bc6","7834":"5747","7840":"5de6","7968":"6cd5","8001":"5177","8003":"4e4b","8005":"5f00","8054":"68c0","8102":"53f3","8109":"987a","8111":"4f18","8131":"56e0","8154":"9519","8179":"65bd","8239":"5e94","8272":"4ea4","8282":"53d1","8303":"6613","8425":"8d39","8651":"6ce2","8840":"65e0","8861":"706f","8865":"540e","8868":"6a21","8981":"6548","9000":"6c34","9001":"5fae","9002":"8fb9","9009":"4e8b","9020":"4e48","9053":"7d22","9152":"4e1c","9176":"6784","9178":"9645","9488":"808c","9500":"80bf","9519":"53f6","9632":"5f02","9633":"8d26","9634":"4e50","9636":"8c61","9644":"9662","9645":"7edf","9650":"8f6f","9662":"4f55","9664":"5f88","9669":"7ed3","9694":"6750","9700":"63a5","9752":"5168","9759":"7a0e","9762":"8ff0","9769":"7387","9875":"5176","9879":"7a81","9884":"901a","9886":"94f6","9891":"66f2","9898":"90fd","9996":"5df4","51cf":"4e00","5b58":"4e07","89c2":"4e0a","5f15":"4e0b","52a8":"4e0d","8f7b":"4e13","540e":"4e14","8fdc":"4e16","7a33":"4e1a","4f9d":"4e24","8f74":"4e2d","72b6":"4e3a","56e2":"4e3b","5e73":"4e49","7a7a":"4e59","80be":"4e5f","8ba9":"4e60","8bcd":"4e66","5c5e":"4e86","5c40":"4e88","5e03":"4e89","6fc0":"4e8e","5e95":"4e92","7ec7":"4e9a","5e02":"4e9b","6da6":"4ea7","514d":"4ec0","4ee4":"4ecb","987b":"4ece","6bcd":"4ed6","901f":"4ee3","4fdd":"4ee5","53f6":"4eea","5e26":"4eec","5fb7":"4ef6","672c":"4ef7","670d":"4efb","76d8":"4efd","6c11":"4f01","7b51":"4f17","4e07":"4f1a","606f":"4f20","708e":"4f24","51b5":"4f30","8fd0":"4f46","56fe":"4f4d","767d":"4f4f","67d0":"4f53","4f30":"4f59","538b":"4f5c","533a":"4f7f","88c5":"4f8b","673a":"4f9b","8d2d":"4f9d","8f6c":"4fa7","6d53":"4fbf","91d1":"4fc3","4fc3":"4fdd","66f2":"501f","521d":"503a","8bca":"504f","4f1a":"505a","5f0f":"505c","60c5":"50a8","76f4":"50cf","589e":"513f","6c34":"5143","4ec0":"5145","53ef":"5149","4e60":"514b","56db":"514d","6b65":"515a","4e25":"516c","975e":"5171","80b2":"5173","5f88":"5174","58eb":"5185","80a0":"518d","4e9b":"5199","5df1":"519b","6b64":"519c","8fd9":"51b2","901a":"51b3","5bcc":"51b5","57df":"51b7","677f":"51c6","9ec4":"51cf","952e":"51dd","7f51":"51e0","83cc":"51fa","7eaa":"51fb","89e6":"51fd","5c06":"5206","75ab":"5207","6d88":"5212","529b":"5217","957f":"521b","7edd":"521d","60a3":"5224","6cbb":"5229","4efb":"522b","79f0":"5242","7a0b":"524d","7f16":"529e","8d8a":"529f","786e":"52a0","51fb":"52a1","51fa":"52a9","5de6":"52bf","5e08":"5316","8fdb":"5317","65cb":"533a","653e":"533b","706f":"5341","4e0b":"5347","5c14":"534a","62a5":"534e","7c7b":"534f","764c":"5355","8bdd":"5357","8d85":"5361","8bfe":"536b","56fd":"5370","771f":"5373","8fd8":"5386","5e72":"538b","7d22":"539f","8fb9":"53c2","6c42":"53c8","674e":"53ca","51b3":"53cc","786c":"53cd","4eea":"53d6","6b7b":"53d8","77db":"53d9","7ea4":"53e3","878d":"53e4","8bba":"53ea","547d":"53ef","6a21":"53f0","79ef":"53f2","5efa":"53f8","4e48":"5404","706b":"5408","4e34":"540d","7fa4":"5411","5bab":"5426","4ecb":"542b","8f7d":"5438","89c9":"544a","624b":"5458","4f9b":"547c","5f20":"547d","6ce2":"54c1","4eba":"54cd","5b8c":"54ea","6cfd":"552e","4fbf":"5546","8f93":"5584","4e8e":"56db","62bd":"56de","529e":"56e2","8c03":"56fd","53d1":"56fe","522b":"571f","77f3":"5730","63aa":"573a","8f91":"5740","6b63":"574f","65bd":"5757","7acb":"575a","9a8c":"578b","7b49":"57ce","59d4":"57df","70b9":"57f9","4e0e":"57fa","817a":"585e","6e90":"5883","7ecf":"589e","72ec":"5907","8bae":"590d","82e5":"5916","7ef4":"591a","7a0e":"591f","505a":"5927","77ed":"592a","53c2":"592e","9a6c":"5931","80c3":"5934","57f9":"5973","7eed":"5982","52b3":"59cb","4e89":"59d4","8bad":"5b50","7ec8":"5b58","63a8":"5b66","5e76":"5b83","62c9":"5b89","4ef6":"5b8b","8f6e":"5b8c","76ae":"5b9a","534a":"5b9e","4e14":"5ba1","5f3a":"5ba2","503a":"5ba4","8b66":"5bab","627f":"5bb3","8ff0":"5bb6","8be5":"5bb9","8bef":"5bf9","5c11":"5bfc","53ea":"5c01","9ed1":"5c04","4f46":"5c06","809d":"5c0f","534f":"5c11","4fee":"5c31","866b":"5c3a","907f":"5c3f","4ee3":"5c40","95ed":"5c42","4e49":"5c55","54cd":"5c71","5b66":"5c81","7ed3":"5de5","6b62":"5dee","79bb":"5df1","51fd":"5df2","8db3":"5e01","5fc3":"5e02","7cd6":"5e03","6bb5":"5e08","4e73":"5e26","53cc":"5e38","57ce":"5e72","8df5":"5e73","652f":"5e74","5bb6":"5e76","624d":"5e7c","515a":"5e8f","58f0":"5e93","524d":"5e95","662f":"5e9c","5c3a":"5ea6","4f18":"5eb7","91cd":"5efa","65e9":"5f0f","75c5":"5f15","89e3":"5f20","586b":"5f39","7ee7":"5f3a","4e94":"5f55","6c7d":"5f71","7b2c":"5f80","52a9":"5f81","808c":"5f84","4f5c":"5f8b","64cd":"5f97","60f3":"5fb7","5f81":"5fc5","5bb9":"5fd7","996e":"5feb","53bb":"5ff5","5bf9":"6001","4e8b":"6025","4e1c":"6027","7edc":"603b","7efc":"606f","4f01":"60a3","82b1":"60c5","6b3e":"60f3","592e":"610f","53ca":"6162","5fae":"6210","7c73":"6211","5ba2":"6216","90a3":"6218","6d4b":"6237","4f55":"623f","591f":"6240","95f4":"6253","53e3":"6258","82f1":"6269","7cfb":"6279","900f":"627f","8bc4":"6280","521b":"628a","65f6":"6295","7b26":"6298","6bd2":"62a4","4ea7":"62a5","4e3b":"62bd","80ba":"62c5","843d":"62c9","666e":"62e9","96f6":"62ec","53f3":"6301","6bd4":"6307","89c4":"6309","59cb":"635f","8fbe":"6362","5b89":"636e","6e38":"6392","5b83":"63a7","5bfc":"63a8","4f8b":"63aa","53f7":"63cf","5e94":"63d0","623f":"64ad","6eb6":"64cd","4e00":"652f","94f6":"6536","4ea4":"6539","53f2":"653e","6db2":"653f","548c":"6545","80ce":"6551","8d22":"6559","5e9c":"6563","5f97":"6574","52a0":"6587","4e70":"6597","6c27":"6599","6cd5":"65b0","51c6":"65c5","8f83":"65cb","628a":"65cf","5de5":"65e5","8bc1":"65e9","585e":"65f6","989d":"660e","672f":"6620","793e":"662f","770b":"663e","4e92":"666e","751f":"666f","8bf4":"66f4","8d39":"6700","544a":"6708","89c6":"6709","4e1a":"670d","4f4d":"671f","542b":"672a","5bb3":"672c","8d23":"672f","653f":"673a","4eff":"6743","83b7":"6746","4f20":"674e","89d2":"675f","753b":"6761","964d":"6765","819c":"677f","73ed":"6781","501f":"679c","53d9":"67d0","8bb8":"67d3","540c":"67e5","4ee5":"6807","53f0":"6821","635f":"6837","516c":"6838","4f24":"6839","5b50":"683c","95e8":"6848","7f6e":"6863","804c":"6977","8d1f":"6b21","50a8":"6b62","5eb7":"6b63","5dee":"6b64","6e05":"6b65","636e":"6b7b","611f":"6bb5","65af":"6bcd","5f71":"6bcf","8ba4":"6bd2","62ec":"6bd4","53d8":"6bdb","597d":"6c14","6d3b":"6c27","97f3":"6c28","5df2":"6c42","6df7":"6c7d","78b1":"6ca1","5e7f":"6cb9","5b9e":"6cbb","5ba1":"6cfd","51b2":"6d3b","6ed1":"6d41","7b80":"6d4b","95ee":"6d4e","63a7":"6d53","65b9":"6d77","57fa":"6d88","73b0":"6da6","8bd5":"6db2","949f":"6df1","654f":"6df7","575a":"6e05","963b":"6e29","4e59":"6e7f","590d":"6e90","4e9a":"6eb6","5e8f":"6ee1","7d27":"6fc0","5df4":"706b","810f":"706d","96be":"708e","91cf":"70b9","836f":"70ed","519c":"7136","8d27":"7167","671f":"71c3","505c":"7231","4ed8":"7247","8ddd":"7259","56e0":"7269","65b0":"7279","8a00":"72b6","8d28":"72ec","547c":"73af","80c6":"73b0","8d77":"7406","5e8a":"7528","4e16":"7531","540d":"7532","6ee1":"7533","5f53":"7535","73af":"7537","5f84":"753b","75c7":"754c","969c":"7559","660e":"7565","4e0d":"7597","4f60":"75ab","5c04":"75be","826f":"75c5","4e50":"75c7","8bb0":"764c","4f4f":"767d","4e5f":"7684","7ae0":"76ae","968f":"76ca","5fd7":"76d1","822a":"76d8","54ea":"76ee","6c28":"76f8","64ad":"770b","6bcf":"771f","5feb":"773c","63d0":"7740","8bc6":"77db","52bf":"77e5","62e9":"77ed","65cf":"77f3","8d26":"7801","5ff5":"7814","8bed":"7840","5b57":"786c","675f":"786e","7ec4":"78b1","5e7c":"78c1","51e0":"793a","51b7":"793e","503c":"795e","53cd":"79bb","91ca":"79cd","7f3a":"79ef","4ece":"79f0","914d":"79fb","80fd":"7a0b","4f59":"7a33","8fdd":"7a76","8f66":"7a7a","65e0":"7acb","7edf":"7ad9","56fa":"7ae0","663e":"7aef","4e4b":"7b26","5ba4":"7b49","4f53":"7b51","6c14":"7b56","773c":"7b7e","6ca1":"7b80","80bf":"7b97","5ea6":"7c73","7cbe":"7c7b","80a2":"7c92","4f4e":"7cbe","5faa":"7cd6","8c61":"7cfb","7ed9":"7d27","6cb9":"7ea2","5f02":"7ea4","56de":"7ea6","65c5":"7ea7","8fd1":"7eb3","8fc7":"7ebf","9ad8":"7ec6","7b54":"7ec7","51dd":"7ec8","71c3":"7ecf","4e8c":"7ed9","603b":"7edc","5c3f":"7ee7","9aa8":"7eed","86cb":"7ef4","94c1":"7efc","8bf7":"7f29","81f4":"7f3a","65e5":"7f51","6bdb":"7f6e","4e0a":"7fa4","7f8e":"8001","536b":"8003","591a":"8005","897f":"804c","5c31":"8054","7aef":"80a1","8bbe":"80a2","987a":"80b2","96c6":"80c3","6df1":"80c6","6d41":"80ce","75db":"80f8","884c":"8102","5c55":"8109","800c":"810f","50cf":"8111","7f29":"8154","52a1":"8179","53d6":"817a","76d1":"819c","8bfb":"81ea","63a5":"81f3","90fd":"822a","67e5":"822c","955c":"8239","610f":"826f","53e4":"827a","672a":"8282","7ea7":"82b1","4e86":"82f1","6d4e":"836f","98df":"83b7","91cc":"83cc","5b8b":"8425","8ba1":"843d","4e13":"86cb","552e":"884c","6e7f":"8861","80de":"8865","80a1":"8868","6e29":"88c5","5c01":"897f","8eab":"8981","7ea6":"89c1","5bdf":"89c2","62c5":"89c4","578b":"89c9","539f":"89d2","5c0f":"89e3","62a4":"89e6","795e":"8a00","4ed6":"8b66","601d":"8ba4","5c71":"8ba9","77e5":"8bad","666f":"8bae","534e":"8bb0","5e74":"8bb8","67d3":"8bba","571f":"8bbe","4efd":"8bc1","4e24":"8bc4","89c1":"8bca","504f":"8bd5","53c8":"8bed","7a81":"8bf4","94fe":"8bf7","4e3a":"8bfb","98ce":"8bfe","70ed":"8c03","517b":"8d1f","822c":"8d22","5c81":"8d28","78c1":"8d2d","81ea":"8d70","4ef7":"8d77","6ce8":"8d85","79d1":"8d8a","8d70":"8db3","514b":"8ddd","573a":"8def","53d7":"8df5","7ea2":"8eab","8f6f":"8f66","4f7f":"8f6e","574f":"8f74","8def":"8f7b","76fe":"8f83","53f8":"8f91","5f80":"8f93","79cd":"8fbe","4fe1":"8fc7","91c7":"8fd0","5f8b":"8fd1","6b21":"8fd8","5fc5":"8fd9","7eb3":"8fdb","4e2a":"8fdc","90e8":"8fde","7b56":"9001","76f8":"9002","5b54":"9009","88c2":"900f","5b9c":"901f","5f55":"9020","754c":"9053","7d20":"90e8","7ebf":"914d","706d":"9152","519b":"9176","80f8":"9178","4e2d":"91c7","7ba1":"91ca","738b":"91cc","513f":"91cd","76ee":"91cf","8d44":"9488","5e38":"949f","7b7e":"94c1","5c42":"94fe","4eec":"952e","53e5":"955c","793a":"957f","7b97":"95e8","96c5":"95ed","5bc6":"95ee","5f39":"95f4","7a76":"9632","4e09":"9633","5b9a":"9634","81f3":"963b","4e88":"9644","56f4":"9669","6d77":"968f","4e66":"9694","76ca":"96be","7ad9":"96c5","518d":"96c6","592a":"9700","88ab":"9752","679c":"9759","827a":"975e","8fde":"9762","5e01":"9769","68c0":"97f3","4fa7":"9875","66f4":"9879","533b":"987b","5f62":"9884","75be":"9891","5e93":"9898","5ef6":"989d","4f17":"98ce","79fb":"98df","7ec6":"9996","63cf":"9a6c","961f":"9a8c","54c1":"9aa8","529f":"9ad8","65ad":"9ec4","5f00":"9ed1","7c92":"5668","683c":"73ed"}};
  const FONT_PROFILE = {"format":"yuketang-sfnt-glyph-profile","version":1,"algorithm":"SHA-256(sorted SFNT tables except cmap/head; tag + uint32 length + bytes)","fingerprint":"00d1420d0b7137137767b5b79690b10da158e18ddc75d24aa90244a70e191da7","glyphCount":1528,"mappedCodePoints":882,"sourceFont":"Source Han Sans SC VF","sourceVersion":"Version 2.004;hotconv 1.0.118;makeotfexe 2.5.65603","glyphs":{"2":"4e00","3":"4e07","4":"4e09","5":"4e0a","6":"4e0b","7":"4e0d","9":"4e0e","11":"4e13","12":"4e14","14":"4e16","15":"4e1a","16":"4e1c","17":"4e24","18":"4e25","20":"4e2a","21":"4e2d","22":"4e34","23":"4e3a","24":"4e3b","26":"4e48","27":"4e49","29":"4e4b","30":"4e50","31":"4e59","32":"4e5f","34":"4e60","35":"4e66","36":"4e70","38":"4e73","40":"4e86","41":"4e88","43":"4e89","44":"4e8b","45":"4e8c","46":"4e8e","48":"4e92","50":"4e94","51":"4e9a","52":"4e9b","55":"4ea4","56":"4ea7","58":"4eba","59":"4ec0","61":"4ecb","63":"4ece","64":"4ed6","66":"4ed8","67":"4ee3","69":"4ee4","72":"4ee5","73":"4eea","74":"4eec","75":"4ef6","77":"4ef7","78":"4efb","81":"4efd","84":"4eff","86":"4f01","88":"4f17","89":"4f18","91":"4f1a","92":"4f20","93":"4f24","94":"4f30","95":"4f46","97":"4f4d","99":"4f4e","102":"4f4f","103":"4f53","104":"4f55","106":"4f59","107":"4f5c","108":"4f60","109":"4f7f","111":"4f8b","112":"4f9b","114":"4f9d","115":"4fa7","116":"4fbf","117":"4fc3","118":"4fdd","121":"4fe1","123":"4fee","124":"501f","125":"503a","126":"503c","128":"5047","130":"504f","132":"505a","134":"505c","136":"5065","137":"50a8","139":"50cf","141":"513f","142":"5143","144":"5145","146":"5148","147":"5149","148":"514b","150":"514d","152":"515a","154":"5165","156":"5168","158":"516c","160":"5171","162":"5173","163":"5174","164":"5176","167":"517b","168":"5185","169":"518d","171":"5199","172":"519b","173":"519c","174":"51b2","175":"51b3","177":"51b5","179":"51b7","182":"51c6","184":"51cf","185":"51dd","187":"51e0","189":"51fa","190":"51fb","192":"51fd","195":"5206","198":"5207","199":"5212","201":"5217","202":"5219","203":"521b","205":"521d","207":"5224","208":"5229","209":"522b","211":"5230","212":"5236","213":"5242","214":"524d","216":"529b","217":"529e","218":"529f","219":"52a0","220":"52a1","221":"52a8","222":"52a9","223":"52b3","224":"52bf","226":"5305","228":"5316","230":"5317","234":"533a","236":"533b","238":"5341","239":"5347","240":"534a","241":"534e","242":"534f","243":"5355","244":"5357","247":"5361","248":"536b","250":"5370","252":"5371","254":"5373","255":"5386","256":"538b","258":"539f","260":"53bb","262":"53c2","264":"53c8","266":"53ca","268":"53cc","270":"53cd","271":"53d1","273":"53d6","274":"53d7","275":"53d8","277":"53d9","278":"53e3","279":"53e4","280":"53e5","282":"53ea","283":"53ef","285":"53f0","286":"53f2","287":"53f3","288":"53f6","290":"53f7","291":"53f8","292":"5404","294":"5408","295":"540c","297":"540d","299":"540e","300":"5411","301":"5426","303":"542b","306":"5438","307":"544a","308":"5458","309":"5468","312":"547c","314":"547d","315":"548c","316":"54c1","317":"54cd","319":"54ea","321":"552e","323":"5546","326":"5584","331":"56db","332":"56de","334":"56e0","335":"56e2","336":"56f4","337":"56fa","338":"56fd","339":"56fe","340":"5706","341":"571f","342":"5728","343":"5730","345":"573a","346":"5740","348":"5747","350":"574f","351":"5757","353":"575a","354":"578b","355":"57ce","356":"57df","358":"57f9","359":"57fa","361":"585e","363":"586b","366":"5883","368":"589e","370":"58eb","371":"58f0","372":"5904","373":"5907","375":"590d","379":"5916","382":"591a","384":"591f","385":"5927","387":"5929","389":"592a","390":"592e","392":"5931","393":"5934","395":"5973","398":"597d","401":"5982","404":"59cb","407":"59d4","410":"5b50","412":"5b54","414":"5b57","416":"5b58","418":"5b66","420":"5b83","422":"5b89","425":"5b8b","427":"5b8c","429":"5b9a","431":"5b9c","432":"5b9e","433":"5ba1","435":"5ba2","437":"5ba4","438":"5bab","440":"5bb3","444":"5bb6","446":"5bb9","448":"5bc6","450":"5bcc","452":"5bdf","454":"5bf9","455":"5bfc","456":"5c01","458":"5c04","461":"5c06","462":"5c0f","464":"5c11","465":"5c14","467":"5c31","468":"5c3a","470":"5c3f","471":"5c40","472":"5c42","474":"5c55","475":"5c5e","478":"5c71","479":"5c81","480":"5de5","481":"5de6","483":"5dee","484":"5df1","485":"5df2","486":"5df4","487":"5e01","489":"5e02","490":"5e03","491":"5e08","492":"5e26","493":"5e38","494":"5e72","495":"5e73","496":"5e74","498":"5e76","500":"5e7c","502":"5e7f","504":"5e8a","506":"5e8f","507":"5e93","508":"5e94","510":"5e95","513":"5e9c","515":"5ea6","517":"5eb7","521":"5ef6","524":"5efa","525":"5f00","527":"5f02","529":"5f0f","531":"5f15","532":"5f20","533":"5f39","535":"5f3a","536":"5f53","537":"5f55","538":"5f62","540":"5f71","542":"5f80","543":"5f81","545":"5f84","547":"5f88","548":"5f8b","549":"5f97","552":"5faa","555":"5fae","558":"5fb7","560":"5fc3","561":"5fc5","563":"5fd7","564":"5feb","567":"5ff5","569":"6001","570":"601d","572":"6025","573":"6027","574":"603b","576":"606f","578":"60a3","579":"60c5","581":"60f3","583":"610f","585":"611f","588":"6162","589":"6210","590":"6211","591":"6216","592":"6218","595":"6237","598":"623f","601":"6240","602":"624b","604":"624d","605":"6253","606":"6258","608":"6267","609":"6269","611":"6279","614":"627f","616":"6280","617":"628a","619":"6295","621":"6297","623":"6298","624":"62a4","625":"62a5","626":"62bd","627":"62c5","629":"62c9","630":"62e9","631":"62ec","632":"6301","634":"6307","637":"6309","639":"635f","640":"6362","641":"636e","643":"6392","645":"63a5","648":"63a7","651":"63a8","652":"63aa","653":"63cf","655":"63d0","656":"64ad","658":"64cd","661":"652f","663":"6536","665":"6539","667":"653e","668":"653f","669":"6545","671":"6548","673":"654f","675":"6551","677":"6559","679":"6563","682":"6570","684":"6574","686":"6587","687":"6597","688":"6599","691":"65ad","693":"65af","695":"65b0","699":"65b9","701":"65bd","704":"65c5","706":"65cb","708":"65cf","711":"65e0","712":"65e5","713":"65e9","714":"65f6","715":"660e","716":"6613","717":"6620","719":"662f","720":"663e","722":"666e","724":"666f","725":"66f2","726":"66f4","728":"6700","730":"6708","731":"6709","733":"670d","734":"671f","735":"672a","737":"672c","738":"672f","739":"673a","740":"6742","742":"6743","743":"6746","745":"674e","747":"6750","748":"675f","750":"6761","751":"6765","753":"677f","755":"6781","757":"6784","759":"6790","760":"679c","761":"67d0","763":"67d3","765":"67e5","767":"6807","769":"6821","770":"6837","772":"6838","774":"6839","775":"683c","777":"6848","780":"6863","781":"68c0","783":"6977","786":"6982","788":"6a21","791":"6b21","794":"6b3e","796":"6b62","797":"6b63","798":"6b64","801":"6b65","803":"6b7b","806":"6bb5","808":"6bcd","810":"6bcf","813":"6bd2","816":"6bd4","818":"6bdb","820":"6c11","821":"6c14","823":"6c27","825":"6c28","828":"6c34","830":"6c42","831":"6c7d","833":"6ca1","834":"6cb9","836":"6cbb","838":"6cd5","839":"6ce2","841":"6ce8","842":"6cfd","843":"6d3b","845":"6d41","847":"6d4b","848":"6d4e","849":"6d53","851":"6d77","852":"6d88","854":"6da6","856":"6db2","859":"6df1","862":"6df7","865":"6e05","867":"6e29","869":"6e38","870":"6e7f","872":"6e90","874":"6eb6","876":"6ed1","878":"6ee1","880":"6fc0","882":"706b","884":"706d","885":"706f","888":"708e","890":"70b9","891":"70ed","893":"7136","896":"7167","898":"71c3","901":"7231","902":"7247","906":"7259","908":"7269","910":"7279","912":"72b6","913":"72ec","915":"7387","916":"738b","917":"73af","918":"73b0","922":"7403","923":"7406","924":"751f","925":"7528","926":"7531","927":"7532","928":"7533","929":"7535","930":"7537","932":"753b","934":"754c","936":"7559","937":"7565","938":"7597","940":"75ab","942":"75be","945":"75c5","947":"75c7","949":"75db","951":"7624","953":"764c","954":"767d","955":"7684","956":"76ae","958":"76ca","959":"76d1","960":"76d8","961":"76ee","963":"76f4","965":"76f8","967":"76fe","969":"770b","971":"771f","974":"773c","976":"7740","977":"77db","978":"77e5","980":"77ed","981":"77f3","982":"7801","983":"7814","984":"7834","985":"7840","986":"786c","988":"786e","989":"78b1","991":"78c1","992":"793a","995":"793e","997":"795e","998":"7968","1001":"79bb","1003":"79cd","1004":"79d1","1005":"79ef","1007":"79f0","1009":"79fb","1010":"7a0b","1013":"7a0e","1014":"7a33","1016":"7a76","1019":"7a7a","1022":"7a81","1025":"7acb","1027":"7ad9","1029":"7ae0","1031":"7aef","1032":"7b26","1035":"7b2c","1037":"7b49","1040":"7b51","1044":"7b54","1046":"7b56","1048":"7b7e","1049":"7b80","1050":"7b97","1053":"7ba1","1055":"7c73","1058":"7c7b","1061":"7c92","1063":"7cbe","1066":"7cd6","1069":"7cfb","1072":"7d20","1074":"7d22","1075":"7d27","1076":"7ea2","1077":"7ea4","1078":"7ea6","1079":"7ea7","1080":"7eaa","1081":"7eb3","1082":"7ebf","1083":"7ec4","1084":"7ec6","1085":"7ec7","1086":"7ec8","1087":"7ecf","1088":"7ed3","1089":"7ed9","1090":"7edc","1091":"7edd","1092":"7edf","1093":"7ee7","1094":"7eed","1095":"7ef4","1096":"7efc","1097":"7f16","1098":"7f29","1100":"7f3a","1103":"7f51","1105":"7f6e","1108":"7f8e","1110":"7fa4","1111":"8001","1114":"8003","1115":"8005","1116":"800c","1117":"804c","1118":"8054","1120":"808c","1122":"809d","1124":"80a0","1126":"80a1","1129":"80a2","1132":"80b2","1136":"80be","1137":"80bf","1138":"80c3","1140":"80c6","1143":"80ce","1148":"80f8","1151":"80fd","1154":"8102","1156":"8109","1158":"810f","1159":"8111","1160":"8131","1163":"8154","1165":"8179","1168":"817a","1170":"819c","1172":"81ea","1174":"81f3","1176":"81f4","1180":"822a","1183":"822c","1186":"8239","1189":"826f","1191":"8272","1192":"827a","1194":"8282","1196":"82b1","1199":"82e5","1201":"82f1","1203":"8303","1205":"836f","1206":"83b7","1208":"83cc","1210":"8425","1211":"843d","1213":"8651","1215":"866b","1216":"86cb","1218":"878d","1219":"8840","1220":"884c","1222":"8861","1223":"8865","1225":"8868","1227":"88ab","1229":"88c2","1232":"88c5","1234":"897f","1236":"8981","1238":"89c1","1239":"89c2","1240":"89c4","1241":"89c6","1242":"89c9","1244":"89d2","1246":"89e3","1248":"89e6","1250":"8a00","1252":"8b66","1254":"8ba1","1255":"8ba4","1256":"8ba9","1257":"8bad","1258":"8bae","1259":"8bb0","1260":"8bb8","1261":"8bba","1262":"8bbe","1263":"8bc1","1264":"8bc4","1265":"8bc6","1266":"8bca","1267":"8bcd","1268":"8bd5","1269":"8bdd","1270":"8be5","1271":"8bed","1272":"8bef","1273":"8bf4","1274":"8bf7","1275":"8bfb","1276":"8bfe","1277":"8c03","1279":"8c61","1281":"8d1f","1282":"8d22","1283":"8d23","1284":"8d26","1285":"8d27","1286":"8d28","1287":"8d2d","1288":"8d39","1289":"8d44","1290":"8d70","1291":"8d77","1292":"8d85","1294":"8d8a","1295":"8db3","1297":"8ddd","1298":"8def","1300":"8df5","1302":"8eab","1303":"8f66","1304":"8f6c","1305":"8f6e","1306":"8f6f","1307":"8f74","1308":"8f7b","1309":"8f7d","1310":"8f83","1311":"8f91","1312":"8f93","1313":"8fb9","1316":"8fbe","1318":"8fc7","1320":"8fd0","1323":"8fd1","1325":"8fd8","1326":"8fd9","1327":"8fdb","1328":"8fdc","1329":"8fdd","1330":"8fde","1332":"8ff0","1335":"9000","1338":"9001","1341":"9002","1343":"9009","1345":"900f","1348":"901a","1351":"901f","1355":"9020","1359":"9053","1362":"907f","1364":"90a3","1366":"90e8","1367":"90fd","1368":"914d","1370":"9152","1373":"9176","1376":"9178","1379":"91c7","1380":"91ca","1381":"91cc","1382":"91cd","1383":"91cf","1385":"91d1","1386":"9488","1387":"949f","1388":"94c1","1389":"94f6","1390":"94fe","1391":"9500","1392":"9519","1393":"952e","1394":"955c","1395":"957f","1397":"95e8","1398":"95ed","1399":"95ee","1400":"95f4","1401":"961f","1403":"9632","1404":"9633","1405":"9634","1406":"9636","1407":"963b","1408":"9644","1409":"9645","1411":"964d","1414":"9650","1416":"9662","1418":"9664","1419":"9669","1421":"968f","1424":"9694","1426":"969c","1427":"96be","1429":"96c5","1432":"96c6","1435":"96f6","1437":"9700","1439":"9752","1441":"9759","1443":"975e","1445":"9762","1446":"9769","1448":"97f3","1449":"9875","1450":"9879","1451":"987a","1452":"987b","1453":"9884","1454":"9886","1455":"9891","1456":"9898","1457":"989d","1458":"98ce","1460":"98df","1462":"996e","1463":"9996","1464":"9a6c","1465":"9a8c","1467":"9aa8","1470":"9ad8","1471":"9ec4","1472":"9ed1","1479":"5668","1490":"5177","1508":"73ed","1510":"80ba","1511":"80de"}};
  const {
    blankSubmission, cleanText, decodeText, examMetaFromStore, exerciseRoute, findStem, grade, imageMarkdown,
    isRedundantLoadingImage, optionLetter, parseHeader,
    rectIntersectsViewport, revealedAnswer, routeFromPath, routeMatchesCourse, selectedChoiceAnswer, shouldResumeQueue,
    studyContentEntry, summarize,
  } = ExporterCore;
  const initialRoute = routeFromPath(location.pathname);
  if (!initialRoute) {
    showBootstrapError(new Error('Tampermonkey 已匹配此页，但内部路由识别失败。'));
    return;
  }

  const isExamPage = initialRoute.page === 'exam';
  let courseId = initialRoute.courseId;
  let storageKey = courseId ? `yuketang-question-exporter:v1:${courseId}` : null;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const fail = message => { throw new Error(message); };
  let controller = null;
  let state;

  function initialCourseHere() {
    if (isExamPage) {
      const current = routeFromPath(location.pathname);
      return location.hostname === 'examination.xuetangx.com' &&
        current?.page === 'exam' && current.examId === initialRoute.examId;
    }
    return routeMatchesCourse(location.pathname, courseId);
  }

  function newState() {
    return {
      version: 1,
      courseId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      returnUrl: '',
      running: false,
      queueMode: false,
      activeKey: null,
      options: { includeExams: false },
      queue: [],
      chapters: {},
    };
  }

  function loadState() {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return newState();
    const value = JSON.parse(raw);
    if (value.version !== 1 || value.courseId !== courseId || !value.chapters || !Array.isArray(value.queue)) {
      throw new Error('本地导出进度格式不兼容。请先备份此课程的 localStorage 数据。');
    }
    if (typeof value.queueMode !== 'boolean') value.queueMode = Boolean(value.returnUrl && value.queue.length);
    return value;
  }

  function save() {
    state.updatedAt = new Date().toISOString();
    localStorage.setItem(storageKey, JSON.stringify(state));
  }

  const host = document.createElement('div');
  host.id = 'yuketang-question-exporter-host';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>
      :host{all:initial} *{box-sizing:border-box} .panel{position:fixed;right:18px;bottom:18px;z-index:2147483647;
        width:340px;padding:14px;border:1px solid #d7dee8;border-radius:10px;background:#fff;color:#172b3a;
        box-shadow:0 8px 30px #0003;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif}
      h2{font-size:16px;margin:0 0 8px} p{margin:6px 0;overflow-wrap:anywhere} .detail{color:#526577;font-size:12px}
      .actions{display:flex;flex-wrap:wrap;gap:7px;margin-top:10px} button{font:13px inherit;cursor:pointer;color:#fff;
        background:#176b87;border:0;border-radius:5px;padding:6px 10px} button.secondary{background:#526577}
      button.danger{background:#a43838} button:disabled{opacity:.45;cursor:not-allowed} label{display:block;margin-top:9px;font-size:13px}
      [hidden]{display:none!important} code{font:12px Consolas,monospace;background:#eef2f6;padding:1px 3px}
    </style>
    <section class="panel" aria-label="雨课堂题库只读导出器">
      <h2>题库只读导出器</h2>
      <p data-status>正在读取本地进度…</p>
      <p class="detail" data-detail>课程 <code data-course></code>。不会点击选项或提交答案。</p>
      <div class="actions">
        <button type="button" data-current>导出当前章</button>
        <button type="button" data-all>抓取目录全部作业</button>
        <button type="button" data-stop class="secondary">停止</button>
        <button type="button" data-download class="secondary">下载 JSON</button>
        <button type="button" data-clear class="danger">清空本课程进度</button>
      </div>
      <label data-exam-row><input type="checkbox" data-exams> 首次建队列时包含“考试”（默认排除）</label>
    </section>`;
  (document.body || document.documentElement).appendChild(host);
  const $ = selector => shadow.querySelector(selector);
  const statusNode = $('[data-status]');
  const detailNode = $('[data-detail]');
  const currentButton = $('[data-current]');
  const allButton = $('[data-all]');
  const stopButton = $('[data-stop]');
  const downloadButton = $('[data-download]');
  const clearButton = $('[data-clear]');
  const examRow = $('[data-exam-row]');
  const examCheckbox = $('[data-exams]');
  const courseNode = $('[data-course]');
  courseNode.textContent = courseId;

  function setStatus(message, detail = '') {
    statusNode.textContent = message;
    if (detail) detailNode.textContent = detail;
  }

  function showCourseChange() {
    const current = routeFromPath(location.pathname);
    setStatus('检测到跨课程或无刷新页面切换，已禁用导出操作。',
      `脚本属于课程 ${courseId}，当前课程为 ${current?.courseId || '未知'}。请刷新页面后再使用，避免读写旧课程进度。`);
  }

  function refresh() {
    const page = routeFromPath(location.pathname) || initialRoute;
    const sameCourse = initialCourseHere();
    currentButton.hidden = page.page !== 'exercise' && page.page !== 'exam';
    allButton.hidden = page.page !== 'list';
    examRow.hidden = page.page !== 'list' || Boolean(state?.queue?.length);
    stopButton.hidden = !controller && !state?.running;
    currentButton.disabled = !sameCourse || !state || Boolean(controller);
    allButton.disabled = !sameCourse || !state || Boolean(controller);
    downloadButton.disabled = !sameCourse || !state || !Object.keys(state.chapters).length;
    clearButton.disabled = !sameCourse || !state || Boolean(controller);
    examCheckbox.disabled = !sameCourse || !state || Boolean(controller);
    if (state) {
      examCheckbox.checked = Boolean(state.options?.includeExams);
      const active = state.activeKey && state.chapters[state.activeKey];
      currentButton.textContent = page.page === 'exam' ? '导出本考试（只读）'
        : active && active.status !== 'complete' ? '继续当前章' : '导出当前章';
      allButton.textContent = state.queue.some(item => state.chapters[item.key]?.status !== 'complete')
        ? '开始 / 继续全部章节' : '抓取目录全部作业';
    }
  }

  function visible(element) {
    if (!element) return false;
    const view = element.ownerDocument.defaultView;
    const style = view.getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
  }

  function allDocuments(root = document) {
    const output = [];
    const seen = new Set();
    function visit(doc) {
      if (!doc || seen.has(doc)) return;
      seen.add(doc);
      output.push(doc);
      for (const frame of doc.querySelectorAll('iframe')) {
        try {
          if (frame.contentDocument && frame.contentWindow?.location.origin === location.origin) visit(frame.contentDocument);
        } catch { /* 跨域 iframe 不读取。 */ }
      }
    }
    visit(root);
    return output;
  }

  function verificationVisible(element) {
    if (!visible(element)) return false;
    const view = element.ownerDocument.defaultView;
    return rectIntersectsViewport(element.getBoundingClientRect(), view.innerWidth, view.innerHeight);
  }

  function findVerification() {
    for (const doc of allDocuments()) {
      const overlays = doc.querySelectorAll('[role=dialog], [role=alertdialog], [aria-modal=true], .el-message-box__wrapper, .el-dialog__wrapper, iframe');
      for (const element of overlays) {
        if (!verificationVisible(element)) continue;
        const message = [element.title, element.innerText, element.getAttribute('src')].filter(Boolean).join(' ');
        if (/安全验证|安全识别|人工验证|人机验证|验证码|滑动验证|访问过于频繁|captcha|challenge|\/bframe\b/i.test(message)) {
          return message.slice(0, 300);
        }
      }
    }
    return null;
  }

  function checkSafety(signal) {
    signal?.throwIfAborted();
    if (findVerification()) {
      const error = new Error('等待人工完成安全核验。');
      error.name = 'VerificationRequired';
      throw error;
    }
  }

  async function waitForVerification(signal) {
    let clearSince = 0;
    for (;;) {
      signal.throwIfAborted();
      if (findVerification()) {
        clearSince = 0;
      } else {
        if (!clearSince) clearSince = Date.now();
        if (Date.now() - clearSince >= 1500) return;
      }
      await sleep(400);
    }
  }

  function locateExercise(expectedId) {
    const topRoute = routeFromPath(location.pathname);
    for (const doc of allDocuments()) {
      const route = exerciseRoute(doc.location.pathname);
      if (!route || route.courseId !== courseId) continue;
      if (expectedId && route.exerciseId !== expectedId) continue;
      if (topRoute?.page === 'exercise' &&
          (topRoute.exerciseId !== route.exerciseId || topRoute.courseId !== route.courseId)) continue;
      return { doc, route };
    }
    return null;
  }

  function guard(context) {
    context.signal.throwIfAborted();
    checkSafety(context.signal);
    if (context.exam) {
      if (context.doc !== document || !initialCourseHere()) fail('考试页面地址或文档已改变，已停止。');
      if (!context.doc.querySelector('.exam-main--content')) fail('考试试卷容器已消失，已停止。');
      return;
    }
    const current = locateExercise(context.exerciseId);
    if (!current || current.doc !== context.doc) fail('习题页面或 iframe 已改变，已停止。');
  }

  const FontContext = (() => {
  'use strict';

  function create({ allDocuments, core, codec, maps, profile, setStatus = () => {}, logPrefix = '[雨课堂]' }) {
    const { cleanText, decodeText, imageMarkdown, isRedundantLoadingImage } = core;
    const dynamicFontCache = new Map();

    function fontUrls() {
      const urls = new Set();
      for (const doc of allDocuments()) {
        for (const sheet of doc.styleSheets) {
          let rules;
          try { rules = sheet.cssRules; } catch { continue; }
          for (const rule of rules || []) {
            const src = rule.style?.getPropertyValue('src') || '';
            for (const match of src.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
              try { urls.add(new URL(match[1], sheet.href || doc.location.href).href); } catch { /* 忽略无效 URL。 */ }
            }
          }
        }
        try {
          for (const entry of doc.defaultView.performance.getEntriesByType('resource')) {
            if (/exam_font_[a-f0-9]+\.ttf/i.test(entry.name)) urls.add(entry.name);
          }
        } catch { /* performance 不可用时仍使用 CSS。 */ }
      }
      return [...urls];
    }

    async function automaticFontContext(url, signal) {
      const normalized = url.split(/[?#]/)[0];
      if (dynamicFontCache.has(normalized)) return dynamicFontCache.get(normalized);
      signal?.throwIfAborted();
      setStatus('检测到新字体，正在自动校验并解码…', normalized);
      const response = await fetch(normalized, { credentials: 'omit', cache: 'force-cache', signal });
      if (!response.ok) throw new Error(`字体下载失败（HTTP ${response.status}）。`);
      const data = await response.arrayBuffer();
      signal?.throwIfAborted();
      const actualFingerprint = await codec.fingerprint(data);
      signal?.throwIfAborted();
      if (actualFingerprint !== profile.fingerprint) {
        throw new Error(`新字体的字形库指纹不同，已停止。需要重新生成参考字形配置。\n实际：${actualFingerprint}`);
      }
      const mapping = codec.mappingFromFont(data, profile.glyphs);
      const count = Object.keys(mapping).length;
      if (count !== profile.mappedCodePoints) {
        throw new Error(`自动映射得到 ${count} 个字符，应为 ${profile.mappedCodePoints} 个，已停止。`);
      }
      const result = { fontUrl: normalized, mapping, automatic: true };
      dynamicFontCache.set(normalized, result);
      console.info(`${logPrefix} 新字体自动校验成功：${count} 个字符`, normalized);
      return result;
    }

    async function fontContext(doc, signal) {
      const relevant = fontUrls().filter(url => /exam_font_[a-f0-9]+\.ttf/i.test(url));
      const found = [];
      for (const url of relevant) {
        const key = Object.keys(maps).find(candidate => candidate.split(/[?#]/)[0] === url.split(/[?#]/)[0]);
        if (key) found.push({ fontUrl: key, mapping: maps[key] });
        else found.push(await automaticFontContext(url, signal));
      }
      const unique = [...new Map(found.map(item => [item.fontUrl, item])).values()];
      if (unique.length > 1) throw new Error('页面同时加载了多个加密字体，当前版本无法安全区分，请刷新页面后重试。');
      if (!unique.length && doc.querySelector('.xuetangx-com-encrypted-font')) {
        throw new Error('页面存在加密文字，但未找到字体 URL。请等待字体加载后重试。');
      }
      return unique[0] || { fontUrl: null, mapping: null };
    }

    function decodedText(element, context, blankPlaceholders = false) {
      const blockTags = new Set(['P', 'DIV', 'LI', 'TR', 'H1', 'H2', 'H3', 'H4', 'SECTION']);
      let blankIndex = 0;
      function visit(node, encrypted) {
        if (node.nodeType === 3) {
          const value = node.nodeValue || '';
          return encrypted ? decodeText(value, context.font.mapping) : value;
        }
        if (node.nodeType !== 1) return '';
        if (blankPlaceholders && node.classList.contains('blank-item-dynamic')) {
          blankIndex++;
          return ` [填空${blankIndex}] `;
        }
        const tag = node.tagName;
        if (tag === 'IMG') {
          if (isRedundantLoadingImage(node)) return '';
          return ` ${imageMarkdown(node.currentSrc || node.getAttribute('src'), node.getAttribute('alt'), node.ownerDocument.location.href)} `;
        }
        if (tag === 'BR') return '\n';
        if (tag === 'INPUT' || tag === 'TEXTAREA') return ' ';
        const isEncrypted = encrypted || node.classList.contains('xuetangx-com-encrypted-font') ||
          /exam-data-decrypt-font/i.test(node.ownerDocument.defaultView.getComputedStyle(node).fontFamily || '');
        let text = '';
        for (const child of node.childNodes) text += visit(child, isEncrypted);
        if (blockTags.has(tag) && text && !text.endsWith('\n')) text += '\n';
        return text;
      }
      return cleanText(visit(element, false));
    }

    return { automaticFontContext, decodedText, fontContext, fontUrls };
  }

  return { create };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = FontContext;

  const { fontContext, decodedText } = FontContext.create({
    allDocuments,
    core: ExporterCore,
    codec: ExporterFont,
    maps: FONT_MAPS,
    profile: FONT_PROFILE,
    setStatus,
    logPrefix: '[雨课堂题库导出器]',
  });

  function selected(input) {
    const row = input.closest('li');
    return input.checked || input.getAttribute('aria-checked') === 'true' ||
      Boolean(row?.querySelector('.el-radio.is-checked, .el-checkbox.is-checked, .el-radio__input.is-checked, .el-checkbox__input.is-checked'));
  }

  async function readQuestion(context, examBox = null) {
    guard(context);
    const examMode = Boolean(context.exam);
    if (examBox && (!examBox.isConnected || !context.doc.contains(examBox))) fail('指定考试题目容器已脱离页面，已停止。');
    const boxes = examBox ? [examBox] : [...context.doc.querySelectorAll(examMode
      ? '.exam-main--content .subject-item'
      : '.problem-box .container-problem .subject-item, .container-problem .subject-item')].filter(visible);
    if (!examBox && boxes.length !== 1) fail(`当前可见题目容器数量为 ${boxes.length}，应为 1，已停止。`);
    const box = boxes[0];
    if (!context.font.mapping && box.querySelector('.xuetangx-com-encrypted-font')) {
      context.font = await fontContext(context.doc, context.signal);
    }
    const headerElement = box.querySelector('.item-type');
    const header = parseHeader(headerElement?.textContent || '');
    const choiceQuestion = ['single', 'multiple', 'judge'].includes(header.type);
    const body = box.querySelector('.item-body') || box;
    const stemElement = findStem(body, header.type);
    if (!stemElement) fail(`第 ${header.order} 题缺少题干，已停止。`);
    const stem = decodedText(stemElement, context, header.type === 'blank');
    if (!stem) fail(`第 ${header.order} 题题干内容为空，已停止。`);
    const remarkElement = [...box.querySelectorAll('.problem-remark')].find(visible);
    const remark = remarkElement ? decodedText(remarkElement, context) : '';
    const orderButton = examMode ? null : orderButtons(context.doc)[header.order - 1];

    const legacyRows = [...body.querySelectorAll('ul:is(.list-unstyled-radio,.list-unstyled-checkbox) > li')];
    const problemCommonRows = [...body.querySelectorAll('ul.problem-common__options > li')];
    if (legacyRows.length && problemCommonRows.length) fail(`第 ${header.order} 题同时存在多套选项，已停止。`);
    const rows = legacyRows.length ? legacyRows : problemCommonRows;
    const choices = rows.map(row => {
      const input = row.querySelector('input[type=radio],input[type=checkbox]');
      if (!input) fail(`第 ${header.order} 题存在无法识别的选项，已停止。`);
      let letter;
      let text;
      if (header.type === 'judge') {
        letter = optionLetter('judge', '', input.value);
        text = letter === 'A' ? '正确' : '错误';
      } else {
        const letterText = row.querySelector('.radioInput,.checkboxInput')?.textContent;
        letter = optionLetter(header.type, letterText, input.value);
        if (!/^[A-Z]$/.test(letter)) fail(`第 ${header.order} 题选项字母无法识别，已停止。`);
        const textElement = row.querySelector('.radioText,.checkboxText,.option-item__text');
        if (!textElement) fail(`第 ${header.order} 题选项 ${letter} 缺少内容容器，已停止。`);
        text = decodedText(textElement, context);
      }
      if (!text) fail(`第 ${header.order} 题选项 ${letter} 内容为空，已停止。`);
      return { letter, text, selected: selected(input) };
    });
    if (choiceQuestion && !choices.length) fail(`第 ${header.order} 题没有读取到选项，已停止。`);
    if (examMode) {
      choices.forEach((choice, index) => {
        if (choice.letter !== String.fromCharCode(65 + index)) {
          fail(`第 ${header.order} 题显示字母不连续（第 ${index + 1} 项为 ${choice.letter}），已停止。`);
        }
      });
    }

    let submissionStatus = grade(orderButton);
    if (!orderButton) {
      const action = cleanText(box.querySelector('.student-action-button .text')?.textContent || '');
      submissionStatus = remark || /已提交|已批改/.test(action) ? 'submitted' : 'unsubmitted';
    }
    if (examMode) {
      submissionStatus = context.examHasSubmit ? 'submitted' : 'unsubmitted';
    }

    const blankInputs = [...body.querySelectorAll('input.blank-item-dynamic[placeholder="输入答案"]')];
    const blankResults = [...body.querySelectorAll('span.blank-item-dynamic')];
    const blankControls = blankResults.length ? blankResults : blankInputs;
    const blankValues = blankResults.map(element => decodedText(element, context));
    let submittedAnswer = null;
    if (submissionStatus !== 'unsubmitted') {
      if (header.type === 'blank') submittedAnswer = blankSubmission(blankValues);
      else if (choiceQuestion) submittedAnswer = selectedChoiceAnswer(choices);
      // 主观题编辑器可能有未验证的自动保存内容，不将其读取为已提交作答。
    }

    let correctAnswer = revealedAnswer(header.type, remark);
    let answerSource = correctAnswer ? 'revealed' : 'missing';
    if (!correctAnswer && submissionStatus === 'correct') {
      if (header.type === 'blank') correctAnswer = blankSubmission(blankValues);
      else if (choiceQuestion) correctAnswer = selectedChoiceAnswer(choices);
      if (correctAnswer) answerSource = 'correct-submission';
    }
    if (typeof correctAnswer === 'string') {
      if ((header.type === 'single' || header.type === 'judge') && correctAnswer.length !== 1) {
        fail(`第 ${header.order} 题公布的答案字母数量与题型不符，已停止。`);
      }
      for (const letter of correctAnswer) {
        if (!choices.some(choice => choice.letter === letter)) fail(`第 ${header.order} 题答案 ${letter} 不在选项中，已停止。`);
      }
    }
    if (Array.isArray(correctAnswer) && blankControls.length && correctAnswer.length !== blankControls.length) {
      fail(`第 ${header.order} 题空位数量与答案数量不一致，已停止。`);
    }
    let answerNote = '';
    if (answerSource === 'missing') {
      if (examMode && submissionStatus === 'unsubmitted') answerNote = '考试尚未交卷，页面没有正确答案。';
      else if (submissionStatus === 'unsubmitted') answerNote = '未提交，页面没有正确答案。';
      else if (header.type === 'subjective') answerNote = '未提取主观题作答内容，也未将编辑器内容或得分状态作为正确答案。';
      else if (submissionStatus === 'wrong' || submissionStatus === 'half') answerNote = '页面未公布正确答案；未将答错或半对内容作为答案。';
      else answerNote = '不能确认本题全对，且页面未显示正确答案。';
    }
    const scoreText = [...headerElement.querySelectorAll('span')]
      .map(node => cleanText(node.textContent)).find(text => /\d+\s*分/.test(text)) || null;
    const question = {
      order: header.order,
      type: header.type,
      typeLabel: header.typeLabel,
      score: scoreText,
      stem,
      options: choiceQuestion ? choices.map(({ letter, text }) => ({ letter, text })) : [],
      blankCount: header.type === 'blank' ? blankControls.length : 0,
      submissionStatus,
      submittedAnswer,
      correctAnswer,
      answerSource,
      answerNote,
      allowUnordered: header.type === 'blank' ? /可乱序作答/.test(remark) : false,
      answerRemark: remark || null,
    };
    return { order: header.order, question, signature: JSON.stringify(question) };
  }

  async function waitForExercise(signal, expectedId) {
    const until = Date.now() + 20000;
    while (Date.now() < until) {
      checkSafety(signal);
      const found = locateExercise(expectedId);
      if (found) return found;
      await sleep(200);
    }
    fail('等待同源习题 iframe 超时。请确认题目已加载，或先在课程页打开习题。');
  }

  async function waitForQuestion(context, expectedOrder) {
    const until = Date.now() + 12000;
    let lastError = null;
    while (Date.now() < until) {
      guard(context);
      try {
        const parsed = await readQuestion(context);
        if (expectedOrder == null || parsed.order === expectedOrder) return parsed;
      } catch (error) {
        if (error.name === 'AbortError' || error.name === 'VerificationRequired') throw error;
        lastError = error;
      }
      await sleep(150);
    }
    if (lastError) throw lastError;
    const error = new Error(`等待第 ${expectedOrder} 题超时，已停止。`);
    error.name = 'QuestionNavigationTimeout';
    throw error;
  }

  function orderButtons(doc) {
    const buttons = [...doc.querySelectorAll('.problems-aside .J_order[data-order], .student-answer-card .J_order[data-order]')];
    if (buttons.some((button, index) => Number(button.dataset.order) !== index + 1)) {
      fail('题号按钮不连续，已停止。');
    }
    return buttons;
  }

  function nextControl(doc, order) {
    const buttons = orderButtons(doc);
    const direct = buttons[order];
    // 新版答题卡的题号按钮可直接翻题，不需要查找同名的底部导航控件。
    if (direct?.closest('.student-answer-card')) return { button: direct };
    const next = [...doc.querySelectorAll('button[aria-label="下一题"]')].filter(visible);
    if (next.length > 1) fail('页面存在多个“下一题”按钮，已停止。');
    const disabled = next[0] && (next[0].disabled || next[0].getAttribute('aria-disabled') === 'true');
    if (buttons.length === order) return { done: true };
    if (next[0] && !disabled) return { button: next[0] };
    if (buttons.length > order) return { button: buttons[order] };
    if (disabled || !buttons.length) return { done: true };
    fail('无法确定是否还有下一题，已停止。');
  }

  // 未提交离开确认弹窗只点“先不用了”（放弃草稿继续翻页），绝不点击带提交语义的“帮我提交”。
  function dismissSubmitGuard() {
    for (const doc of allDocuments()) {
      for (const guardEl of doc.querySelectorAll('.student-submit-guard')) {
        if (!visible(guardEl)) continue;
        const scope = guardEl.closest('.el-dialog__wrapper') || guardEl;
        const buttons = scope.querySelectorAll('.rain-btn, button');
        for (const btn of buttons) {
          if (String(btn.textContent || '').replace(/\s+/g, '') === '先不用了') {
            btn.click();
            return true;
          }
        }
      }
    }
    return false;
  }

  async function advanceQuestion(context, navigation, order) {
    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      dismissSubmitGuard();
      navigation.button.click();
      const guardTimer = setInterval(() => {
        try { dismissSubmitGuard(); } catch { /* 忽略导航过程中的瞬时 DOM 变化 */ }
      }, 250);
      try {
        return await waitForQuestion(context, order + 1);
      } catch (error) {
        if (error.name !== 'QuestionNavigationTimeout') throw error;
        lastError = error;
        dismissSubmitGuard();
        const current = await waitForQuestion(context, null);
        if (current.order === order + 1) return current;
        if (current.order !== order) throw error;
        if (attempt === 1) break;
        navigation = nextControl(context.doc, order);
        if (navigation.done) throw error;
        setStatus(`第 ${order} 题首次翻题未生效，将重试一次…`, '只重试题目导航，不会点击选项或提交答案。');
        console.warn(`[雨课堂题库导出器] 第 ${order} 题首次翻题未生效，将重试一次。`);
        await sleep(500);
      } finally {
        clearInterval(guardTimer);
      }
    }
    throw lastError;
  }

  function examStoreState() {
    return document.querySelector('#app')?.__vue__?.$store?.state || null;
  }

  // 考试整卷同页渲染，直接按 DOM 顺序只读全部题块；不翻题、不点选项、不交卷、不跳转页面。
  async function runExam(signal) {
    const context = {
      exam: true,
      examHasSubmit: false,
      doc: document,
      exerciseId: initialRoute.examId,
      signal,
      font: { fontUrl: null, mapping: null },
    };
    const until = Date.now() + 20000;
    for (;;) {
      guard(context);
      if (examStoreState()?.coverInfo && document.querySelectorAll('.exam-main--content .subject-item').length) break;
      if (Date.now() >= until) fail('等待考试试卷加载超时，已停止。');
      setStatus('正在等待考试试卷加载…');
      await sleep(200);
    }
    const meta = examMetaFromStore(examStoreState(), document.querySelector('.header-title')?.textContent);
    if (courseId && meta.courseId !== courseId) fail(`考试所属课程变为 ${meta.courseId}，已停止。`);
    const id = initialRoute.examId;
    const descriptor = { key: id, title: meta.title, type: '考试' };
    state.queue = [descriptor];
    state.options = { includeExams: true };
    state.returnUrl = location.href;
    state.queueMode = false;
    state.activeKey = id;
    state.running = true;
    const chapter = {
      key: id,
      courseId: meta.courseId,
      exerciseId: id,
      title: meta.title,
      type: '考试',
      status: 'collecting',
      startedAt: new Date().toISOString(),
      questions: [],
    };
    state.chapters = { [id]: chapter };
    save();

    const boxes = [...document.querySelectorAll('.exam-main--content .subject-item')];
    if (meta.expectedCount && boxes.length !== meta.expectedCount) {
      fail(`试卷题块数量为 ${boxes.length}，与封面题数 ${meta.expectedCount} 不一致，已停止。`);
    }
    context.examHasSubmit = meta.hasSubmit;
    for (let i = 0; i < boxes.length; i++) {
      guard(context);
      const currentBoxes = [...document.querySelectorAll('.exam-main--content .subject-item')];
      if (currentBoxes.length !== boxes.length || currentBoxes[i] !== boxes[i]) {
        fail('导出过程中题目 DOM 发生变化，已停止；请确认页面稳定后重新导出。');
      }
      const parsed = await readQuestion(context, boxes[i]);
      if (parsed.order !== i + 1) fail(`第 ${i + 1} 个题块题号为 ${parsed.order}，题号不连续，已停止。`);
      chapter.questions.push(parsed.question);
      save();
      const summary = summarize([chapter]);
      setStatus(`正在只读导出考试第 ${parsed.order}/${boxes.length} 题`, `已保存 ${summary.questions} 题；不会点击选项或交卷。`);
      await sleep(80);
    }
    const afterMeta = examMetaFromStore(examStoreState(), document.querySelector('.header-title')?.textContent);
    if (afterMeta.hasSubmit !== context.examHasSubmit) fail('导出过程中考试交卷状态发生变化，结果不作为整卷快照，请重新导出。');
    chapter.status = 'complete';
    chapter.completedAt = new Date().toISOString();
    chapter.summary = summarize([chapter]);
    delete chapter.error;
    state.activeKey = null;
    state.running = false;
    save();
    const summary = chapter.summary;
    setStatus(`考试导出完成：${summary.questions} 题`, `来源：${meta.title}（type=考试）。请点击“下载 JSON”保存。`);
  }

  function chapterDescriptor(here) {
    const existing = state.queue.find(item => item.key === here.route.exerciseId);
    return existing || {
      key: here.route.exerciseId,
      title: cleanText(here.doc.title) || `习题 ${here.route.exerciseId}`,
      type: '作业',
    };
  }

  async function runChapter(signal, queueMode) {
    const expected = state.activeKey || routeFromPath(location.pathname)?.exerciseId;
    const here = await waitForExercise(signal, expected);
    const id = here.route.exerciseId;
    state.queueMode = queueMode;
    state.activeKey = id;
    const descriptor = chapterDescriptor(here);
    let chapter = state.chapters[id];
    if (!chapter || chapter.status === 'complete') {
      chapter = {
        key: id,
        courseId,
        exerciseId: id,
        title: descriptor.title,
        type: descriptor.type,
        status: 'collecting',
        startedAt: new Date().toISOString(),
        questions: [],
      };
    } else {
      chapter.status = 'collecting';
      chapter.title = descriptor.title || chapter.title;
      delete chapter.error;
    }
    state.chapters[id] = chapter;
    save();

    const context = {
      doc: here.doc,
      exerciseId: id,
      signal,
      font: { fontUrl: null, mapping: null },
    };
    let parsed = await waitForQuestion(context, null);
    if (!chapter.questions.length && parsed.order !== 1) fail('本章尚无断点数据，请先手动切换到第 1 题再开始。');
    if (parsed.order > chapter.questions.length + 1) {
      fail(`断点要求下一题为第 ${chapter.questions.length + 1} 题，当前却是第 ${parsed.order} 题。请手动切换后继续。`);
    }
    if (parsed.order <= chapter.questions.length) chapter.questions.length = parsed.order - 1;

    for (let count = 0; count < 1000; count++) {
      guard(context);
      if (parsed.order !== chapter.questions.length + 1) fail('题号与本地断点不连续，已停止。');
      chapter.questions.push(parsed.question);
      chapter.status = 'collecting';
      save();
      const summary = summarize([chapter]);
      setStatus(`正在导出第 ${parsed.order} 题`, `${chapter.title}：已保存 ${summary.questions} 题；缺答案 ${summary.missing} 题。`);

      const navigation = nextControl(context.doc, parsed.order);
      if (navigation.done) break;
      parsed = await advanceQuestion(context, navigation, parsed.order);
      if (count === 999) fail('题目数量超过 1000，已停止。');
    }

    const total = orderButtons(context.doc).length;
    if (total && chapter.questions.length !== total) fail(`本章题号为 ${total} 题，实际只导出 ${chapter.questions.length} 题，已停止。`);
    chapter.status = 'complete';
    chapter.completedAt = new Date().toISOString();
    chapter.summary = summarize([chapter]);
    delete chapter.error;
    state.activeKey = null;
    save();
    const summary = chapter.summary;
    setStatus(`本章完成：${summary.questions} 题`, `公布答案 ${summary.revealed}；答对回读 ${summary.correctSubmission}；缺答案 ${summary.missing}。`);

    if (!queueMode) {
      state.running = false;
      save();
    }
    if (queueMode && state.running) {
      if (!nextChapter()) {
        state.running = false;
        state.queueMode = false;
        save();
        setStatus('全部章节已完成，请点击“下载 JSON”。', `共 ${state.queue.length} 章。`);
        return;
      }
      if (!state.returnUrl) fail('缺少课程目录返回地址，队列已停止。');
      setStatus('本章完成，正在返回目录继续下一章…');
      await sleep(1000);
      signal.throwIfAborted();
      location.assign(state.returnUrl);
    }
  }

  function readChapterList() {
    const includeExams = examCheckbox.checked;
    const chapters = [];
    const seen = new Set();
    for (const row of document.querySelectorAll('.unfinished-study__item')) {
      if (!visible(row)) continue;
      const type = cleanText(row.querySelector('.unfinished-study__type-text')?.textContent || '');
      const titleElement = row.querySelector('.unfinished-study__item-title[data-title-key]');
      const key = titleElement?.dataset.titleKey || '';
      const isHomework = type.includes('作业');
      const isExam = type.includes('考试');
      if (!/^\d+$/.test(key) || (!isHomework && !(includeExams && isExam)) || seen.has(key)) continue;
      seen.add(key);
      chapters.push({ key, type, title: cleanText(titleElement.textContent) || `章节 ${key}` });
    }

    // 新版“学习内容”在同源 iframe 中渲染，数值 ID 只存在于条目的 leafData。
    for (const doc of allDocuments()) {
      for (const row of doc.querySelectorAll('.leaf-detail')) {
        if (!visible(row)) continue;
        const icon = row.querySelector('.leaf-title i');
        const homeworkIcon = icon?.classList.contains('icon--zuoye');
        const examIcon = icon?.classList.contains('icon--kaoshi');
        if (!homeworkIcon && !examIcon) continue;
        const data = row.__vue__?.$parent?.$props?.leafData;
        const entry = studyContentEntry(data, courseId);
        if (!entry || (homeworkIcon && entry.type !== '作业') || (examIcon && entry.type !== '考试')) {
          fail('学习内容目录中的作业/考试标识无法确认，已停止。');
        }
        if (entry.type === '考试' && !includeExams) continue;
        if (data.is_locked || data.is_show === false) fail(`“${entry.title}”当前不可打开，已停止。`);
        const domTitle = cleanText(row.querySelector('.leaf-title .title')?.textContent || '');
        if (!domTitle || domTitle !== entry.title) fail('学习内容目录标题与条目数据不一致，已停止。');
        if (seen.has(entry.key)) continue;
        seen.add(entry.key);
        chapters.push(entry);
      }
    }
    return chapters;
  }

  function nextChapter() {
    return state.queue.find(item => state.chapters[item.key]?.status !== 'complete') || null;
  }

  async function openNext(signal) {
    const next = nextChapter();
    if (!next) {
      state.running = false;
      state.queueMode = false;
      state.activeKey = null;
      save();
      setStatus('队列中的章节已全部完成，请下载 JSON。');
      return;
    }
    state.activeKey = next.key;
    save();
    const currentRoute = routeFromPath(location.pathname);
    if (currentRoute?.page === 'exercise' && currentRoute.exerciseId === next.key) return runChapter(signal, true);
    if (locateExercise(next.key)) return runChapter(signal, true);
    setStatus(`正在打开：${next.title}`, `剩余 ${state.queue.filter(item => state.chapters[item.key]?.status !== 'complete').length} 章。`);
    if (next.url) {
      checkSafety(signal);
      const target = new URL(next.url, location.origin);
      const route = routeFromPath(target.pathname);
      if (target.origin !== location.origin || route?.page !== 'exercise' ||
          route.courseId !== courseId || route.exerciseId !== next.key) {
        fail(`“${next.title}”的习题地址校验失败，已停止。`);
      }
      location.assign(target.href);
      return;
    }
    const until = Date.now() + 20000;
    let row = null;
    while (Date.now() < until) {
      checkSafety(signal);
      row = [...document.querySelectorAll('.unfinished-study__item')].find(item =>
        item.querySelector('.unfinished-study__item-title[data-title-key]')?.dataset.titleKey === next.key && visible(item));
      if (row) break;
      await sleep(250);
    }
    if (!row) fail(`目录中找不到“${next.title}”。如果它已从未完成列表消失，请切换到全量目录后继续。`);
    const button = row.querySelector('button.unfinished-study__arrow');
    if (!button || button.disabled) fail(`“${next.title}”的打开按钮不可用，已停止。`);
    button.click();
    const openedUntil = Date.now() + 15000;
    while (Date.now() < openedUntil) {
      checkSafety(signal);
      const current = routeFromPath(location.pathname);
      if (current?.page === 'exercise' && current.exerciseId === next.key) return runChapter(signal, true);
      if (locateExercise(next.key)) return runChapter(signal, true);
      await sleep(200);
    }
    fail(`点击“${next.title}”后未检测到习题页面，已停止。`);
  }

  async function startAll(signal) {
    if (routeFromPath(location.pathname)?.page !== 'list') fail('请在课程学习目录页使用全部章节功能。');
    if (!state.queue.length) {
      const queue = readChapterList();
      if (!queue.length) fail('当前目录没有读取到作业章节。全课程导出请切换到“学习内容”并等待目录加载；若需考试，请先勾选包含考试。');
      state.queue = queue;
      state.options = { includeExams: examCheckbox.checked };
      state.returnUrl = location.href;
    }
    state.running = true;
    state.queueMode = true;
    save();
    if (/[?&]tab=unfinished(?:&|$)/.test(location.search)) {
      setStatus('队列已建立：当前是“未完成”目录', '已完成且不在此列表中的章节不会被自动加入。需要全课程时请切换到全量目录。');
      await sleep(800);
    }
    await openNext(signal);
  }

  async function execute(task) {
    if (!initialCourseHere()) {
      showCourseChange();
      refresh();
      return;
    }
    if (controller || !state) return;
    controller = new AbortController();
    refresh();
    try {
      for (;;) {
        try {
          await task(controller.signal);
          break;
        } catch (error) {
          if (error.name !== 'VerificationRequired') throw error;
          setStatus('等待人工完成安全核验…', '不会自动操作核验。你完成后，脚本将自动从断点继续；也可点击“停止”。');
          await waitForVerification(controller.signal);
          setStatus('核验已完成，正在自动恢复…', '已保存的题目和原队列模式均已保留。');
        }
      }
    } catch (error) {
      if (error.name === 'AbortError') {
        if (initialCourseHere()) setStatus('已停止，进度已保留。', '可从当前题或目录继续。');
      } else {
        state.running = false;
        if (state.activeKey && state.chapters[state.activeKey]) {
          state.chapters[state.activeKey].status = 'error';
          state.chapters[state.activeKey].error = error.message;
        }
        try { save(); } catch { /* 保留原始错误。 */ }
        setStatus(`已停止：${error.message}`, '已保存的章节和题目仍可下载。排除页面问题后可继续。');
        console.error('[雨课堂题库导出器]', error);
      }
    } finally {
      controller = null;
      refresh();
    }
  }

  currentButton.addEventListener('click', () => execute(async signal => {
    if (routeFromPath(location.pathname)?.page === 'exam') return runExam(signal);
    const id = routeFromPath(location.pathname)?.exerciseId || null;
    const resumeQueue = shouldResumeQueue(state, id);
    state.running = true;
    state.queueMode = resumeQueue;
    state.activeKey = id;
    save();
    await runChapter(signal, resumeQueue);
  }));

  allButton.addEventListener('click', () => execute(startAll));

  stopButton.addEventListener('click', () => {
    if (!state) return;
    state.running = false;
    try { save(); } catch (error) { setStatus(`停止时保存失败：${error.message}`); }
    controller?.abort();
    setStatus('已停止，进度已保留。');
    refresh();
  });

  downloadButton.addEventListener('click', () => {
    if (!initialCourseHere()) {
      showCourseChange();
      refresh();
      return;
    }
    if (!state) return;
    const position = new Map(state.queue.map((item, index) => [item.key, index]));
    const chapters = Object.values(state.chapters).sort((left, right) =>
      (position.get(left.key) ?? 100000) - (position.get(right.key) ?? 100000) || left.key.localeCompare(right.key));
    const output = {
      format: 'yuketang-question-bank',
      version: 1,
      courseId,
      createdAt: state.createdAt,
      exportedAt: new Date().toISOString(),
      sourceDirectory: state.returnUrl || null,
      options: state.options,
      chapters,
      summary: summarize(chapters),
    };
    const blob = new Blob([JSON.stringify(output, null, 2) + '\n'], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `yuketang-${courseId}-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus('JSON 下载已触发。', `共 ${output.summary.questions} 题；缺答案 ${output.summary.missing} 题。`);
  });

  clearButton.addEventListener('click', () => {
    if (!initialCourseHere()) {
      showCourseChange();
      refresh();
      return;
    }
    if (!state || controller) return;
    if (!window.confirm('确定清空本课程的导出队列、断点和已抓取题目吗？已下载的 JSON 不受影响。')) return;
    localStorage.removeItem(storageKey);
    state = newState();
    setStatus('本课程进度已清空。');
    refresh();
  });

  let displayedPath = location.pathname;
  let courseChangeShown = false;
  setInterval(() => {
    if (displayedPath === location.pathname) return;
    displayedPath = location.pathname;
    const sameCourse = initialCourseHere();
    if (!sameCourse) {
      if (state?.running) {
        state.running = false;
        try { save(); } catch (error) { console.error('[雨课堂题库导出器] 跨课程停止时保存失败', error); }
      }
      controller?.abort();
      showCourseChange();
      courseChangeShown = true;
    } else if (courseChangeShown) {
      courseChangeShown = false;
      setStatus('已返回原课程，可继续操作。', state?.queue?.length
        ? `已有 ${state.queue.length} 章队列，可继续或下载。`
        : '建议先导出当前一章，检查 JSON 后再运行全课程队列。');
    }
    refresh();
  }, 500);

  function startRunningResume() {
    if (!state.running) return;
    if (isExamPage) {
      // 考试导出本身一次性完成且只读，不在页面加载后自动运行，仅清理遗留 running 标记。
      state.running = false;
      save();
      return;
    }
    setTimeout(() => {
      if (!state.running) return;
      execute(async signal => {
        const current = routeFromPath(location.pathname);
        if (current?.page === 'list') {
          if (!state.queueMode) fail('单章任务已离开习题页面，请返回原章节继续。');
          return openNext(signal);
        }
        if (current?.page === 'exercise') {
          if (!state.activeKey || state.activeKey !== current.exerciseId) {
            if (!state.queueMode) fail('当前页面不是中断前的章节，请返回原章节继续。');
            if (!state.returnUrl) fail('队列返回地址缺失，已停止。');
            location.assign(state.returnUrl);
            return;
          }
          return runChapter(signal, state.queueMode);
        }
        if (state.returnUrl) location.assign(state.returnUrl);
      });
    }, 1200);
  }

  try {
    if (isExamPage) {
      // 课程号与试卷标题来自考试页 Vuex，就绪前不读写 localStorage 进度。
      setStatus('正在读取考试信息…', '只读导出，不会点击选项、交卷或刷新页面。');
      refresh();
      const until = Date.now() + 20000;
      const timer = setInterval(() => {
        try {
          const store = examStoreState();
          if (!store?.coverInfo) {
            if (Date.now() >= until) {
              clearInterval(timer);
              setStatus('读取考试信息超时。', '请确认试卷已加载；也可在试卷加载完成后重新注入导出器。');
            }
            return;
          }
          clearInterval(timer);
          const meta = examMetaFromStore(store, document.querySelector('.header-title')?.textContent);
          courseId = meta.courseId;
          storageKey = `yuketang-question-exporter:v1:${courseId}:exam:${initialRoute.examId}`;
          courseNode.textContent = `${courseId}（考试 ${initialRoute.examId}）`;
          state = loadState();
          state.courseId = courseId;
          startRunningResume();
          setStatus('就绪：考试页只读导出。', '点击“导出本考试（只读）”读取整卷，完成后点“下载 JSON”；不会点选项或交卷。');
          refresh();
        } catch (error) {
          clearInterval(timer);
          setStatus(`读取考试信息失败：${error.message}`);
          console.error('[雨课堂题库导出器]', error);
        }
      }, 200);
      return;
    }
    state = loadState();
    setStatus('就绪：只读导出，不会提交答案。', state.queue.length ? `已有 ${state.queue.length} 章队列，可继续或下载。` : '建议先导出当前一章，检查 JSON 后再运行全课程队列。');
    refresh();
    startRunningResume();
  } catch (error) {
    setStatus(`读取本地进度失败：${error.message}`, '未修改原数据。请备份或清理此课程的 localStorage 后重试。');
    console.error('[雨课堂题库导出器]', error);
    refresh();
  }
  } catch (error) {
    showBootstrapError(error);
  }
})();
