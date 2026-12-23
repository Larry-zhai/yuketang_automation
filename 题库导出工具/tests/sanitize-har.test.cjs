const assert = require('node:assert/strict');
const test = require('node:test');
const { sanitizeHar } = require('../tools/sanitize-har.cjs');

test('HAR脱敏保留答案字段，删除凭据、查询参数和个人信息', () => {
  const result = sanitizeHar({ log: { entries: [{
    request: {
      method: 'GET',
      url: 'https://www.yuketang.cn/api/exercise/1?token=do-not-copy',
      headers: [{ name: 'Cookie', value: 'do-not-copy' }],
      postData: { text: 'do-not-copy' },
    },
    response: {
      status: 200,
      headers: [{ name: 'Set-Cookie', value: 'do-not-copy' }],
      content: {
        mimeType: 'application/json',
        text: JSON.stringify({ data: { problems: [{ correct_answer: ['甲'], answer: null }], token: 'do-not-copy', user_id: 12345 } }),
      },
    },
  }] } });
  const entry = result.entries[0];
  assert.equal(entry.url, 'https://www.yuketang.cn/api/exercise/1');
  assert.equal(entry.response.data.problems[0].correct_answer[0], '甲');
  assert.equal(entry.response.data.problems[0].answer, null);
  assert.equal(entry.response.data.token, '[已脱敏]');
  assert.equal(entry.response.data.user_id, '[已隐藏个人信息]');
  assert.ok(!JSON.stringify(result).includes('do-not-copy'));
  assert.ok(!JSON.stringify(result).includes('12345'));
});

test('账户接口正文和非JSON正文不进入脱敏文件', () => {
  const result = sanitizeHar({ log: { entries: [
    {
      request: { url: 'https://www.yuketang.cn/api/userinfo' },
      response: { content: { mimeType: 'application/json', text: '{"name":"私人信息"}' } },
    },
    {
      request: { url: 'https://www.yuketang.cn/api/exercise/1' },
      response: { content: { mimeType: 'text/html', text: '<html>不复制</html>' } },
    },
  ] } });
  assert.ok(!JSON.stringify(result).includes('私人信息'));
  assert.ok(!JSON.stringify(result).includes('不复制'));
});
