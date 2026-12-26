const fs = require('fs');
const path = require('path');

const PRIVATE_ENDPOINT = /\/(?:userinfo|get_user_basic_info|current-env|entity_agents|track|evidence)(?:\/|$)/i;
const SENSITIVE_KEYS = new Set([
  'authorization', 'cookie', 'setcookie', 'token', 'accesstoken', 'refreshtoken', 'idtoken',
  'session', 'sessionid', 'secret', 'password', 'passwd', 'credential', 'credentials',
  'sign', 'signature', 'xsrf', 'xsrftoken', 'csrf', 'csrftoken', 'apikey',
]);
const PERSONAL_KEYS = new Set([
  'email', 'phone', 'mobile', 'telephone', 'realname', 'username', 'nickname', 'avatar',
  'studentid', 'userid', 'uid', 'idcard', 'address', 'teachername', 'instructorname',
]);

function normalizedKey(key) {
  return key.toLowerCase().replace(/[-_\s]/g, '');
}

function publicUrl(value) {
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}`;
  } catch {
    return '[无效URL]';
  }
}

function redact(value, depth = 0) {
  if (depth > 30) return '[嵌套过深]';
  if (Array.isArray(value)) return value.map(item => redact(item, depth + 1));
  if (!value || typeof value !== 'object') return value;
  const output = {};
  for (const [key, item] of Object.entries(value)) {
    const normalized = normalizedKey(key);
    if (SENSITIVE_KEYS.has(normalized)) output[key] = '[已脱敏]';
    else if (PERSONAL_KEYS.has(normalized)) output[key] = '[已隐藏个人信息]';
    else output[key] = redact(item, depth + 1);
  }
  return output;
}

function responseJson(content) {
  if (!content || typeof content.text !== 'string' || !content.text) return { omitted: '响应正文为空或未包含在HAR中' };
  let text = content.text;
  if (content.encoding === 'base64') {
    try { text = Buffer.from(text, 'base64').toString('utf8'); }
    catch { return { omitted: 'Base64响应无法解码' }; }
  }
  text = text.replace(/^\uFEFF/, '').replace(/^\)\]\}',?\s*/, '');
  try {
    return JSON.parse(text);
  } catch {
    return { omitted: '非JSON响应或JSON格式无效', textLength: text.length };
  }
}

function sanitizeHar(har) {
  if (!har?.log?.entries || !Array.isArray(har.log.entries)) throw new Error('HAR 缺少 log.entries。');
  return {
    format: 'sanitized-har-for-yuketang-analysis',
    version: 1,
    note: '仅保留脱敏URL和JSON响应；请求头、Cookie、查询参数、请求正文及静态资源均未复制。',
    entries: har.log.entries.map((entry, index) => {
      const url = publicUrl(entry.request?.url || '');
      const privateEndpoint = PRIVATE_ENDPOINT.test(new URL(url).pathname);
      const body = responseJson(entry.response?.content);
      return {
        index,
        method: entry.request?.method || '',
        url,
        status: entry.response?.status || 0,
        mimeType: entry.response?.content?.mimeType || '',
        response: privateEndpoint && !body.omitted ? { omitted: '账户或隐私接口正文已排除' } : redact(body),
      };
    }),
  };
}

function sanitizeFile(inputPath, outputPath) {
  const raw = fs.readFileSync(inputPath, 'utf8').replace(/^\uFEFF/, '');
  const sanitized = sanitizeHar(JSON.parse(raw));
  const output = path.resolve(outputPath);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(sanitized, null, 2) + '\n');
  return { output, entries: sanitized.entries.length };
}

function main() {
  const [, , input, output] = process.argv;
  if (!input || !output) {
    console.error('用法：node tools/sanitize-har.cjs <原始HAR> <脱敏JSON>');
    process.exitCode = 1;
    return;
  }
  try {
    const result = sanitizeFile(input, output);
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(`HAR 脱敏失败：${error.message}`);
    process.exitCode = 1;
  }
}

if (require.main === module) main();

module.exports = { redact, responseJson, sanitizeFile, sanitizeHar };
