const fs = require('node:fs');
const path = require('node:path');
const { buildExporter } = require('../packages/question-exporter/tools/build-exporter.cjs');
const { buildHomeworkAssist } = require('../packages/homework-assist/tools/build-homework.cjs');

const root = path.resolve(__dirname, '..');
const outputDirectory = path.join(root, 'dist');
const standaloneScripts = [
  ['packages/video/src/yuketang-video.user.js', 'yuketang-video.user.js'],
];

fs.mkdirSync(outputDirectory, { recursive: true });
for (const [source, filename] of standaloneScripts) {
  const sourcePath = path.join(root, source);
  const outputPath = path.join(outputDirectory, filename);
  fs.copyFileSync(sourcePath, outputPath);
  console.log(`已复制 ${path.relative(root, outputPath)}`);
}

const homework = buildHomeworkAssist(root);
console.log(`已生成 ${path.relative(root, homework.outputPath)}，内置 ${homework.fontCount} 个字体映射。`);
const result = buildExporter(root);
console.log(`已生成 ${path.relative(root, result.outputPath)}，内置 ${result.fontCount} 个字体映射。`);
