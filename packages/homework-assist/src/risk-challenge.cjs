const RiskChallengeSolver = (() => {
  'use strict';

  // 与雨课堂“随机轨迹核验”canvas 圆点填充色一致：起（蓝）、1/2/3（紫）、终（绿）。
  const COLORS = [
    ['blue', [22, 119, 255]],
    ['purple', [114, 46, 209]],
    ['green', [56, 158, 13]],
  ];
  const MIN_BLOB_PIXELS = 200;
  const CANVAS_WIDTH = 340;
  const CANVAS_HEIGHT = 220;

  function defaultSleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  function findChallenge(doc = document) {
    const host = doc.getElementById?.('homework-automation-risk-challenge')
      || doc.querySelector?.('[data-risk-target="challenge"]');
    if (!host || !host.shadowRoot) return null;
    const backdrop = host.shadowRoot.querySelector('.backdrop');
    const canvas = host.shadowRoot.querySelector('canvas');
    const statusEl = host.shadowRoot.querySelector('.status');
    if (!backdrop || !canvas || !canvas.isConnected) return null;
    const rect = backdrop.getBoundingClientRect();
    const style = doc.defaultView.getComputedStyle(backdrop);
    if (rect.width <= 0 || rect.height <= 0 || style.display === 'none' || style.visibility === 'hidden') return null;
    return { host, canvas, statusEl };
  }

  // 对未开始拖动时的干净画布按填充色做连通块分析，返回圆心坐标（画布 340x220 坐标系）。
  function locateCenters(canvas) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const { data } = ctx.getImageData(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    const matches = (i, rgb) => Math.abs(data[i] - rgb[0]) <= 4
      && Math.abs(data[i + 1] - rgb[1]) <= 4
      && Math.abs(data[i + 2] - rgb[2]) <= 4;
    const visited = new Uint8Array(CANVAS_WIDTH * CANVAS_HEIGHT);
    const groups = { blue: [], purple: [], green: [] };

    for (let y = 0; y < CANVAS_HEIGHT; y++) {
      for (let x = 0; x < CANVAS_WIDTH; x++) {
        const idx = y * CANVAS_WIDTH + x;
        if (visited[idx]) continue;
        const found = COLORS.find(([, rgb]) => matches(idx * 4, rgb));
        if (!found) continue;
        const kind = found[0];
        const rgb = found[1];
        const stack = [idx];
        visited[idx] = 1;
        let sumX = 0;
        let sumY = 0;
        let count = 0;
        while (stack.length) {
          const cur = stack.pop();
          const cx = cur % CANVAS_WIDTH;
          const cy = Math.floor(cur / CANVAS_WIDTH);
          sumX += cx;
          sumY += cy;
          count += 1;
          for (const [nx, ny] of [[cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1]]) {
            if (nx < 0 || nx >= CANVAS_WIDTH || ny < 0 || ny >= CANVAS_HEIGHT) continue;
            const nidx = ny * CANVAS_WIDTH + nx;
            if (visited[nidx] || !matches(nidx * 4, rgb)) continue;
            visited[nidx] = 1;
            stack.push(nidx);
          }
        }
        if (count >= MIN_BLOB_PIXELS) groups[kind].push({ x: sumX / count, y: sumY / count });
      }
    }

    if (groups.blue.length !== 1 || groups.purple.length !== 3 || groups.green.length !== 1) return null;
    groups.purple.sort((a, b) => a.x - b.x);
    return { start: groups.blue[0], checkpoints: groups.purple, finish: groups.green[0] };
  }

  function buildSegmentPoints(from, to, random) {
    const dist = Math.hypot(to.x - from.x, to.y - from.y);
    const steps = Math.max(15, Math.round(dist / 3.4));
    const nx = dist > 0 ? -(to.y - from.y) / dist : 0;
    const ny = dist > 0 ? (to.x - from.x) / dist : 0;
    const bow = (random() * 12) - 6;
    const points = [];
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const ease = t * t * (3 - 2 * t);
      const jitter = s === steps ? 0 : (random() - 0.5) * 1.5;
      const offset = (Math.sin(Math.PI * ease) * bow) + jitter;
      points.push({
        x: from.x + ((to.x - from.x) * ease) + (nx * offset),
        y: from.y + ((to.y - from.y) * ease) + (ny * offset),
      });
    }
    return points;
  }

  // 模拟一次完整轨迹。返回 true 表示弹窗已移除（核验通过或已被外部关闭）；false 表示本次未通过。
  async function solve(target, options = {}) {
    const { signal = null, sleep = defaultSleep, random = Math.random, isContextValid = () => true } = options;
    const { host, canvas, statusEl } = target;
    const centers = locateCenters(canvas);
    if (!centers || !host.isConnected) return false;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;

    const view = canvas.ownerDocument.defaultView || window;
    const pointerId = Math.floor(random() * 50000) + 100;
    const toClient = point => ({
      clientX: rect.left + (point.x / CANVAS_WIDTH) * rect.width,
      clientY: rect.top + (point.y / CANVAS_HEIGHT) * rect.height,
    });
    const fire = (type, point, buttons) => {
      canvas.dispatchEvent(new view.PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        pointerId,
        pointerType: 'mouse',
        isPrimary: true,
        button: 0,
        buttons,
        ...toClient(point),
      }));
    };
    const checkContext = () => {
      signal?.throwIfAborted();
      if (!isContextValid()) throw new Error('页面已切换，停止核验操作。');
    };

    // 合成 PointerEvent 对应的 pointerId 在浏览器中不活跃，直接调用原生 setPointerCapture 会抛 NotFoundError。
    const hadOwnCapture = Object.prototype.hasOwnProperty.call(canvas, 'setPointerCapture');
    const ownCapture = canvas.setPointerCapture;
    canvas.setPointerCapture = () => {};
    try {
      checkContext();
      const initialStatus = statusEl ? statusEl.textContent : null;
      fire('pointerdown', centers.start, 1);
      await sleep(60);
      if (!host.isConnected) return true;
      if (statusEl && statusEl.textContent === initialStatus) {
        // 按下未生效（如画布刚好刷新换点）：用 pointercancel 复位内部状态，避免 pointerup 白扣一次尝试次数。
        canvas.dispatchEvent(new view.PointerEvent('pointercancel', {
          bubbles: true, cancelable: true, composed: true, pointerId, pointerType: 'mouse',
        }));
        return false;
      }

      const waypoints = [centers.start, ...centers.checkpoints, centers.finish];
      let previous = centers.start;
      for (let segment = 1; segment < waypoints.length; segment++) {
        const next = waypoints[segment];
        const points = buildSegmentPoints(previous, next, random);
        for (const point of points) {
          checkContext();
          fire('pointermove', point, 1);
          await sleep(20 + random() * 14);
          if (!host.isConnected) return true;
        }
        if (segment < waypoints.length - 1) {
          fire('pointermove', next, 1);
          await sleep(15 + random() * 20);
        }
        previous = next;
      }

      checkContext();
      fire('pointerup', centers.finish, 0);
      await sleep(120);
      return !host.isConnected;
    } catch (error) {
      // 主动中止时不点击终点、不触发判错；用 pointercancel 清理页面内部的按下状态，避免残留 pointerId 卡死后续手动滑动。
      try {
        if (host.isConnected) canvas.dispatchEvent(new view.PointerEvent('pointercancel', {
          bubbles: true, cancelable: true, composed: true, pointerId, pointerType: 'mouse',
        }));
      } catch { /* 忽略清理异常 */ }
      throw error;
    } finally {
      if (hadOwnCapture) canvas.setPointerCapture = ownCapture;
      else delete canvas.setPointerCapture;
    }
  }

  return { findChallenge, locateCenters, buildSegmentPoints, solve };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = RiskChallengeSolver;
