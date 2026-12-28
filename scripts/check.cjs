const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const files = [
  'packages/video/src/yuketang-video.user.js',
  'packages/homework-assist/src/yuketang-homework-assist.user.js',
  'packages/homework-assist/tools/json-to-bank.cjs',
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
