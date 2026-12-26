const fs = require('node:fs');
const path = require('node:path');
const { buildExporter } = require('../packages/question-exporter/tools/build-exporter.cjs');

const root = path.resolve(__dirname, '..');
const outputDirectory = path.join(root, 'dist');
const standaloneScripts = [
  ['packages/video/src/yuketang-video.user.js', 'yuketang-video.user.js'],
  ['packages/homework-assist/src/yuketang-homework-assist.user.js', 'yuketang-homework-assist.user.js'],
];

fs.mkdirSync(outputDirectory, { recursive: true });
for (const [source, filename] of standaloneScripts) {
  const sourcePath = path.join(root, source);
  const outputPath = path.join(outputDirectory, filename);
  fs.copyFileSync(sourcePath, outputPath);
  console.log(`已复制 ${path.relative(root, outputPath)}`);
}

const result = buildExporter(root);
console.log(`已生成 ${path.relative(root, result.outputPath)}，内置 ${result.fontCount} 个字体映射。`);
