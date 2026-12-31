const path = require('node:path');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const bankDirectory = path.join(root, 'packages/homework-assist/src/banks');
const bankFiles = fs.existsSync(bankDirectory) ? fs.readdirSync(bankDirectory)
  .filter(file => file.endsWith('.js'))
  .sort()
  .map(file => path.join('packages/homework-assist/src/banks', file)) : [];
const files = [
  'packages/video/src/yuketang-video.user.js',
  'packages/homework-assist/src/yuketang-homework-assist.user.js',
  'packages/homework-assist/src/risk-challenge.cjs',
  'packages/homework-assist/tools/json-to-bank.cjs',
  'packages/homework-assist/tools/build-homework.cjs',
  'packages/homework-assist/tests/build-browser-fixture.cjs',
  ...bankFiles,
  'dist/yuketang-video.user.js',
  'dist/yuketang-homework-assist.user.js',
  'scripts/build.cjs',
  'scripts/check.cjs',
];

for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], {
    cwd: root,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}

console.log(`已通过 ${files.length} 个仓库级 JavaScript 文件的语法检查。`);
