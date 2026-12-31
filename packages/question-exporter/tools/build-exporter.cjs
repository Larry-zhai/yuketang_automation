const fs = require('fs');
const path = require('path');

const packageRoot = path.resolve(__dirname, '..');

function loadFontAssets() {
  const mapDirectory = path.join(packageRoot, 'resources', 'font-maps');
  const maps = {};
  const files = fs.readdirSync(mapDirectory)
    .filter(file => file.startsWith('exam_font_') && file.endsWith('.json') && !file.endsWith('.report.json'))
    .sort();
  for (const file of files) {
    const value = JSON.parse(fs.readFileSync(path.join(mapDirectory, file), 'utf8'));
    if (!value.fontUrl || !value.mapping || typeof value.mapping !== 'object') {
      throw new Error(`${file} 缺少 fontUrl 或 mapping。`);
    }
    if (maps[value.fontUrl]) throw new Error(`重复字体 URL：${value.fontUrl}`);
    maps[value.fontUrl] = value.mapping;
  }
  const profile = JSON.parse(fs.readFileSync(path.join(mapDirectory, 'glyph-profile-source-han-2.004.json'), 'utf8'));
  if (profile.format !== 'yuketang-sfnt-glyph-profile' || !/^[a-f0-9]{64}$/.test(profile.fingerprint) || !profile.glyphs) {
    throw new Error('自动字体指纹配置无效。');
  }
  return {
    core: fs.readFileSync(path.join(packageRoot, 'src', 'exporter-core.cjs'), 'utf8'),
    fontCodec: fs.readFileSync(path.join(packageRoot, 'src', 'sfnt-codec.cjs'), 'utf8'),
    fontContext: fs.readFileSync(path.join(packageRoot, 'src', 'font-context.cjs'), 'utf8'),
    maps,
    profile,
    fontCount: files.length,
  };
}

function injectFontAssets(template, assets) {
  const replacements = [
    ['/*__EXPORTER_CORE__*/', assets.core],
    ['/*__SFNT_CODEC__*/', assets.fontCodec],
    ['/*__FONT_CONTEXT__*/', assets.fontContext],
    ['/*__FONT_MAPS__*/{}', JSON.stringify(assets.maps)],
    ['/*__FONT_PROFILE__*/null', JSON.stringify(assets.profile)],
  ];
  if (!replacements.every(([marker]) => template.includes(marker))) {
    throw new Error('用户脚本模板缺少核心代码、共享字体上下文、字体指纹或映射占位符。');
  }
  return replacements.reduce((output, [marker, value]) => output.replace(marker, () => value), template);
}

function buildExporter(root = path.resolve(packageRoot, '../..')) {
  const templatePath = path.join(packageRoot, 'src', 'template.js');
  const template = fs.readFileSync(templatePath, 'utf8');
  const assets = loadFontAssets();
  const output = injectFontAssets(template, assets);
  const outputDirectory = path.join(root, 'dist');
  fs.mkdirSync(outputDirectory, { recursive: true });
  const outputPath = path.join(outputDirectory, 'yuketang-question-exporter.user.js');
  fs.writeFileSync(outputPath, output);
  return { outputPath, fontCount: assets.fontCount };
}

if (require.main === module) {
  const result = buildExporter();
  console.log(`已生成 ${path.relative(process.cwd(), result.outputPath)}，内置 ${result.fontCount} 个字体映射。`);
}

module.exports = { buildExporter, injectFontAssets, loadFontAssets };
