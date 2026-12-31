// 生成仅供 Playwright 真实页面验证使用的临时副本；不会修改正式 dist 产物。
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../../..');
const sourcePath = path.join(root, 'dist/yuketang-homework-assist.user.js');
const outputPath = path.join(root, '.playwright-mcp/homework-assist-browser-test.js');
const source = fs.readFileSync(sourcePath, 'utf8');
const testHostId = 'ykt-homework-assist-test';
const hook = `  window.__yktHomeworkTest = { banks, locate, waitForLocate, showQuestion, prepareChoice, prepareBlank, assist, assistWithRecovery, waitForRecovery, pageInterrupted, findRiskChallenge, solveRiskChallenge, controls, orders, grade, findSubmitButton, questionBox,
    status: () => ({ status: document.querySelector('#${testHostId}').shadowRoot.querySelector('[role=status]').textContent, detail: document.querySelector('#${testHostId}').shadowRoot.querySelector('[data-detail]').textContent }) };
`;
const instrumented = source.replace(
  "    if (!run.submittedAtStart) run.submittedAtStart = orders(run).map(button => grade(button) !== '未提交');",
  "    if (!run.submittedAtStart) run.submittedAtStart = globalThis.__YKT_TEST_SUBMITTED_AT_START__ || orders(run).map(button => grade(button) !== '未提交');",
).replace(
  "  const hostId = 'ykt-homework-assist';",
  `  const hostId = '${testHostId}';`,
).replace('  stop.onclick =', hook + '  stop.onclick =');
if (!instrumented.includes('window.__yktHomeworkTest') || !instrumented.includes('__YKT_TEST_SUBMITTED_AT_START__') ||
    !instrumented.includes(`const hostId = '${testHostId}'`)) {
  throw new Error('测试钩子注入失败，正式脚本结构可能已改变。');
}
fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, instrumented);
console.log(outputPath);
