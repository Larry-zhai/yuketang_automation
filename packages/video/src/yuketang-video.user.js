// ==UserScript==
// @name         雨课堂未完成视频连播
// @namespace    yuketang-video-queue
// @version      1.2.6
// @description  按当前列表顺序以 2 倍速播放课程 33801187 的未完成视频
// @match        https://www.yuketang.cn/v2/web/studentLog/33801187*
// @match        https://www.yuketang.cn/ai-workspace/lms-graph/33801187/video/*
// @match        https://www.yuketang.cn/v2/web/ai-workspace/lms-graph/33801187/video/*
// @match        https://www.yuketang.cn/v2/web/xcloud/video-student/33801187/*
// @run-at       document-idle
// @noframes
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  const coursePath = '/v2/web/studentLog/33801187';
  const courseUrl = coursePath + '?university_id=2813&platform_id=3&classroom_id=33801187&content_url=&tab=unfinished';
  const videoPath = /^(?:(?:\/v2\/web)?\/ai-workspace\/lms-graph\/33801187\/video|\/v2\/web\/xcloud\/video-student\/33801187)\/\d+\/?$/;
  const storageKey = 'yuketang-video-queue:33801187';
  const loadTimeout = 45_000;
  const endDelay = 2_500;
  const playbackRate = 2;
  const blockingOverlay = [
    '.c-question-mask',
    '.video-question-board-exercise-item-ai',
    '.el-message-box__wrapper',
    '.el-dialog__wrapper',
    '[role="dialog"][aria-modal="true"]',
  ].join(', ');

  let queue = readQueue();
  if (location.pathname !== coursePath && (!queue || !videoPath.test(location.pathname))) return;

  let player = null;
  let navigationDeadline = 0;
  let loadDeadline = Date.now() + loadTimeout;
  let notice = '';
  const panel = createPanel();

  function readQueue() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey));
      if (saved?.version !== 1 || !Array.isArray(saved.items) ||
          !['list', 'opening', 'playing'].includes(saved.phase) ||
          !Number.isInteger(saved.index) || saved.index < 0 || saved.index >= saved.items.length ||
          !Number.isInteger(saved.played) || saved.played < 0 || saved.played > saved.index ||
          !saved.items.every(item => typeof item?.key === 'string' && typeof item.title === 'string')) {
        return null;
      }
      return saved;
    } catch {
      return null;
    }
  }

  function saveQueue(next) {
    sessionStorage.setItem(storageKey, JSON.stringify(next));
    queue = next;
  }

  function pageKind() {
    if (location.pathname === coursePath && new URLSearchParams(location.search).get('tab') === 'unfinished') {
      return 'list';
    }
    return videoPath.test(location.pathname) ? 'video' : '';
  }

  function isVisible(element) {
    return Boolean(element?.getClientRects().length &&
      element.ownerDocument.defaultView?.getComputedStyle(element).visibility === 'visible');
  }

  function readVideoList() {
    const root = document.querySelector('.unfinished-study-host');
    if (!isVisible(root)) return null;

    const list = root.querySelector('.unfinished-study__list');
    if (!list) {
      return root.querySelector('.unfinished-study__state-empty') ? [] : null;
    }

    const videos = [];
    for (const row of list.querySelectorAll(':scope > li.unfinished-study__item')) {
      const type = row.querySelector('.unfinished-study__type-text')?.textContent.trim();
      if (type !== '视频' && type !== 'Video') continue;
      const title = row.querySelector('.unfinished-study__item-title[data-title-key]');
      const button = row.querySelector('button.unfinished-study__arrow');
      if (button?.disabled) continue;

      const key = title?.dataset.titleKey?.trim();
      if (!key || !button || videos.some(item => item.key === key)) {
        throw new Error('无法唯一识别列表中的视频条目。');
      }
      videos.push({ key, title: title.textContent.trim(), button });
    }
    return videos;
  }

  function createPanel() {
    const host = document.createElement('aside');
    host.id = 'ykt-video-queue';
    host.hidden = true;
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host { position: fixed; right: 18px; bottom: 18px; z-index: 10000; }
        :host([hidden]), [hidden] { display: none !important; }
        section {
          width: max-content; max-width: min(320px, calc(100vw - 36px));
          padding: 12px 14px; box-sizing: border-box; border: 1px solid #d5dce8;
          border-radius: 10px; background: #fff; color: #17263c;
          box-shadow: 0 4px 20px #17263c20; font: 14px/1.5 system-ui, sans-serif;
        }
        p { margin: 0 0 8px; overflow-wrap: anywhere; }
        button, a {
          display: inline-block; border: 1px solid #c5d1e1; border-radius: 6px;
          padding: 5px 9px; background: #fff; color: #17457b;
          font: inherit; text-decoration: none; cursor: pointer;
        }
        [data-start], [data-resume] { background: #175cc4; color: #fff; border-color: #175cc4; }
      </style>
      <section aria-label="雨课堂视频连播">
        <p role="status"></p>
        <button type="button" data-start>开始连播</button>
        <button type="button" data-resume>继续播放</button>
        <button type="button" data-stop>停止连播</button>
        <a data-back href="${courseUrl}">返回未完成列表</a>
      </section>`;
    document.body.append(host);

    const status = shadow.querySelector('[role="status"]');
    const start = shadow.querySelector('[data-start]');
    const resume = shadow.querySelector('[data-resume]');
    const stop = shadow.querySelector('[data-stop]');
    const back = shadow.querySelector('[data-back]');
    start.addEventListener('click', startQueue);
    resume.addEventListener('click', () => {
      const documents = playerDocuments();
      if (player && queue?.phase === 'playing' && queue.playerPath === location.pathname &&
          findVideo(documents) === player.video && !hasOverlay(documents)) {
        tryPlay(player);
      }
    });
    stop.addEventListener('click', () => finish('已停止连播。', true));

    return { host, status, start, resume, stop, back };
  }

  function render(message, needsClick = false) {
    const page = pageKind();
    panel.host.hidden = !page || (page === 'video' && !queue && !notice);
    if (panel.host.hidden) return;
    if (panel.status.textContent !== message) panel.status.textContent = message;
    panel.start.hidden = page !== 'list' || Boolean(queue);
    panel.resume.hidden = !queue || !needsClick;
    panel.stop.hidden = !queue;
    panel.back.hidden = page !== 'video' || Boolean(queue);
  }

  function releasePlayer() {
    player?.events.abort();
    player = null;
  }

  function finish(message, pause = false) {
    try {
      sessionStorage.removeItem(storageKey);
    } catch (error) {
      console.warn('[雨课堂视频连播] 无法清理会话', error);
    }
    if (pause) player?.video.pause();
    releasePlayer();
    queue = null;
    navigationDeadline = 0;
    notice = message;
    render(notice);
  }

  function completeQueue(played) {
    const unavailable = queue.items.length - played;
    const suffix = unavailable ? `，另有 ${unavailable} 个已不在未完成列表中或暂不可打开` : '';
    finish(`连播结束，已播完 ${played} 个视频${suffix}。`);
  }

  function startQueue() {
    if (pageKind() !== 'list' || queue) return;
    try {
      const videos = readVideoList();
      if (!videos?.length) {
        notice = videos ? '当前列表没有可打开的未完成视频。' : '请等未完成列表加载后再开始。';
        render(notice);
        return;
      }
      saveQueue({
        version: 1,
        items: videos.map(({ key, title }) => ({ key, title })),
        index: 0,
        played: 0,
        phase: 'list',
      });
      loadDeadline = Date.now() + loadTimeout;
      openNextVideo(videos);
    } catch (error) {
      showError(error);
    }
  }

  function showError(error) {
    console.warn('[雨课堂视频连播]', error);
    finish(error instanceof DOMException ? '无法保存或打开连播会话，请刷新页面后重试。' : error.message);
  }

  function openNextVideo(videos) {
    const available = new Map(videos.map(item => [item.key, item]));
    for (let index = queue.index; index < queue.items.length; index++) {
      const target = available.get(queue.items[index].key);
      if (!target) continue;

      const deadline = Date.now() + loadTimeout;
      saveQueue({ ...queue, index, phase: 'opening', deadline });
      navigationDeadline = deadline;
      render(`正在打开 ${index + 1}/${queue.items.length} · ${target.title}`);
      target.button.click();
      return;
    }
    completeQueue(queue.played);
  }

  function playerDocuments() {
    const documents = [document];
    // 学习空间先加载同源工作区，工作区可以再嵌入站点的视频页。
    for (const parent of documents) {
      for (const frame of parent.querySelectorAll('iframe#ai-workspace-spa, iframe[src*="/xcloud/video-student/33801187/"]')) {
        if (!isVisible(frame)) continue;
        const child = frame.contentDocument;
        if (child && videoPath.test(child.location?.pathname || '')) documents.push(child);
      }
    }
    return documents;
  }

  function hasOverlay(documents) {
    return documents.some(doc => [...doc.querySelectorAll(blockingOverlay)].some(isVisible));
  }

  function findVideo(documents) {
    const videos = documents.flatMap(doc => [...doc.querySelectorAll('video')].filter(isVisible));
    const primary = videos.filter(video => video.closest('.video-main'));
    const candidates = primary.length ? primary : videos;
    return candidates.length === 1 ? candidates[0] : null;
  }

  function activateSpeedMenu(button) {
    const view = button.ownerDocument.defaultView;
    const rect = button.getBoundingClientRect();
    const event = {
      bubbles: true,
      cancelable: true,
      view,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
      buttons: 0,
    };
    button.dispatchEvent(new view.MouseEvent('mouseover', event));
    // XTPlayer 只有检测到 mousemove 位移后，才会接受倍速选项的点击。
    button.dispatchEvent(new view.MouseEvent('mousemove', { ...event, clientX: event.clientX + 1 }));
  }

  function selectPlaybackRate(binding) {
    if (binding.video.playbackRate === playbackRate) return 'ready';
    if (Date.now() - binding.rateActionAt < 600) return 'pending';

    const button = binding.video.ownerDocument.querySelector('xt-speedbutton.xt_video_player_speed');
    const target = button?.querySelector(`li[data-speed="${playbackRate}"]`);
    if (!button || !target) return 'missing';

    activateSpeedMenu(button);
    // 直接调用播放器自己的选项处理器，同步菜单文字、内部配置和 video 倍速。
    target.click();
    binding.rateActionAt = Date.now();
    return binding.video.playbackRate === playbackRate ? 'ready' : 'pending';
  }

  function watchVideo(video) {
    const attempted = Boolean(player?.attempted) || !video.paused;
    releasePlayer();
    const binding = {
      video,
      events: new AbortController(),
      readyAt: 0,
      attempted,
      needsClick: false,
      endedAt: 0,
      rateActionAt: 0,
    };
    player = binding;
    const options = { signal: binding.events.signal };
    video.addEventListener('play', () => {
      binding.attempted = true;
      binding.needsClick = false;
      binding.endedAt = 0;
    }, options);
    const recordEnd = () => {
      if (video.ended && Number.isFinite(video.duration) && video.duration > 0 &&
          video.currentTime >= video.duration - 0.25) {
        binding.endedAt ||= Date.now();
      }
    };
    video.addEventListener('ended', recordEnd, options);
    recordEnd();
  }

  function tryPlay(binding) {
    binding.attempted = true;
    binding.needsClick = false;
    binding.video.play().catch(error => {
      if (player !== binding || !queue) return;
      if (error.name === 'NotAllowedError') {
        binding.needsClick = true;
      } else if (error.name !== 'AbortError') {
        finish('播放器无法开始播放，请检查当前视频。');
      }
    });
  }

  function advance() {
    const played = queue.played + 1;
    const index = queue.index + 1;
    if (index === queue.items.length) {
      completeQueue(played);
      return;
    }

    saveQueue({ ...queue, index, played, phase: 'list' });
    navigationDeadline = Date.now() + loadTimeout;
    releasePlayer();
    render('视频已播完，正在打开下一项。');
    location.replace(courseUrl);
  }

  function updateVideo() {
    const documents = playerDocuments();
    const candidate = findVideo(documents);
    if (candidate && candidate !== player?.video) watchVideo(candidate);
    if (player && (!player.video.isConnected || !documents.includes(player.video.ownerDocument))) {
      releasePlayer();
      loadDeadline = Date.now() + loadTimeout;
    }

    const item = queue.items[queue.index];
    const label = `${queue.index + 1}/${queue.items.length} · ${item.title}`;
    if (hasOverlay(documents)) {
      if (player) player.attempted = true;
      render(`等待处理播放器提示 · ${label}`);
      return;
    }
    if (player?.video.error) {
      finish('当前视频加载失败，连播已停止。');
      return;
    }
    if (!candidate || !player || player.video.readyState < HTMLMediaElement.HAVE_METADATA) {
      if (Date.now() >= loadDeadline) {
        finish('未找到可播放的课程视频，连播已停止。');
      } else {
        render(`正在等待播放器 · ${label}`);
      }
      return;
    }

    if (player.endedAt && Date.now() - player.endedAt >= endDelay) {
      advance();
      return;
    }

    const rateState = selectPlaybackRate(player);
    const actualRate = player.video.playbackRate;
    const rateLabel = Number.isInteger(actualRate) ? actualRate : actualRate.toFixed(2);

    // 让站点先应用续播位置。每节只尝试一次自动启动，之后保留播放器的暂停状态。
    player.readyAt ||= Date.now();
    if (!player.attempted && !player.video.seeking && Date.now() - player.readyAt >= 1_200) {
      tryPlay(player);
    }

    if (player.needsClick) {
      render(`浏览器需要点一下继续播放 · ${label}`, true);
    } else if (player.endedAt) {
      render(`视频已播完 · ${label}`);
    } else if (!player.video.paused && rateState === 'missing') {
      render(`未识别播放器倍速菜单 · 当前 ${rateLabel}x · ${label}`);
    } else if (!player.video.paused && rateState === 'pending') {
      render(`正在通过播放器设置 2 倍速 · 当前 ${rateLabel}x · ${label}`);
    } else if (!player.video.paused) {
      render(`正在播放 · 播放器实际倍速 ${rateLabel}x · ${label}`);
    } else {
      render(`${player.attempted ? '已暂停，可通过播放器继续' : '正在准备播放'} · ${label}`);
    }
  }

  function tick() {
    const page = pageKind();
    if (navigationDeadline) {
      if (Date.now() >= navigationDeadline) finish('页面跳转超时，连播已停止。');
      return;
    }
    if (!queue) {
      render(notice || '按当前未完成列表顺序连播视频。');
      return;
    }
    if (page === 'list' && queue.phase === 'list') {
      const videos = readVideoList();
      if (videos) {
        openNextVideo(videos);
      } else if (Date.now() >= loadDeadline) {
        finish('未完成列表加载超时，连播已停止。');
      } else {
        render('正在加载未完成列表。');
      }
      return;
    }
    if (page === 'video' && queue.phase === 'opening' && Date.now() < queue.deadline) {
      saveQueue({ ...queue, phase: 'playing', playerPath: location.pathname });
    }
    if (page === 'video' && queue.phase === 'playing' && queue.playerPath === location.pathname) {
      updateVideo();
      return;
    }
    finish('当前页面与连播队列不一致，请返回未完成列表重新开始。');
  }

  function update() {
    try {
      tick();
    } catch (error) {
      showError(error);
    }
  }

  addEventListener('pageshow', event => {
    if (!event.persisted) return;
    releasePlayer();
    queue = readQueue();
    navigationDeadline = 0;
    loadDeadline = Date.now() + loadTimeout;
    update();
  });
  update();
  setInterval(update, 400);
})();
