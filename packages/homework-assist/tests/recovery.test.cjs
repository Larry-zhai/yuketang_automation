const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { buildHomeworkAssist } = require('../tools/build-homework.cjs');

function section(source, start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from, `无法提取恢复函数：${start}`);
  return source.slice(from, to);
}

function createHarness(source) {
  const state = {
    now: 0,
    interrupted: false,
    grades: ['未提交'],
    active: 1,
    route: { page: 'exercise', courseId: 'course', exerciseId: 'exercise' },
    challengePresent: false,
    submitGuardPresent: false,
    submitGuardDismissCalls: 0,
    onSolve: null,
    onSleep: null,
  };
  const context = vm.createContext({
    Date: { now: () => state.now },
    location: { pathname: '/course/exercise' },
    routeFromPath: () => state.route,
    pageInterrupted: () => state.interrupted,
    allDocuments: () => [{}],
    findRiskChallenge: () => (state.challengePresent ? { host: { isConnected: true } } : null),
    dismissSubmitGuard: () => {
      if (!state.submitGuardPresent) return false;
      state.submitGuardDismissCalls += 1;
      state.submitGuardPresent = false;
      state.interrupted = false;
      return true;
    },
    solveRiskChallenge: async challenge => {
      assert.equal(challenge.host.isConnected, true);
      const callsBefore = state.solveCalls || 0;
      state.solveCalls = callsBefore + 1;
      if (state.onSolve) return state.onSolve(state, callsBefore);
      state.interrupted = false;
      state.challengePresent = false;
      return true;
    },
    orders: () => state.grades.map((result, index) => ({
      grade: result,
      dataset: { order: String(index + 1) },
      classList: { contains: name => name === 'active' && state.active === index + 1 },
    })),
    grade: button => button.grade,
    status: { textContent: '' },
    detail: { textContent: '' },
    sleep: async ms => {
      state.now += ms;
      state.onSleep?.(state);
    },
    fail: message => { throw new Error(message); },
    assist: async () => {},
  });
  const functions = [
    section(source, '  function progressSignature(run) {', '  async function waitForRecovery(run) {'),
    section(source, '  async function waitForRecovery(run) {', '  function hasAnswer(kind, key) {'),
    section(source, '  async function assistWithRecovery(run) {', '  stop.onclick ='),
  ].join('\n');
  vm.runInContext(`${functions}\nglobalThis.recovery = { assistWithRecovery, waitForRecovery };`, context);
  return { state, context, recovery: context.recovery };
}

function createRun() {
  return {
    courseId: 'course',
    exerciseId: 'exercise',
    signal: { throwIfAborted() {} },
    submittedAtStart: [false],
  };
}

test('通用中断恢复使用同一运行上下文，阻断消失后继续', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'homework-recovery-'));
  const { outputPath } = buildHomeworkAssist(root);
  const source = fs.readFileSync(outputPath, 'utf8');
  assert.ok(source.includes("if (!run.submittedAtStart) run.submittedAtStart = orders(run).map(button => grade(button) !== '未提交');"));

  await test('阻断消失后恢复，且不重建 run 或已提交题基线', async () => {
    const { state, context, recovery } = createHarness(source);
    const run = createRun();
    let calls = 0;
    context.assist = async current => {
      assert.equal(current, run);
      calls++;
      if (calls === 1) {
        const error = new Error('临时阻断');
        error.recoverable = true;
        throw error;
      }
      assert.equal(current.submittedAtStart, run.submittedAtStart);
    };
    state.interrupted = true;
    state.onSleep = current => { if (current.now >= 200) current.interrupted = false; };
    await recovery.assistWithRecovery(run);
    assert.equal(calls, 2);
    assert.ok(state.now >= 500);
  });

  await test('提交无结果且无阻断时等待真实题目状态变化', async () => {
    const { state, context, recovery } = createHarness(source);
    const run = createRun();
    let calls = 0;
    context.assist = async () => {
      calls++;
      if (calls === 1) {
        const error = new Error('提交后尚无结果');
        error.recoverable = true;
        throw error;
      }
    };
    state.onSleep = current => {
      if (current.now === 200) assert.equal(calls, 1, '状态未变化时不应恢复或重复提交');
      if (current.now === 400) current.grades[0] = '全对';
    };
    await recovery.assistWithRecovery(run);
    assert.equal(calls, 2);
    assert.equal(state.grades[0], '全对');
  });

  await test('不可恢复错误在无阻断时直接抛出，不进入恢复循环', async () => {
    const { state, context, recovery } = createHarness(source);
    context.assist = async () => { throw new Error('第 1 题判为错误'); };
    await assert.rejects(recovery.assistWithRecovery(createRun()), /判为错误/);
    assert.equal(state.now, 0);
  });

  await test('阻断期间的操作失败在阻断未消失时按中断恢复', async () => {
    const { state, context, recovery } = createHarness(source);
    const run = createRun();
    let calls = 0;
    context.assist = async () => {
      calls++;
      if (calls === 1) throw new Error('第 1 题未能确认预选');
    };
    state.interrupted = true;
    state.onSleep = current => { if (current.now >= 400) current.interrupted = false; };
    await recovery.assistWithRecovery(run);
    assert.equal(calls, 2);
  });

  await test('恢复等待期间路由变化仍立即停止', async () => {
    const { state, context, recovery } = createHarness(source);
    context.assist = async () => {
      const error = new Error('临时阻断');
      error.recoverable = true;
      throw error;
    };
    state.interrupted = true;
    state.onSleep = current => { current.route = { ...current.route, exerciseId: 'other' }; };
    await assert.rejects(recovery.assistWithRecovery(createRun()), /课程或习题已改变/);
  });

  await test('风控轨迹弹窗出现时自动解题并在通过后恢复作答', async () => {
    const { state, context, recovery } = createHarness(source);
    const run = createRun();
    let assistCalls = 0;
    context.assist = async () => {
      assistCalls++;
      if (assistCalls === 1) {
        state.interrupted = true;
        state.challengePresent = true;
        const error = new Error('页面操作被临时打断');
        error.recoverable = true;
        throw error;
      }
    };
    await recovery.assistWithRecovery(run);
    assert.equal(state.solveCalls, 1);
    assert.equal(assistCalls, 2);
  });

  await test('同一弹窗连续自动尝试上限为 2 次，超过后转为等待人工完成', async () => {
    const { state, context, recovery } = createHarness(source);
    const run = createRun();
    let assistCalls = 0;
    context.assist = async () => {
      assistCalls++;
      if (assistCalls === 1) {
        state.interrupted = true;
        state.challengePresent = true;
        const error = new Error('页面操作被临时打断');
        error.recoverable = true;
        throw error;
      }
    };
    state.onSolve = current => current.solveCalls <= 2;
    state.onSleep = current => {
      if (!current.manualDone && current.solveCalls >= 2 && current.now >= 1500) {
        current.manualDone = true;
        current.interrupted = false;
        current.challengePresent = false;
      }
    };
    await recovery.assistWithRecovery(run);
    assert.equal(state.solveCalls, 2, '自动尝试两次失败后不得继续消耗平台核验次数');
    assert.equal(assistCalls, 2);
  });

  await test('未提交确认弹窗由 dismissSubmitGuard 安全关闭后恢复作答', async () => {
    const { state, context, recovery } = createHarness(source);
    const run = createRun();
    let assistCalls = 0;
    context.assist = async () => {
      assistCalls++;
      if (assistCalls === 1) {
        state.interrupted = true;
        state.submitGuardPresent = true;
        const error = new Error('页面操作被临时打断');
        error.recoverable = true;
        throw error;
      }
    };
    await recovery.assistWithRecovery(run);
    assert.equal(state.submitGuardDismissCalls, 1);
    assert.equal(assistCalls, 2);
  });

  await test('瞬时中断在进入恢复函数前已消失且进度未变时也能恢复继续', async () => {
    const { state, context, recovery } = createHarness(source);
    const run = {
      courseId: 'course',
      exerciseId: 'exercise',
      signal: {
        throwIfAborted() {
          if (state.now > 10000) throw new Error('恢复函数超时未返回（疑似瞬时中断恢复死循环）');
        },
      },
    };
    let assistCalls = 0;
    context.assist = async () => {
      assistCalls++;
      if (assistCalls === 1) {
        // 模拟 guard 捕获到一闪而过的遮挡，但进入 waitForRecovery 时遮挡已消失。
        state.interrupted = false;
        const error = new Error('页面操作被临时打断');
        error.recoverable = true;
        throw error;
      }
    };
    await recovery.assistWithRecovery(run);
    assert.equal(assistCalls, 2);
  });
});
