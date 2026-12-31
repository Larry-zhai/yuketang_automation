const fs = require('node:fs');
const path = require('node:path');
const { injectFontAssets, loadFontAssets } = require('../../question-exporter/tools/build-exporter.cjs');

const packageRoot = path.resolve(__dirname, '..');

function buildHomeworkAssist(root = path.resolve(packageRoot, '../..')) {
  const template = fs.readFileSync(path.join(packageRoot, 'src', 'yuketang-homework-assist.user.js'), 'utf8');
  const marker = '/*__COURSE_BANKS__*/';
  if (!template.includes(marker)) throw new Error('习题助手模板缺少课程题库占位符。');
  const bankDirectory = path.join(packageRoot, 'src', 'banks');
  const bankFiles = fs.existsSync(bankDirectory) ? fs.readdirSync(bankDirectory).filter(file => file.endsWith('.js')).sort() : [];
  const courseIds = new Set();
  const snippets = bankFiles.map(file => {
    const source = fs.readFileSync(path.join(bankDirectory, file), 'utf8');
    const match = source.match(/^banks\["(\d+)"\] = \{/);
    if (!match) throw new Error(`${file} 不是 json-to-bank.cjs 生成的课程注册片段。`);
    if (courseIds.has(match[1])) throw new Error(`重复课程题库：${match[1]}。`);
    courseIds.add(match[1]);
    return source.trim();
  });
  const withBanks = template.replace(marker, () => snippets.join('\n\n'));
  const solverMarker = '/*__RISK_CHALLENGE__*/';
  if (!withBanks.includes(solverMarker)) throw new Error('习题助手模板缺少安全核验模块占位符。');
  const withSolver = withBanks.replace(
    solverMarker,
    () => fs.readFileSync(path.join(packageRoot, 'src', 'risk-challenge.cjs'), 'utf8'),
  );
  const assets = loadFontAssets();
  const output = injectFontAssets(withSolver, assets);
  const outputDirectory = path.join(root, 'dist');
  fs.mkdirSync(outputDirectory, { recursive: true });
  const outputPath = path.join(outputDirectory, 'yuketang-homework-assist.user.js');
  fs.writeFileSync(outputPath, output);
  return { outputPath, fontCount: assets.fontCount, courseIds: [...courseIds] };
}

if (require.main === module) {
  const result = buildHomeworkAssist();
  console.log(`已生成 ${path.relative(process.cwd(), result.outputPath)}，内置 ${result.fontCount} 个字体映射。`);
}

module.exports = { buildHomeworkAssist };
