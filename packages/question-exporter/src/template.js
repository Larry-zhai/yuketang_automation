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

  /*__EXPORTER_CORE__*/

  /*__SFNT_CODEC__*/

  const FONT_MAPS = /*__FONT_MAPS__*/{};
  const FONT_PROFILE = /*__FONT_PROFILE__*/null;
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

  /*__FONT_CONTEXT__*/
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
