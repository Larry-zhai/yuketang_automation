const FontContext = (() => {
  'use strict';

  function create({ allDocuments, core, codec, maps, profile, setStatus = () => {}, logPrefix = '[雨课堂]' }) {
    const { cleanText, decodeText, imageMarkdown, isRedundantLoadingImage } = core;
    const dynamicFontCache = new Map();

    function fontUrls() {
      const urls = new Set();
      for (const doc of allDocuments()) {
        for (const sheet of doc.styleSheets) {
          let rules;
          try { rules = sheet.cssRules; } catch { continue; }
          for (const rule of rules || []) {
            const src = rule.style?.getPropertyValue('src') || '';
            for (const match of src.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
              try { urls.add(new URL(match[1], sheet.href || doc.location.href).href); } catch { /* 忽略无效 URL。 */ }
            }
          }
        }
        try {
          for (const entry of doc.defaultView.performance.getEntriesByType('resource')) {
            if (/exam_font_[a-f0-9]+\.ttf/i.test(entry.name)) urls.add(entry.name);
          }
        } catch { /* performance 不可用时仍使用 CSS。 */ }
      }
      return [...urls];
    }

    async function automaticFontContext(url, signal) {
      const normalized = url.split(/[?#]/)[0];
      if (dynamicFontCache.has(normalized)) return dynamicFontCache.get(normalized);
      signal?.throwIfAborted();
      setStatus('检测到新字体，正在自动校验并解码…', normalized);
      const response = await fetch(normalized, { credentials: 'omit', cache: 'force-cache', signal });
      if (!response.ok) throw new Error(`字体下载失败（HTTP ${response.status}）。`);
      const data = await response.arrayBuffer();
      signal?.throwIfAborted();
      const actualFingerprint = await codec.fingerprint(data);
      signal?.throwIfAborted();
      if (actualFingerprint !== profile.fingerprint) {
        throw new Error(`新字体的字形库指纹不同，已停止。需要重新生成参考字形配置。\n实际：${actualFingerprint}`);
      }
      const mapping = codec.mappingFromFont(data, profile.glyphs);
      const count = Object.keys(mapping).length;
      if (count !== profile.mappedCodePoints) {
        throw new Error(`自动映射得到 ${count} 个字符，应为 ${profile.mappedCodePoints} 个，已停止。`);
      }
      const result = { fontUrl: normalized, mapping, automatic: true };
      dynamicFontCache.set(normalized, result);
      console.info(`${logPrefix} 新字体自动校验成功：${count} 个字符`, normalized);
      return result;
    }

    async function fontContext(doc, signal) {
      const relevant = fontUrls().filter(url => /exam_font_[a-f0-9]+\.ttf/i.test(url));
      const found = [];
      for (const url of relevant) {
        const key = Object.keys(maps).find(candidate => candidate.split(/[?#]/)[0] === url.split(/[?#]/)[0]);
        if (key) found.push({ fontUrl: key, mapping: maps[key] });
        else found.push(await automaticFontContext(url, signal));
      }
      const unique = [...new Map(found.map(item => [item.fontUrl, item])).values()];
      if (unique.length > 1) throw new Error('页面同时加载了多个加密字体，当前版本无法安全区分，请刷新页面后重试。');
      if (!unique.length && doc.querySelector('.xuetangx-com-encrypted-font')) {
        throw new Error('页面存在加密文字，但未找到字体 URL。请等待字体加载后重试。');
      }
      return unique[0] || { fontUrl: null, mapping: null };
    }

    function decodedText(element, context, blankPlaceholders = false) {
      const blockTags = new Set(['P', 'DIV', 'LI', 'TR', 'H1', 'H2', 'H3', 'H4', 'SECTION']);
      let blankIndex = 0;
      function visit(node, encrypted) {
        if (node.nodeType === 3) {
          const value = node.nodeValue || '';
          return encrypted ? decodeText(value, context.font.mapping) : value;
        }
        if (node.nodeType !== 1) return '';
        if (blankPlaceholders && node.classList.contains('blank-item-dynamic')) {
          blankIndex++;
          return ` [填空${blankIndex}] `;
        }
        const tag = node.tagName;
        if (tag === 'IMG') {
          if (isRedundantLoadingImage(node)) return '';
          return ` ${imageMarkdown(node.currentSrc || node.getAttribute('src'), node.getAttribute('alt'), node.ownerDocument.location.href)} `;
        }
        if (tag === 'BR') return '\n';
        if (tag === 'INPUT' || tag === 'TEXTAREA') return ' ';
        const isEncrypted = encrypted || node.classList.contains('xuetangx-com-encrypted-font') ||
          /exam-data-decrypt-font/i.test(node.ownerDocument.defaultView.getComputedStyle(node).fontFamily || '');
        let text = '';
        for (const child of node.childNodes) text += visit(child, isEncrypted);
        if (blockTags.has(tag) && text && !text.endsWith('\n')) text += '\n';
        return text;
      }
      return cleanText(visit(element, false));
    }

    return { automaticFontContext, decodedText, fontContext, fontUrls };
  }

  return { create };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = FontContext;
