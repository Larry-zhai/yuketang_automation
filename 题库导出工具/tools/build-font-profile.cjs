const fs = require('fs');
const path = require('path');
const { webcrypto } = require('crypto');
const { fingerprint, mappingFromFont, sfnt } = require('../src/sfnt-codec.cjs');

function reportMapping(report) {
  const mapping = {};
  for (const detail of report.details) {
    for (const cipher of detail.cipher) mapping[cipher] = detail.plain;
  }
  return mapping;
}

function assertSameMapping(actual, expected, label) {
  const keys = [...new Set([...Object.keys(actual), ...Object.keys(expected)])];
  const differences = keys.filter(key => actual[key] !== expected[key]);
  if (differences.length) {
    const examples = differences.slice(0, 5).map(key => `${key}: ${actual[key] || '缺失'} != ${expected[key] || '缺失'}`);
    throw new Error(`${label} 的自动映射与轮廓验证结果不一致：${examples.join('; ')}`);
  }
}

async function buildProfile(outputPath, pairs) {
  if (!pairs.length) throw new Error('至少需要一组字体和验证报告。');
  const reports = pairs.map(pair => JSON.parse(fs.readFileSync(pair.report, 'utf8')));
  const glyphs = {};
  for (const detail of reports[0].details) glyphs[detail.glyphIndex] = detail.plain;
  let expectedFingerprint = null;
  for (let i = 0; i < pairs.length; i++) {
    const data = fs.readFileSync(pairs[i].font);
    const currentFingerprint = await fingerprint(data, webcrypto.subtle);
    if (expectedFingerprint && currentFingerprint !== expectedFingerprint) {
      throw new Error(`第 ${i + 1} 份字形的 SHA-256 指纹不同，不能共用自动映射。`);
    }
    expectedFingerprint = currentFingerprint;
    const currentGlyphs = Object.fromEntries(reports[i].details.map(detail => [detail.glyphIndex, detail.plain]));
    assertSameMapping(currentGlyphs, glyphs, `第 ${i + 1} 份字体的字形索引`);
    const automatic = mappingFromFont(data, glyphs);
    assertSameMapping(automatic, reportMapping(reports[i]), `第 ${i + 1} 份字体`);
  }
  const first = reports[0];
  const firstFont = sfnt(fs.readFileSync(pairs[0].font));
  const maxp = firstFont.tables.find(table => table.tag === 'maxp');
  const profile = {
    format: 'yuketang-sfnt-glyph-profile',
    version: 1,
    algorithm: 'SHA-256(sorted SFNT tables except cmap/head; tag + uint32 length + bytes)',
    fingerprint: expectedFingerprint,
    glyphCount: maxp ? firstFont.view.getUint16(maxp.offset + 4) : null,
    mappedCodePoints: Object.keys(reportMapping(first)).length,
    sourceFont: first.encryptedFont,
    sourceVersion: first.encryptedVersion,
    glyphs,
  };
  const output = path.resolve(outputPath);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(profile, null, 2) + '\n');
  return { output, fingerprint: expectedFingerprint, verifiedFonts: pairs.length, glyphs: Object.keys(glyphs).length };
}

async function main() {
  const [, , outputPath, ...arguments_] = process.argv;
  if (!outputPath || arguments_.length < 2 || arguments_.length % 2) {
    console.error('用法：node tools/build-font-profile.cjs <输出JSON> <字体1> <报告1> [字体2 报告2 ...]');
    process.exitCode = 1;
    return;
  }
  const pairs = [];
  for (let i = 0; i < arguments_.length; i += 2) pairs.push({ font: arguments_[i], report: arguments_[i + 1] });
  try {
    console.log(JSON.stringify(await buildProfile(outputPath, pairs), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (require.main === module) main();

module.exports = { buildProfile };
