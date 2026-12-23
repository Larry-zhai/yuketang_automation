const fs = require('fs');
const path = require('path');
const opentype = require('opentype.js');

const DEFAULT_MAX_SHAPE_DISTANCE = 24;

function glyphMetrics(glyph) {
  const box = glyph.getBoundingBox();
  return [box.x1, box.y1, box.x2, box.y2, glyph.advanceWidth || 0];
}

function metricDistance(left, right) {
  let total = 0;
  for (let i = 0; i < left.length; i++) total += Math.abs(left[i] - right[i]);
  return total;
}

function flattenGlyph(glyph, steps = 5) {
  const contours = [];
  let contour = [];
  let x = 0;
  let y = 0;
  for (const command of glyph.path.commands) {
    if (command.type === 'M') {
      if (contour.length) contours.push(contour);
      contour = [];
      x = command.x;
      y = command.y;
      contour.push([x, y]);
    } else if (command.type === 'L') {
      x = command.x;
      y = command.y;
      contour.push([x, y]);
    } else if (command.type === 'Q') {
      const startX = x;
      const startY = y;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const u = 1 - t;
        contour.push([
          u * u * startX + 2 * u * t * command.x1 + t * t * command.x,
          u * u * startY + 2 * u * t * command.y1 + t * t * command.y,
        ]);
      }
      x = command.x;
      y = command.y;
    } else if (command.type === 'C') {
      const startX = x;
      const startY = y;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const u = 1 - t;
        contour.push([
          u ** 3 * startX + 3 * u * u * t * command.x1 + 3 * u * t * t * command.x2 + t ** 3 * command.x,
          u ** 3 * startY + 3 * u * u * t * command.y1 + 3 * u * t * t * command.y2 + t ** 3 * command.y,
        ]);
      }
      x = command.x;
      y = command.y;
    } else if (command.type === 'Z' && contour.length) {
      contours.push(contour);
      contour = [];
    }
  }
  if (contour.length) contours.push(contour);
  return contours;
}

function createRasterizer(size = 28) {
  const minX = -100;
  const maxX = 1100;
  const minY = -250;
  const maxY = 1050;
  const cache = new Map();
  return glyph => {
    if (cache.has(glyph)) return cache.get(glyph);
    const contours = flattenGlyph(glyph);
    const pixels = new Uint8Array(size * size);
    for (let row = 0; row < size; row++) {
      const y = maxY - (row + 0.5) * (maxY - minY) / size;
      for (let col = 0; col < size; col++) {
        const x = minX + (col + 0.5) * (maxX - minX) / size;
        let inside = false;
        for (const points of contours) {
          for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
            const [xi, yi] = points[i];
            const [xj, yj] = points[j];
            if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) {
              inside = !inside;
            }
          }
        }
        pixels[row * size + col] = inside ? 1 : 0;
      }
    }
    cache.set(glyph, pixels);
    return pixels;
  };
}

function imageDistance(leftGlyph, rightGlyph, rasterize) {
  const left = rasterize(leftGlyph);
  const right = rasterize(rightGlyph);
  let distance = 0;
  for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) distance++;
  return distance;
}

function plainPreference(codePoint) {
  if (codePoint >= 0x4e00 && codePoint <= 0x9fff) return -2;
  if (codePoint >= 0x20 && codePoint <= 0x7e) return -2;
  if ((codePoint >= 0x2e80 && codePoint <= 0x2fff) ||
      (codePoint >= 0xf900 && codePoint <= 0xfaff)) return 4;
  return 0;
}

function decodeFont(encryptedBuffer, referenceBuffer, options = {}) {
  const encrypted = opentype.parse(encryptedBuffer);
  const reference = opentype.parse(referenceBuffer);
  const rasterize = createRasterizer();
  const references = [];
  for (let i = 0; i < reference.glyphs.length; i++) {
    const glyph = reference.glyphs.get(i);
    if (!glyph.unicodes?.length || !glyph.path.commands.length) continue;
    references.push({ glyph, metrics: glyphMetrics(glyph), index: i });
  }

  const mapping = {};
  const details = [];
  let maxShapeDistance = 0;
  for (let i = 0; i < encrypted.glyphs.length; i++) {
    const glyph = encrypted.glyphs.get(i);
    if (!glyph.unicodes?.length || !glyph.path.commands.length) continue;
    const ownMetrics = glyphMetrics(glyph);
    let tolerance = 3;
    let candidates = references.filter(entry => metricDistance(ownMetrics, entry.metrics) <= tolerance);
    if (!candidates.length) {
      tolerance = 10;
      candidates = references.filter(entry => metricDistance(ownMetrics, entry.metrics) <= tolerance);
    }
    const scored = [];
    for (const entry of candidates) {
      const shapeDistance = imageDistance(glyph, entry.glyph, rasterize);
      const difference = metricDistance(ownMetrics, entry.metrics);
      for (const plain of entry.glyph.unicodes) {
        scored.push({
          plain,
          shapeDistance,
          metricDifference: difference,
          score: shapeDistance + difference * 0.1 + plainPreference(plain),
        });
      }
    }
    scored.sort((left, right) => left.score - right.score || left.plain - right.plain);
    const best = scored[0];
    if (!best) {
      throw new Error(`字形 ${i} 没有候选映射：${glyph.unicodes.map(x => x.toString(16)).join(', ')}`);
    }
    maxShapeDistance = Math.max(maxShapeDistance, best.shapeDistance);
    if (best.shapeDistance > (options.maxShapeDistance || DEFAULT_MAX_SHAPE_DISTANCE) && !options.allowUncertain) {
      throw new Error(`字形 ${i} 的轮廓差异过大（${best.shapeDistance}），请检查参考字体版本。`);
    }
    for (const cipher of glyph.unicodes) {
      mapping[cipher.toString(16)] = best.plain.toString(16);
    }
    details.push({
      glyphIndex: i,
      cipher: glyph.unicodes.map(x => x.toString(16)),
      plain: best.plain.toString(16),
      shapeDistance: best.shapeDistance,
      metricDifference: best.metricDifference,
      candidateCount: candidates.length,
      runnerUpScoreDifference: scored[1] ? scored[1].score - best.score : null,
    });
  }

  return {
    mapping,
    report: {
      encryptedFont: encrypted.names.windows?.fullName?.en || encrypted.names.windows?.fontFamily?.en || '',
      referenceFont: reference.names.windows?.fullName?.en || reference.names.windows?.fontFamily?.en || '',
      encryptedVersion: encrypted.names.windows?.version?.en || '',
      referenceVersion: reference.names.windows?.version?.en || '',
      mappedGlyphs: details.length,
      mappedCodePoints: Object.keys(mapping).length,
      maxShapeDistance,
      details,
    },
  };
}

function decodeMappedText(text, mapping) {
  let output = '';
  for (const character of text) {
    if (/\s/u.test(character)) {
      output += character;
      continue;
    }
    const cipher = character.codePointAt(0).toString(16);
    const plain = mapping[cipher];
    if (!plain) throw new Error(`字体映射缺少字符 ${character}（U+${cipher.toUpperCase()}）。`);
    output += String.fromCodePoint(Number.parseInt(plain, 16));
  }
  return output;
}

function main() {
  const [, , encryptedPath, referencePath, outputPath, fontUrl, ...flags] = process.argv;
  if (!encryptedPath || !referencePath || !outputPath || !fontUrl) {
    console.error('用法：node tools/decode-font.cjs <加密字体> <参考字体> <输出JSON> <字体URL> [--allow-uncertain]');
    process.exitCode = 1;
    return;
  }
  const result = decodeFont(fs.readFileSync(encryptedPath), fs.readFileSync(referencePath), {
    allowUncertain: flags.includes('--allow-uncertain'),
  });
  const output = path.resolve(outputPath);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify({ fontUrl, mapping: result.mapping }, null, 2) + '\n');
  const reportPath = output.replace(/\.json$/i, '') + '.report.json';
  fs.writeFileSync(reportPath, JSON.stringify(result.report, null, 2) + '\n');
  console.log(JSON.stringify({
    output,
    report: reportPath,
    mappedCodePoints: result.report.mappedCodePoints,
    maxShapeDistance: result.report.maxShapeDistance,
  }, null, 2));
}

if (require.main === module) main();

module.exports = { decodeFont, decodeMappedText, plainPreference };
