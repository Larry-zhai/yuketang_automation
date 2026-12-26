const fs = require('fs');
const path = require('path');

const packageRoot = path.resolve(__dirname, '..');

function buildExporter(root = path.resolve(packageRoot, '../..')) {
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
  const templatePath = path.join(packageRoot, 'src', 'template.js');
  const template = fs.readFileSync(templatePath, 'utf8');
  const corePath = path.join(packageRoot, 'src', 'exporter-core.cjs');
  const core = fs.readFileSync(corePath, 'utf8');
  const fontCodec = fs.readFileSync(path.join(packageRoot, 'src', 'sfnt-codec.cjs'), 'utf8');
  const profile = JSON.parse(fs.readFileSync(path.join(mapDirectory, 'glyph-profile-source-han-2.004.json'), 'utf8'));
  if (profile.format !== 'yuketang-sfnt-glyph-profile' || !/^[a-f0-9]{64}$/.test(profile.fingerprint) || !profile.glyphs) {
    throw new Error('自动字体指纹配置无效。');
  }
  const coreMarker = '/*__EXPORTER_CORE__*/';
  const fontCodecMarker = '/*__SFNT_CODEC__*/';
  const mapMarker = '/*__FONT_MAPS__*/{}';
  const profileMarker = '/*__FONT_PROFILE__*/null';
  if (![coreMarker, fontCodecMarker, mapMarker, profileMarker].every(marker => template.includes(marker))) {
    throw new Error('导出器模板缺少核心代码、字体指纹或映射占位符。');
  }
  const output = template
    .replace(coreMarker, () => core)
    .replace(fontCodecMarker, () => fontCodec)
    .replace(mapMarker, () => JSON.stringify(maps))
    .replace(profileMarker, () => JSON.stringify(profile));
  const outputDirectory = path.join(root, 'dist');
  fs.mkdirSync(outputDirectory, { recursive: true });
  const outputPath = path.join(outputDirectory, 'yuketang-question-exporter.user.js');
  fs.writeFileSync(outputPath, output);
  return { outputPath, fontCount: files.length };
}

if (require.main === module) {
  const result = buildExporter();
  console.log(`已生成 ${result.outputPath}，内置 ${result.fontCount} 个字体映射。`);
}

module.exports = { buildExporter };
