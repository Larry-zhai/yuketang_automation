const assert = require('node:assert/strict');
const test = require('node:test');
const { locateCenters, solve } = require('../src/risk-challenge.cjs');

const W = 340;
const H = 220;

// 构造与雨课堂 46428 chunk 判定逻辑一致的模拟 canvas 与事件环境。
function createChallenge({ autoLikeEnabled = true, minDurationMs = 500, minMovePoints = 10 } = {}) {
  const state = {
    now: 10000,
    start: { x: 28, y: 40 + Math.random() * 120 },
    checkpoints: [{ x: 90, y: 45 + Math.random() * 120 }, { x: 165, y: 45 + Math.random() * 120 }, { x: 240, y: 45 + Math.random() * 120 }],
    finish: { x: 312, y: 40 + Math.random() * 120 },
    status: '请从“起”点开始。',
    active: null,
    attempts: 0,
    passed: false,
    isConnected: true,
    movesReceived: 0,
    cancelCount: 0,
    pointerUpCount: 0,
  };

  function draw() {
    const data = new Uint8ClampedArray(W * H * 4);
    // 背景色 #f7f9fc
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 247; data[i + 1] = 249; data[i + 2] = 252; data[i + 3] = 255;
    }
    const dot = (center, [r, g, b]) => {
      for (let y = Math.max(0, Math.floor(center.y - 17)); y <= Math.min(H - 1, Math.ceil(center.y + 17)); y++) {
        for (let x = Math.max(0, Math.floor(center.x - 17)); x <= Math.min(W - 1, Math.ceil(center.x + 17)); x++) {
          if (Math.hypot(x - center.x, y - center.y) <= 16.5) {
            const i = (y * W + x) * 4;
            data[i] = r; data[i + 1] = g; data[i + 2] = b;
          }
        }
      }
    };
    dot(state.start, [22, 119, 255]);
    state.checkpoints.forEach(p => dot(p, [114, 46, 209]));
    dot(state.finish, [56, 158, 13]);
    return data;
  }

  class FakePointerEvent {
    constructor(type, init) {
      this.type = type;
      Object.assign(this, init);
    }
  }

  const listeners = {
    pointerdown(e) {
      const pt = toCanvas(e);
      if (Math.hypot(pt.x - state.start.x, pt.y - state.start.y) > 28) {
        state.status = '请从“起”点附近开始。';
        return;
      }
      canvas.setPointerCapture(e.pointerId); // 原生的这个调用对合成 pointerId 会抛错
      state.active = { startedAtMs: state.now, pointerId: e.pointerId, points: [pt], nextCheckpoint: 0 };
      state.status = '按住并依次经过 1、2、3，最后到“终”点松开。';
    },
    pointermove(e) {
      if (!state.active || e.pointerId !== state.active.pointerId) return;
      const pt = toCanvas(e);
      state.active.points.push(pt);
      state.movesReceived += 1;
      const next = state.checkpoints[state.active.nextCheckpoint];
      if (next && Math.hypot(pt.x - next.x, pt.y - next.y) <= 28) state.active.nextCheckpoint += 1;
    },
    pointerup(e) {
      if (!state.active || e.pointerId !== state.active.pointerId) return;
      state.pointerUpCount += 1;
      const pt = toCanvas(e);
      state.active.points.push(pt);
      const duration = state.now - state.active.startedAtMs;
      const pathLength = state.active.points.slice(1).reduce((sum, p, idx) => {
        const prev = state.active.points[idx];
        return sum + Math.hypot(p.x - prev.x, p.y - prev.y);
      }, 0);
      const ok = state.active.nextCheckpoint === state.checkpoints.length
        && Math.hypot(pt.x - state.finish.x, pt.y - state.finish.y) <= 30
        && state.active.points.length >= minMovePoints
        && duration >= minDurationMs
        && pathLength >= 180;
      const autoLike = ok && autoLikeEnabled
        && state.active.points.length <= 40 && duration <= 2000;
      state.attempts += 1;
      if (ok && !autoLike) {
        state.passed = true;
        state.active = null;
        state.isConnected = false;
        host.isConnected = false;
        return;
      }
      state.active = null;
      if (state.attempts >= 3) {
        state.isConnected = false;
        host.isConnected = false;
        return;
      }
      // 失败后平台重绘新点位
      state.start = { x: 28, y: 50 + Math.random() * 120 };
      state.checkpoints = [{ x: 90, y: 45 + Math.random() * 130 }, { x: 165, y: 45 + Math.random() * 130 }, { x: 240, y: 45 + Math.random() * 130 }];
      state.finish = { x: 312, y: 50 + Math.random() * 120 };
      state.status = `核验未通过，还可尝试 ${3 - state.attempts} 次。`;
      buffer = draw();
    },
    pointercancel() {
      state.cancelCount += 1;
      state.active = null;
      state.status = '操作已中断，请重新开始。';
    },
  };

  function toCanvas(e) {
    return { x: (e.clientX - rect.left) / rect.width * 340, y: (e.clientY - rect.top) / rect.height * 220 };
  }

  const rect = { left: 475, top: 356.8, width: 342, height: 222 }; // 含 1px 边框，与真实 getBoundingClientRect 一致
  let buffer = draw();
  const nativeSetPointerCapture = () => { throw new Error('NotFoundError: No active pointer with the given id'); };
  const canvas = {
    setPointerCapture: nativeSetPointerCapture,
    isConnected: true,
    getContext: () => ({ getImageData: () => ({ data: buffer }) }),
    getBoundingClientRect: () => rect,
    dispatchEvent(event) { listeners[event.type]?.(event); return true; },
    ownerDocument: { defaultView: { PointerEvent: FakePointerEvent } },
  };
  const host = { isConnected: true };
  const statusEl = { get textContent() { return state.status; }, set textContent(v) { state.status = v; } };
  return { state, canvas, host, statusEl, nativeSetPointerCapture, toCanvas, redraw: () => { buffer = draw(); } };
}

function makeClock() {
  let current = 10000;
  return {
    now: () => current,
    sleep: async ms => { current += ms; },
    advance: ms => { current += ms; },
  };
}

// 把虚拟时钟绑定到 challenge 的判定时间戳上
function bindClock(harness, clock) {
  Object.defineProperty(harness.state, 'now', { get: clock.now });
}

test('locateCenters 按颜色识别起点、按 x 顺序识别 1/2/3 检查点和终点', () => {
  const harness = createChallenge();
  // 故意让检查点 y 高度顺序颠倒，验证不是按 y 而是按 x 排 1/2/3
  harness.state.checkpoints = [{ x: 90, y: 170 }, { x: 165, y: 60 }, { x: 240, y: 120 }];
  harness.redraw();
  const centers = locateCenters(harness.canvas);
  assert.ok(centers);
  assert.ok(Math.abs(centers.start.x - 28) < 1 && Math.abs(centers.start.y - harness.state.start.y) < 1);
  assert.ok(Math.abs(centers.checkpoints[0].y - 170) < 1);
  assert.ok(Math.abs(centers.checkpoints[1].y - 60) < 1);
  assert.ok(Math.abs(centers.checkpoints[2].y - 120) < 1);
  assert.ok(Math.abs(centers.finish.x - 312) < 1);
});

test('合成 PointerEvent 轨迹在开启 autoLike 判定时也能一次通过，并恢复 setPointerCapture', async () => {
  const harness = createChallenge({ autoLikeEnabled: true });
  const clock = makeClock();
  bindClock(harness, clock);
  const target = { host: harness.host, canvas: harness.canvas, statusEl: harness.statusEl };
  const ok = await solve(target, {
    sleep: clock.sleep,
    random: () => 0.5,
    isContextValid: () => true,
  });
  assert.equal(ok, true);
  assert.equal(harness.state.passed, true);
  assert.equal(harness.state.attempts, 1, '只应消耗 1 次平台核验次数');
  assert.ok(harness.state.movesReceived > 40, '移动点数应大于 autoLikeMaxMovePoints(40)');
  assert.equal(harness.canvas.setPointerCapture, harness.nativeSetPointerCapture, '结束后须恢复原 setPointerCapture');
});

test('失败换点后下一次 solve 重新读取新圆心并通过', async () => {
  const harness = createChallenge({ autoLikeEnabled: false, minDurationMs: 800 });
  const clock = makeClock();
  bindClock(harness, clock);
  const target = { host: harness.host, canvas: harness.canvas, statusEl: harness.statusEl };
  // 第一次故意让时长不足 800ms：临时缩短 sleep
  let firstCall = true;
  const shortSleep = async ms => { if (firstCall) clock.advance(Math.min(ms, 2)); else await clock.sleep(ms); };
  await solve(target, { sleep: shortSleep, random: () => 0.5 });
  firstCall = false;
  assert.equal(harness.state.passed, false);
  assert.equal(harness.state.attempts, 1);

  // 模拟平台换点后给出一组确定的新点位并重绘画布，验证第二次 solve 读取的是新像素而非旧缓存。
  const newY = [60, 175, 95];
  harness.state.checkpoints = harness.state.checkpoints.map((p, i) => ({ x: p.x, y: newY[i] }));
  harness.redraw();
  const movesBefore = harness.state.movesReceived;
  const ok = await solve(target, { sleep: clock.sleep, random: () => 0.5 });
  assert.equal(ok, true);
  assert.equal(harness.state.passed, true);
  assert.ok(harness.state.movesReceived - movesBefore > 40, '第二次 solve 重新绘制了轨迹');
});

test('中止信号触发时不点击终点、不消耗次数，并发送 pointercancel 清理页面状态', async () => {
  const harness = createChallenge();
  const clock = makeClock();
  bindClock(harness, clock);
  const controller = new AbortController();
  const target = { host: harness.host, canvas: harness.canvas, statusEl: harness.statusEl };
  const stepSleep = async ms => {
    clock.advance(ms);
    if (harness.state.movesReceived >= 10) controller.abort();
  };
  await assert.rejects(
    solve(target, { signal: controller.signal, sleep: stepSleep }),
    err => err?.name === 'AbortError' || /aborted/i.test(err?.message || ''),
  );
  assert.equal(harness.state.pointerUpCount, 0);
  assert.equal(harness.state.attempts, 0);
  assert.equal(harness.state.cancelCount, 1);
  assert.equal(harness.canvas.setPointerCapture, harness.nativeSetPointerCapture);
});
