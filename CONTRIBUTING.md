# 贡献指南

## 修改位置

- 视频连播：`packages/video/src/yuketang-video.user.js`
- 习题助手：`packages/homework-assist/src/yuketang-homework-assist.user.js`
- 导出器浏览器逻辑：`packages/question-exporter/src/template.js`
- 导出器解析核心：`packages/question-exporter/src/exporter-core.cjs`
- 字体解码与构建工具：`packages/question-exporter/src/sfnt-codec.cjs`、`packages/question-exporter/tools/`

`dist/` 是统一产物目录，不要直接编辑。修改源码后，在仓库根目录运行：

```powershell
npm ci
npm run build
npm run check
npm test
```

## 题库数据

习题助手的 `bank` 是唯一权威的运行时题库数据，直接维护在 `packages/homework-assist/src/yuketang-homework-assist.user.js` 中，不依赖外部题库文件。人工校核以 `docs/question-banks/` 下对应课程的结构化 JSON 为参考；校核结论（题干修正、答案变更、待核状态）直接更新到脚本的 `bank`。空答案表示“待核并停止”，不是可省略的数据。

## 行为边界

- 导出器保持只读：不得点击选项、提交答案或故意答错换取答案。
- 不操作、隐藏或绕过安全验证；检测到可见验证时暂停并等待人工处理。
- 未提交且未公布答案的题目必须记为 `missing`，不得把空白、编辑器内容或未提交输入当作正确答案。
- 不提交账号、Cookie、令牌、原始 HAR、浏览器配置或本机私有路径等敏感信息。网络审计材料应先脱敏。

## 验证要求

Node.js 测试和语法检查不能代替真实页面验证。修改 DOM 解析、字体映射、章节队列或自动提交流程后，应在有权访问的测试课程中覆盖相关路径：

1. 导出器先抽查单章 JSON，再验证跨章导航和断点恢复。
2. 视频脚本覆盖列表恢复、暂停/弹窗、播放结束和自动播放被拦截。
3. 习题助手覆盖单选、多选、判分、答案待核、页面变化和停止保护。

验证报告放入 `docs/validation/reports/`，可公开且已脱敏的证据放入 `docs/validation/evidence/`。报告应区分实际执行结果、跳过项和未覆盖场景。
