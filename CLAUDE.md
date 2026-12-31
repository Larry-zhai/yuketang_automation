# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目概览

雨课堂自动化工具集，包含三个独立的 Tampermonkey 用户脚本和离线题库/字体工具。所有用户脚本都是原生 JavaScript IIFE，`@grant none`、`@noframes`，直接操作页面 DOM 与同层级同源 iframe，浮层用 Shadow DOM 隔离样式；无打包器或转译器。

- `packages/video/src/yuketang-video.user.js`：课程 `33801187` 未完成视频连播（2 倍速），硬编码该课程 ID。
- `packages/homework-assist/`：本讲习题助手（单选、多选、判断、填空自动预选/填写并提交；主观题停止），按 `banks[课程ID]` 支持多课程，复用导出器的字体解码模块。
- `packages/question-exporter/`：只读题库导出器（导出 JSON，绝不点击选项、填写或提交），唯一声明了 npm 依赖（`opentype.js`，仅离线工具使用）的 workspace 包。
- `dist/*.user.js`：三个最终可安装产物，**已被 git 跟踪**，由构建生成，切勿直接手改。
- `docs/question-banks/`：正式共享题库 JSON（格式 `yuketang-question-bank` v1）及其说明。
- `docs/validation/{reports,evidence}/`：真实页面验证报告与证据；`docs/research/` 是过时的历史页面快照，不可执行其中脚本，也不能当作当前 DOM 依据。
- 注意：最近一次提交删除了旧的 `README.md`、`CONTRIBUTING.md`、包内 README 和旧 `CLAUDE.md`。`docs/question-banks/README.md` 中指向 `CONTRIBUTING.md` 和 `docs/validation/README.md` 的链接目前指向不存在的文件，不要假定这些文件存在或凭旧记忆恢复过时规则。
- **考试自动化为实验性功能**：考试导出与考试作答支持（导出器 `0.4.7`、习题助手 `2.2.0`）目前在 `experiment/exam` 分支开发，测试样本少（仅 `33556364` 期末考试 25 题一次实测），稳定性未充分验证，尚未合入 `master`（`master` 停留在习题稳定版 `dc9a42b`）。实验分支上的考试交卷必须始终由用户人工确认，脚本绝不代点交卷。

## 常用命令

在仓库根目录执行（无 ESLint/Prettier，`check` 仅做 `node --check` 语法检查）：

```bash
npm ci
npm run build          # 生成 dist/ 下全部三个 .user.js
npm run check          # 语法检查源码 AND dist/ 产物，因此改源码后必须先 build 再 check
npm test               # node:test 跑 homework-assist 测试 + question-exporter workspace 测试
```

`npm test` 中的构建类测试（如 `build.test.cjs`）也会写入 `dist/`。行为改动后应保持 `dist/` 为最新构建结果。提交行为改动时同步递增对应源文件中的 `@version`（导出器还需同步 `packages/question-exporter/package.json` 的 `version`）。

运行单个测试或按名称筛选：

```bash
node --test packages/homework-assist/tests/json-to-bank.test.cjs
node --test packages/question-exporter/tests/exporter-core.test.cjs
node --test --test-name-pattern="题干" packages/question-exporter/tests/exporter-core.test.cjs
```

字体测试中有 2 项真实字体集成测试默认跳过，需环境变量启用：`YKT_ENCRYPTED_FONT` + `YKT_REFERENCE_FONT`（两个字体文件路径），或 `YKT_FONT_VARIANTS`（形如 `font1.ttf|map1.json;font2.ttf|map2.json` 的分号分隔列表）。

离线工具：

```bash
# 题库 JSON -> banks 注册片段（默认不覆盖已存在文件，加 --force 才覆盖）
npm run build:bank -- <AI作答版.json> [二次导出版.json] --output packages/homework-assist/src/banks/<课程ID>.js [--force]

# 字体映射离线轮廓比对与自动映射配置生成（在 packages/question-exporter 目录下用 tools/... 相对路径）
node packages/question-exporter/tools/decode-font.cjs <加密字体> <参考字体> <输出JSON> <字体URL>
node packages/question-exporter/tools/build-font-profile.cjs <输出JSON> <字体1> <报告1> [字体2 报告2 ...]
node packages/question-exporter/tools/sanitize-har.cjs <原始HAR> <脱敏JSON>   # 仓库证据入库前脱敏，*.har 已被 gitignore
```

真实浏览器验证辅助：`node packages/homework-assist/tests/build-browser-fixture.cjs` 读取 `dist/yuketang-homework-assist.user.js`，在 `.playwright-mcp/` 生成带独立浮层 ID（`ykt-homework-assist-test`）和 `window.__yktHomeworkTest` 钩子的测试副本（不污染正式脚本）。它通过精确字符串替换注入钩子，修改源文件对应锚点行会导致该脚本失败。单测和 fixture 验证不等于真实提交/判分验证，对外报告结论时须如实区分（参考 `docs/validation/reports/` 的写法）。

## 构建与共享代码注入

`scripts/build.cjs` 做三件事：

1. 原样复制 `video` 脚本到 `dist/`（无模板占位符）。
2. `build-homework.cjs` 处理 `homework-assist`：把 `src/banks/*.js`（按文件名排序、校验 `banks["<数字>"] = {` 格式且课程 ID 不重复）拼到模板 `/*__COURSE_BANKS__*/` 处，注入 `packages/homework-assist/src/risk-challenge.cjs`（占位符 `/*__RISK_CHALLENGE__*/`）以及共享模块。
3. `build-exporter.cjs` 处理 `exporter`：把共享模块注入 `src/template.js`。

**关键耦合**：习题助手和导出器共用 `question-exporter` 下的 `src/exporter-core.cjs`、`src/sfnt-codec.cjs`、`src/font-context.cjs` 以及 `resources/font-maps/*.json`。构建时通过占位符内嵌（`/*__EXPORTER_CORE__*/`、`/*__SFNT_CODEC__*/`、`/*__FONT_CONTEXT__*/`、`/*__FONT_MAPS__*/{}`、`/*__FONT_PROFILE__*/null`），浏览器运行时没有 `require`。修改这三个共享模块会**同时影响两个脚本**，必须重新构建并跑全部测试。

这些 `.cjs` 模块末尾都有 `if (typeof module !== 'undefined' && module.exports)` 兼容导出，以便 Node 测试直接 `require`，同时能被原样内嵌进浏览器 IIFE。保持这一结构，不要在共享模块里引入 Node 专属 API。

### 加密字体机制

- 已知字体按字体 URL 直接查内嵌的 `FONT_MAPS`（目前 3 份，`build.test.cjs` 断言了数量，新增映射文件需同步更新该断言）。
- 未知 `exam_font_*.ttf` 走 `FontContext.automaticFontContext()` 运行时自动解码：下载字体 → 校验非 `cmap`/`head` 表的 SHA-256 指纹是否等于 `FONT_PROFILE.fingerprint` → 按字形索引从 `profile.glyphs` 生成映射并核对字符数。指纹不符或映射数不符即抛错停止，不会猜字；同一页面同时加载多个不同加密字体也会停止。
- 浏览器端 `sfnt-codec.cjs` 自研解析 SFNT/cmap format 4/12 和 SHA-256；`opentype.js` 只在离线 `decode-font.cjs` 里做字形轮廓距离匹配。新增字体轮廓映射时：先用 `decode-font.cjs` 对多份同库字体生成 `.report.json`，再用 `build-font-profile.cjs` 交叉验证生成新的 `glyph-profile-*.json`。

## 题库数据模型与冷启动工作流

`docs/question-banks/<课程ID>-<课程名>.json` 是共享归档格式（`format: 'yuketang-question-bank'`, `version: 1`）。每题 `answerSource` 严格四选一：

- `revealed`：页面“正确答案”区明确公布（平台确认）。
- `correct-submission`：判全对后回读作答（平台确认）。
- `ai`：AI 离线推断、未经平台验证（推测）。
- `missing`：无答案，`correctAnswer` 必须为 `null`。

导出器只产生 `revealed` / `correct-submission` / `missing`。答错或半对的作答只写入 `submittedAnswer`，绝不写入 `correctAnswer`；未提交输入和主观题编辑器内容也不作为 `correctAnswer`。**严禁把 `ai` 答案直接改写为平台验证来源**——升级只能靠真实提交判分后的二次导出。

新课程的冷启动闭环（`json-to-bank.cjs` 实现第 3、6 步）：

1. **只读导出**：导出器全课程导出，得到大量 `missing` 的 JSON（若题目已全做，导出器已能给出平台答案，可跳到生成 bank）。
2. **AI 离线作答**：只改下载 JSON 中的 `correctAnswer` 和 `answerSource: 'ai'`（`revealed`/`correct-submission` 不动；主观题保持 `missing`；选择题答案为排序后的大写字母串如 `"ABC"`，判断题 `A`=正确 `B`=错误，填空为 `[{blank:1, answer:"..."}]` 连续编号）。同时确保各章节 `status` 为 `"complete"`、`order` 从 1 连续，否则转换器拒绝。
3. **生成 bank 片段**：`npm run build:bank -- <AI作答版.json> --output packages/homework-assist/src/banks/<课程ID>.js`。
4. **助手作答**：在浏览器跑习题助手真实提交并等平台判分（助手遇判错/半对/主观/待核会停，人工处理后可再点“开始本讲”跳过历史已提交题继续）。
5. **二次导出**：用导出器重新导出，取得平台公布的 `revealed` / 判全对回读的 `correct-submission`。
6. **合并覆盖**：`npm run build:bank -- <AI作答版.json> <二次导出版.json> --output packages/homework-assist/src/banks/<课程ID>.js --force`（覆盖已有文件需 `--force`）。逐题核对课程 ID、章节 `exerciseId`、题号、题干（NFKC 去空白）、题型、选项文字/数量/空位数，不一致直接报错中止；二次导出版里 `revealed`/`correct-submission` 逐题优先覆盖，其余保留 AI 答案与 `"ai"` 标注，因此二次导出版可以只含部分章节。

运行时题库唯一权威是 `banks` 对象（`docs/` 下的 JSON 只是归档与校核参考）：

- 条目格式 `[题型, 题干, 选项文字数组, 答案, 备注]`，题型为 `"单"|"多"|"判"|"填"|"主"`。
- `备注`：`""` 表示平台已验证；`"ai"` 表示 AI 答案（助手照常作答，但共享时不可抹掉标注）；空答案配其他说明文字表示待核占位（助手显示说明并停止）。
- 填空答案为 `{blank, answer}` 数组；主观题答案固定为空字符串且备注提示人工作答。
- bank 键（章节名）由章节标题去掉所有空白和冒号、再去掉末尾 `"习题"` 得到（`lessonFromTitle`），页面侧用 `.unit-title` 或 `document.title` 匹配，两边规则必须一致。
- 课程 `33311258` 的题库直接内嵌在习题助手源文件顶部的 `const banks = {...}` 中（人工校核后改这里，或参考 `docs/question-banks/33311258-...json`）；其他课程由 `src/banks/*.js` 在构建时并入。

## 习题助手运行架构与保护（2.2.x）

源码：`packages/homework-assist/src/yuketang-homework-assist.user.js`（单 IIFE）与轨迹核验模块 `packages/homework-assist/src/risk-challenge.cjs`（独立 `.cjs`，仅习题助手内嵌，不进导出器）。

- **定位与守卫**：`locate()` 在顶层和同源 iframe 中找同课程、同习题 ID 且含题目容器的文档，再按章节标题匹配 `banks[courseId]`。`waitForLocate()` 每 200 ms 重试最多 10 秒（页面题目 DOM 先出、`document.title` 后异步更新是已知现象）。`guard()` 在每个循环检查 `AbortSignal`、页面阻断状态、当前路由、`run.doc` 和 `lesson` 是否变化；页面跳题、换文档或换课立即失败。
- **作答流程**（`assist`）：启动时记录 `submittedAtStart` 基线，只处理本轮未提交且非“全对”的题。`showQuestion` 核对题号数量、题型和解码后的题干（NFKC 后只比较字母数字，兼容选项乱序——仅当全部选项文字能唯一一一对应时按文字重映射字母，否则按原字母并校验无部分错位）。选择题 `prepareChoice` 和填空 `prepareBlank`（用原生 `value` setter + `input`/`change` 事件写入）逐项操作并带随机延时（800–1500 ms），`waitForSelection`/`waitForBlanks` 连续两次回读一致才算稳定。已有不同选择、输入锁定、无法匹配唯一提交按钮都会停止。`submitAnswer` 提交前再回读一次全题答案，只点一次提交按钮。`waitForGrade` 始终读**原题号**按钮上的判分图标（`.icon-status` / `.text-status` 的 success/danger/half-danger），兼容平台先跳下一题再回写成绩。
- **判分差异（易踩坑）**：新版答题卡 `.student-answer-card` 的 `.J_order` 按钮 `primary`/`active` 类只代表“当前题”，不代表已提交。习题助手内部自己的 `grade()` 对此显式返回 `'未提交'`；而共享的 `ExporterCore.grade()` 没有该判断（导出器主流程在 `readQuestion` 中按 `.student-answer-card` 逻辑另行处理）。改判分逻辑时注意两处 `grade` 不是同一个函数。
- **中断与恢复模型**：`assistWithRecovery` 包裹 `assist`，配合 `pageInterrupted()`（检测可见 dialog/message-box/验证码关键词 iframe 或题目被遮挡）和 `waitForRecovery()`：
  - `interrupt()` 抛出的错误带 `recoverable = true`（如“已点击提交但暂未检测到结果”）。普通错误若发生时 `pageInterrupted()` 为真，也按中断处理。
  - 除轨迹安全核验会自动尝试外，等待恢复期间除自动关闭未提交确认弹窗外**不点击页面**，也不重建 `run`（保留原 `submittedAtStart` 基线）：只要当前连续无阻断稳定 500 ms（不要求进入函数前见过阻断，防止一闪而过的遮挡导致死等），或题目进度签名（各题判分状态 + 当前题号）发生变化后，回到 `assist` 重新定位未提交题继续。平台离开未提交题时的 `student-submit-guard` 弹窗（按钮是 `.rain-btn` 而非 `<button>`）由 `dismissSubmitGuard()` 只点“先不用了”（绝不点“帮我提交”，其带 `data-risk-target="submit"` 且草稿服务端持久化）。
  - 路由改变或手动停止（`AbortController`）立即退出恢复。除平台轨迹核验外，脚本不识别也不绕过其他验证码，只等阻断消失或状态变化。
  - **轨迹安全核验自动解题**（`RiskChallengeSolver`，`risk-challenge.cjs`）：平台风控弹窗宿主为 `#homework-automation-risk-challenge`，UI 在 open Shadow DOM 内的 `.backdrop` 中（外层宿主 `0×0`，普通 `querySelectorAll('[role=dialog]')` 搜不到，所以 `pageInterrupted()` 显式调用 `findRiskChallenge`）。弹窗 canvas（340×220）画蓝（起）、紫（1/2/3）、绿（终）圆点，`locateCenters` 用 `getImageData` 颜色连通块找圆心（紫色按 x 排序），`solve` 发送合成 `PointerEvent`（`pointerdown`→各段缓动带微弯轨迹 `pointermove`→终点 `pointerup`）。注意点：平台要求轨迹时长 ≥ `minDurationMs`（默认 500ms）、点数 ≥ 10、路径长 ≥ 180 且 `autoLike` 限制点数/时长；合成 `pointerId` 调原生 `canvas.setPointerCapture` 会抛 `NotFoundError`，`solve` 期间临时覆写并在 `finally` 恢复；按下后若 `.status` 文字未变化说明未命中起点，用 `pointercancel` 复位（不消耗平台 3 次尝试次数）；每次 `solve` 前重新 `locateCenters`（失败后平台会换点重绘）。同一轮连续阻断最多自动尝试 2 次，失败则提示人工滑动，人工完成后同样自动恢复。`recovery.test.cjs` 依赖 `waitForRecovery` 起止切片字符串。
- **考试模式（2.2.0 起）**：`@match` 含 `https://examination.xuetangx.com/exam/*`。`initialExamPage` 时面板标题改为“开始考试作答（不交卷）”，`locateExam()` 用 `examMetaFromStore` 解析 `courseId` 和 `lesson`（如 `'期末考试'`）查 `banks`。
  - `pageInterrupted()` 对弹窗/iframe 增加了 `rectIntersectsViewport` 视口相交检查——**考试页预置了屏幕外（`y=-1000000`）的腾讯验证码 `turing.captcha.gtimg.com` iframe**，没有视口检查会被误判为永久阻断。考试页有遮挡时不做 `questionCovered` 检查（`questionSelector` 在考试页匹配不到，自然返回 false）。
  - `controls()` 字母优先取 `.radioInput,.checkboxInput` 显示文本（兼容乱序），判断题仍用 `true/false`。
  - 考试作答走 `assistExam` / `showExamQuestion` / `prepareExamChoice` / `waitForExamSelection`（按 `.exam-main--content .subject-item` 顺序直接定位，不依赖 `.J_order` 翻题）：逐题核对题型与题干，按选项文字把题库答案字母映射到页面显示字母，若已选与参考答案一致则跳过，已有不同选择则停止；**只点选项预选并回读确认，绝不调用 `submitAnswer` 或点击 `.tosubmit`（交卷）**。完成后报告已确认数并提示用户人工核对后自行交卷。`assistWithRecovery` 根据 `run.exam` 选择 `assistExam` 或 `assist`；`progressSignature` 与 `waitForRecovery` 对 `run.exam` 走 `/exam/<examId>` 路由校验与已选 input value 签名（保留非考试路径精确代码锚点，兼容 `recovery.test.cjs`）。
  - 新增异步循环必须调用 `guard(run)`，不能用陈旧 `box`/DOM 引用跨过 `guard` 操作。改 `progressSignature`、`waitForRecovery` 或 `assist` 入口的 `submittedAtStart` 赋值语句前，先看 `tests/recovery.test.cjs` 和 `tests/build-browser-fixture.cjs` 是否依赖这些精确代码切片/字符串。

## 只读导出器运行架构（0.4.7）

- **文件分工**：`src/template.js`（浏览器 UI、队列、翻题翻章、`localStorage` 断点、安全核验与跨课程守卫）+ `src/exporter-core.cjs`（纯函数：路由 `routeFromPath`、解析题头/答案、目录条目 `studyContentEntry`、汇总 `summarize` 等）+ 共享 `font-context.cjs`。DOM 解析同时兼容旧版（`.problem-body`、`ul.list-unstyled-*`、`aria-label="下一题"`）和新版（`.problem-common__body`、`ul.problem-common__options`、`.student-answer-card` 内按下一题号翻页）；新旧两套选项同时存在视为异常停止。
- **路由**：支持 `/studentLog/:courseId`（目录）、`/(v2/web/)?ai-workspace/lms-graph/:courseId/exercise/:exerciseId`（习题工作区）、`/v2/web/iframe-exercise/:courseId/:exerciseId`（同源 iframe 内习题）。脚本在顶层运行（`@noframes`），通过 `allDocuments()` 遍历同源 iframe 定位习题文档。
- **进度与队列**：`localStorage` 键 `yuketang-question-exporter:v1:<courseId>`。下载时按 `state.queue` 顺序输出 `chapters`。`queueMode` 决定“导出当前章”完成后是否继续队列下一章：手动单章默认只导本章，但在队列中断恢复时 `shouldResumeQueue` 保留原 `queueMode`；跨章跳转可能整页 `location.assign` 到 `entry.url` 或 `state.returnUrl`，重载后靠 1.2 秒后的自动恢复分支根据当前 pathname（目录页还是习题页）接着走。
- **目录来源**：旧版 `.unfinished-study__item`（注意 `tab=unfinished` 只含未完成条目，全课程要切到全量/学习内容目录）；新版在同源 `studycontent` iframe 的 `.leaf-detail` 上读 Vue 组件私有属性 `row.__vue__?.$parent?.$props?.leafData`（`leaf_type: 6` 作业、`5` 考试，图标 class、DOM 标题、`id`/`chapter_id` 必须互相印证，锁定或隐藏条目报错）。考试默认不导，需勾选“包含考试”。
- **核验与跨课程保护**：`checkSafety` 用 `rectIntersectsViewport` 判断安全核验是否真实可见（屏幕外预置的核验容器不算），可见时抛 `VerificationRequired` 由 `execute` 循环进入 `waitForVerification`（不自动操作核验，人工完成后自动恢复）。`setInterval` 每 500 ms 检查 pathname 是否离开初始课程；SPA 无刷新跨课程时中止任务、保存 `running:false` 并禁用导出/下载/清空，要求刷新重新初始化。
- **考试导出支持（0.4.7 起）**：支持考试系统独立域名 `https://examination.xuetangx.com/exam/<examId>`（点击“开始答题”后新开的顶层标签页，title 为 `考试系统`）。`routeFromPath` 对该路由返回 `{ page: 'exam', courseId: null, examId }`；课程号与试卷标题来自页面 Vuex：`document.querySelector('#app').__vue__.$store.state.coverInfo.classroom_id` 与 `paperName`，由共享纯函数 `ExporterCore.examMetaFromStore` 与 DOM `.header-title` 交叉核对。考试试卷整卷一次性渲染在 `.exam-main--content` 下的多个 `.subject-item` 中（注意左侧答题卡数字按钮也叫 `.subject-item`，但在 `ul.subject-list` 内，必须用容器限定）；题干是明文 `h4.exam-font`（`findStem` 已支持），无加密字体，选项为旧版 `ul.list-unstyled-radio` / `list-unstyled-checkbox`。
  - **选项乱序大坑**：考试选项 `input.value` 是后端原始字母（Vuex `Options[].key`），学生看到的字母是 `.radioInput` 文本（`Options[].showKey`），两者顺序不同！因此导出器与习题助手都**优先取 `.radioInput,.checkboxInput` 文本字母**（`ExporterCore.optionLetter`；判断题仍按 `input.value` 的 `true/false` 映射 A/B，图标 `<i>` 没有文字）。平台后端 `answer_problem` 接口提交的 `result` 数组用的是后端 `key`（`input.value`）。
  - **考试导出流程**：`runExam` 在考试页显示“导出本考试（只读）”按钮，只读遍历全部 `.exam-main--content .subject-item`，严格校验题号连续与显示字母 A..连续，章节 `type: '考试'`、标题取 `.header-title`（如“期末考试”），localStorage 键带 `:exam:<examId>` 后缀。考试没有单题提交/判分，`hasSubmit` 为假时 `submissionStatus: 'unsubmitted'`、`answerSource: 'missing'`。绝不点击选项、绝不点击 `.tosubmit`（交卷按钮）、不调用 `location.assign` 跳转队列。AI 作答后用 `json-to-bank` 生成 `"期末考试"` 键并**作为新键合并进**已有 `src/banks/<课程ID>.js` 的 `banks["<ID>"] = { ... }` 对象（切勿用单章考试 JSON 加 `--force` 直接覆盖 `src/banks/<课程ID>.js`，否则会抹掉该课程已有的作业章节；且构建器禁止同一课程出现两个 bank 文件）。
  - **考后升级来源**：成绩/正确答案在截止时间或教师设置公布前平台不下发（Vuex `Answer` 为空、`showAnswer: false`）。未公布前考试 bank 条目必须保持 `备注: "ai"`、归档 `answerSource: "ai"`。待平台公布答案后，需以真实交卷后/成绩公布后的考试页面 DOM 为准核对导出器读取逻辑（目前仅按 `hasSubmit` 把已选项读为 `submittedAnswer` 并解析 `.problem-remark`，未在真实成绩公布页验证过），再二次只读导出并用平台来源（`revealed`/`correct-submission`）逐题覆盖升级。

## 视频连播脚本注意点

`packages/video/src/yuketang-video.user.js` 无单元测试，构建仅原样复制。核心是按 400 ms 轮询的队列状态机（`list → opening → playing → list`），队列存于当前标签页的 `sessionStorage`（键 `yuketang-video-queue:33801187`），列表页从 `.unfinished-study-host` 读取条目，播放页从顶层及同源 iframe 找播放器并通过 XTPlayer 菜单设 2 倍速；遇可见题目遮罩/对话框会等待，不跳过弹题。修改目标课程不能只改 `@match`：还需同步 `coursePath`、`courseUrl`（含 `university_id`/`platform_id`/`classroom_id` 参数）、`videoPath`、`storageKey` 以及查找播放 iframe 的选择器（约第 235 行）。

## 协作与提交约定

- 代码注释、面向用户的提示/错误信息、验证报告和 commit message 均使用中文（commit 风格参考 `feat:`/`fix:`/`refactor:` 等前缀）。
- 需要保留 HAR 证据时先用 `sanitize-har.cjs` 脱敏（去 Cookie/Token/查询参数/请求体和账户隐私接口正文），再写入 `docs/validation/evidence/`。
