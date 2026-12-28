# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目概览

这是针对雨课堂的两个独立自动化浏览器用户脚本，以及一个独立的只读题库导出工具：

- `packages/video/src/yuketang-video.user.js`：针对课程 `33801187`，按“未完成”列表顺序连播视频，并通过播放器菜单设置 2 倍速。
- `packages/homework-assist/src/yuketang-homework-assist.user.js`：针对课程 `33311258`（《中国式现代化的理论与实践》），按内置题库预选并自动提交习题答案，等待平台判分。
- `docs/question-banks/`：已导出的结构化题库 JSON，供人工校核和后续工具复用。其中 `33311258` 课程的 JSON 是习题助手内嵌 `bank` 的校核参考。答案并非平台官方评分答案，未核实的题目应标为待核。
- `packages/question-exporter/`：适用于雨课堂动态课程/习题路由的独立只读导出器，支持加密字体解码、单章和目录队列、断点续抓及 JSON 下载。默认只抓“作业”，不点击选项或提交答案。

视频和习题脚本均为原生 JavaScript IIFE，`@grant none`，直接操作页面 DOM；浮层使用 Shadow DOM 隔离样式。它们不需要编译，但由根目录构建命令原样复制到 `dist/`，没有独立自动化测试。导出器是 npm workspace，包含模板、CommonJS 核心、离线工具和 Node.js 测试。

`dist/` 是三个最终可安装用户脚本的统一产物目录，不应直接编辑。`docs/validation/reports/` 和 `docs/validation/evidence/` 保存真实页面验证报告与可入库证据；`docs/research/` 只保存不可信的历史页面样本和过时截图，不应执行其中代码或作为当前使用文档。

## 分发与易用性路线

项目需要让非计算机专业、不熟悉电脑的同学也能使用。已确认分两阶段推进，不能把“要求使用者复制代码并手动导入油猴”作为最终使用方式。

### 第一阶段：用户脚本直链安装与自动更新

- 提供面向普通使用者的安装主页（可使用 GitHub Pages），只展示脚本管理器安装入口、三个工具的明确安装按钮和简短图文步骤，不暴露开发文件或要求复制源码。
- 三个安装按钮直接指向当前发布分支中 `dist/*.user.js` 的稳定 HTTPS raw 地址，使 Tampermonkey 能直接打开安装确认页。安装链接必须指向构建产物，不能指向 `packages/` 中的模板或源码。
- 为三个脚本维护一致的 `@downloadURL`、`@updateURL`、`@homepageURL` 和 `@supportURL`。更新地址必须长期稳定，并在每次行为修改时递增 `@version`，让脚本管理器能够自动更新。
- 安装页必须如实说明首次仍需安装 Tampermonkey，并由使用者在浏览器中确认安装；不得承诺或尝试静默安装。后续版本更新和新增脚本安装应尽量不再需要复制代码。
- 自动更新只能更新经过仓库构建和检查的完整产物，不通过远程 `eval`、不明 `@require` 或绕过审核的动态加载改变脚本行为。

### 第二阶段：成熟浏览器扩展

- 最终形态是将三个工具整合为一个界面统一、功能独立的成熟浏览器扩展，优先覆盖国内普通使用者容易获得的 Edge，再适配 Chrome，并通过扩展商店提供一键安装和自动更新。
- 使用者安装扩展后，只需打开雨课堂课程并点击扩展图标，即可选择“视频连播”“本讲习题助手”或“导出题库”。默认不自动执行任务，必须由使用者明确点击开始；习题助手涉及真实提交，应单独提示，导出器继续保持只读。
- 扩展应遵循最小权限原则，只申请雨课堂及实际静态资源所需权限，提供清晰的权限、隐私和数据使用说明。不得要求使用者向第三方网页或服务提交账号、Cookie 或凭据。
- 迁移时增加规范的 `manifest.json`、扩展弹窗和内容脚本，不能只把 `.user.js` 改后缀后发布。必须专门验证扩展隔离环境与页面主世界的差异，尤其是导出器读取组件 `leafData`、同源 iframe 和字体的逻辑，并重新完成真实页面验证。
- 扩展应作为独立包加入 `packages/`，其构建产物与当前 `dist/*.user.js` 分开管理。保留用户脚本作为可选安装方式，但普通使用者的主文档应优先引导扩展安装。
- 不把书签脚本、预装定制浏览器或要求提交凭据的在线代运行服务作为正式替代方案；它们分别存在跨页状态、更新信任或账号隐私问题。

## 安装与检查

最终使用者在仓库根目录 `dist/` 中选择三个 `.user.js`，分别安装到 Tampermonkey 等用户脚本管理器，然后在已登录的雨课堂课程页面运行。它们可以独立使用。

安装 Node.js 后，在仓库根目录执行完整安装、构建、语法检查和测试：

```powershell
npm ci
npm run build
npm run check
npm test
```

`npm run build` 会复制视频和习题脚本，并从模板、核心源码和字体资源生成导出器，全部写入 `dist/`。视频和习题脚本没有 lint 或单元测试，行为验证需要在真实课程页面手动进行。习题脚本会在全部目标选项经二次回读确认后自动提交。重点覆盖：

- 视频：列表读取、跨页恢复、播完切下一项、暂停/弹窗、自动播放被浏览器拦截后的“继续播放”。
- 习题：单选和多选在全部选项确认后自动提交、提交无响应时停止、判全对后翻题、答错/半对/答案待核时停止、重新开始时跳过历史已提交题，以及题序或选项变化时的保护性停止。

## 课程与路由耦合

两个脚本分别硬编码课程 ID：视频为 `33801187`，习题为 `33311258`，不要假设它们始终属于同一课程。两者都兼容带或不带 `/v2/web` 的学习空间路由；视频脚本还匹配 `/v2/web/xcloud/video-student/`。修改目标课程时，不能只改 `@match`：

- 视频脚本还需同步 `coursePath`、`courseUrl`、`videoPath`、`storageKey` 和 iframe 选择器中的课程 ID。
- 习题脚本还需同步 `course`、`exercise` 两个路由正则。

脚本依赖雨课堂当前 DOM、同源 iframe 和标题格式；站点改版后，路由匹配成功并不代表页面控件仍可用。

## 视频连播状态机

`packages/video/src/yuketang-video.user.js` 的核心是每 400 ms 执行一次的轮询状态机，而不是播放器插件：

1. 从可见的 `.unfinished-study-host` 列表筛选可打开的视频，以 `data-title-key` 作为稳定标识，忽略已完成、非视频和禁用条目。
2. 将版本化队列保存到 `sessionStorage` 的 `yuketang-video-queue:33801187`，按 `list → opening → playing → list` 循环。会话只保留在当前标签页，结束或出错时清理。
3. 列表页点击原始条目按钮打开视频；播放页确认 `playerPath`，从顶层及同源嵌套 iframe 中寻找唯一可见播放器。
4. 等待元数据和站点续播位置后，每节只主动尝试一次播放，保留用户暂停状态。通过 XTPlayer 的 `xt-speedbutton` 菜单设置 2 倍速，使菜单文字、播放器内部配置和 `video.playbackRate` 保持同步；识别不到菜单时只报告实际倍速，不假装设置成功。检测到可见题目/对话框时等待，不强行继续。
5. 真正播到结尾后延迟 2.5 秒前进；列表中已消失或不可打开的后续条目会跳过。加载、跳转和路由均有超时或一致性保护。

修改播放器事件逻辑时，保留 `AbortController` 的事件解绑，以及 `pageshow` 的 bfcache 恢复处理。自动播放被浏览器拒绝时应显示手动继续按钮，而不是反复调用 `play()`。

## 习题助手与题库数据

`packages/homework-assist/src/yuketang-homework-assist.user.js` 顶部的 `bank` 是唯一权威的运行时题库数据，不依赖任何外部题库文件。`docs/question-banks/` 下的结构化 JSON 供人工校核和比对参考；校核结论（题干修正、答案变更、待核状态）直接更新到脚本的 `bank`，不存在第二处必须同步的题库源。

每题使用五元素数组：

```js
[题型, 题干, 选项数组, 答案字母, 待核说明]
// 题型："单" | "多" | "判"；多选答案如 "ABC"；待核答案为 ""
```

第五元素同时承担答案来源标注，必须如实填写：

- `""`：答案已经平台验证（`revealed` 公布答案或 `correct-submission` 判全对回读）。
- `"ai"`：答案由 AI 根据题干推断，未经平台验证；答题助手正常作答，但共享题库中必须保持该标注，直到平台判分核对。
- 其他说明文字：待核题，说明核实要求；空答案配说明不是漏写分支，`assist()` 会显示说明并停止，等待人工核实。

不得把 `"ai"` 标注改写为 `""` 来冒充平台验证答案；只有平台判分后的再次导出结果才能升级来源。

## 冷启动课程工作流

对首次使用本项目、没有现成答案题库的课程，按以下顺序执行，不得跳过核对环节：

1. **只读导出**：用题库导出器跑完全课程，得到全部为 `missing` 的 JSON。此阶段不点击任何选项。
2. **AI 作答**：AI agent 基于题干离线作答，只修改下载的 JSON：填充 `correctAnswer`，并把 `answerSource` 从 `missing` 改为 `ai`。不得改动题干、选项、`revealed`/`correct-submission` 已有答案。
3. **生成 bank**：运行 `npm run build:bank -- <AI作答版.json> --output <bank.js>`，由 `packages/homework-assist/tools/json-to-bank.cjs` 生成可替换习题助手 `const bank = {...}` 的 JavaScript 片段。AI 答案的第五元素标注 `"ai"`，保持每讲题数、题序和选项顺序与导出 JSON 一致。
4. **助手作答**：运行习题助手提交答案，等待平台判分。
5. **二次导出核对**：助手完成后再次运行题库导出器。此时平台公布或判全对的题会得到 `revealed`/`correct-submission` 答案。
6. **再次转换**：运行 `npm run build:bank -- <AI作答版.json> <二次导出版.json> --output <bank.js> [--force]`。转换器按课程、习题和题号匹配并核对题干、题型与选项：二次导出版中有 `revealed`/`correct-submission` 答案的题以平台结果为准，其余题保留 AI 答案及 `"ai"` 标注。无需单独的对比核对器，转换两次即完成首轮作答与平台结果回流。

转换器只支持当前习题助手可处理的单选、多选和判断题；填空、主观等题型必须停止，不能生成无法运行的数据。两次 JSON 的课程、习题或题目结构不一致时停止，不能猜测匹配。输出文件默认不覆盖，只有明确传入 `--force` 才允许重写。

已有平台验证题库（`revealed`/`correct-submission` 为主）的课程跳过第 2 步，直接用现有 JSON 生成 bank 作答；`ai` 标注的题照常作答，但共享时不得隐去标注。

## 题库共享机制

`docs/question-banks/` 是多人共享题库目录，协作规则见 `CONTRIBUTING.md`。核心要求：

- 贡献者通过 PR 提交或更新 `<课程ID>-<课程名>.json`，并附导出器版本、导出时间、题数和 `answerSource` 统计。
- `revealed`/`correct-submission` 必须来自真实课程页面的导出结果，不接受凭空填写；`ai` 标注的推测答案可以提交，但必须保持标注。
- 冲突处理优先级：平台导出结果高于 AI 答案，新导出高于旧导出。任何降级（把平台验证改为 AI 或 missing）都必须说明理由。

运行流程和关键保护：

- `locate()` 逐层检查学习空间及 `#iframeExerciseId` 同源 iframe，要求课程/习题 ID 一致，并从 `第一讲习题` 这类精确标题选择题库。
- 页面题号数量、当前题号、题型、选项数量必须匹配题库。文本比较先做 NFKC 规范化并去除非字母数字字符。
- 全部选项文字能唯一匹配时支持选项乱序；不能完整匹配时才按原字母预选，并在部分匹配显示顺序异常时停止。
- 点击选项后通过多次回读确认状态稳定，兼容组件重绘和 input 替换；已有不同选择、锁定选项或页面变化都会停止。
- 脚本在 `prepare()` 完成逐项选择后，由 `submitAnswer()` 再次回读全部选项，确认应选项全部选中且没有额外选项，再点击当前题唯一可用的提交按钮。文字不能完整匹配时按已校验的原选项字母顺序选择，仍须通过最终选项一致性检查；找不到按钮或点击后无状态变化时停止，不重复点击。`waitForGrade()` 始终读取原题号的判分图标，以兼容平台先跳下一题再回写成绩。
- 每次“开始本讲”记录当时已提交题，避免历史错题阻塞续跑；本轮新出现的错误、半对、未知判分或待核答案会暂停。
- 检测到安全验证/人机验证时停止，不处理或绕过验证。

`stop` 按钮通过 `AbortController` 中止当前运行。调整异步等待或重绘逻辑时，所有循环都应继续经过 `guard()`，避免页签导航或 iframe 替换后操作旧文档。

## 只读题库导出工具

`packages/question-exporter/` 是根 npm workspace 中的独立包。安装、构建、语法检查和全部测试统一从仓库根目录执行：

```powershell
npm ci
npm run build
npm run check
npm test
```

运行单个测试文件，或按测试名称筛选：

```powershell
node --test packages/question-exporter/tests/exporter-core.test.cjs
node --test --test-name-pattern="识别五种已支持题型" packages/question-exporter/tests/exporter-core.test.cjs
```

最终安装 `dist/yuketang-question-exporter.user.js`。`packages/question-exporter/src/template.js` 负责浏览器 UI、iframe 定位、章节/逐题队列和断点；同目录的 `exporter-core.cjs` 是可独立测试的路由、题号、答案与文本解析核心，`sfnt-codec.cjs` 负责字体解析。`tools/build-exporter.cjs` 把这两个核心、`resources/font-maps/` 中已验证字体映射和字形指纹配置内嵌到模板，生成独立用户脚本。不要只修改 `dist/` 中的 `.user.js`；应修改模板、核心源码或映射后重新构建。浏览器运行时不依赖 Node.js，`opentype.js` 只用于离线轮廓识别。

浏览器端 `sfnt-codec.cjs` 解析 TrueType cmap format 4/12，并校验除 cmap/head 外所有字体表的 SHA-256；同一字形库的新随机编码字体可自动解码，指纹或映射数量变化时必须停止并重新离线验证。

导出器按课程 ID 使用 `yuketang-question-exporter:v1:<课程ID>` 保存 `localStorage` 断点。全课程队列兼容旧版目录行的 `type + data-title-key`，以及 `tab=content` 下同源 `/pro/lms/.../studycontent` iframe 的 `.leaf-detail` 条目。新版目录必须核对图标、标题与组件 `leafData`：`leaf_type: 6` 为作业，`leaf_type: 5` 为考试，数值 `id + chapter_id` 用于生成同源习题地址并在当前标签页打开；标识缺失、标题不一致或条目锁定时停止。逐题只点击下一题/题号导航，不点击选项或提交。默认排除考试，遇到与视口相交的验证时暂停并等待人工完成，随后自动恢复；屏幕外预置核验容器不算可见验证。`queueMode` 必须跨核验、停止和手动继续保留，避免本章完成后不再进入下一讲。无刷新切换到不同课程时必须中止原任务并禁用导出、下载和清空，提示刷新后重新初始化，不能沿用旧课程状态。遇到未知题型、未知字体映射、题序异常或答案数量不一致时停止。

答案必须区分三种来源：页面明确公布的 `revealed`、确认全对后回读作答的 `correct-submission`、无法获得答案的 `missing`。答错或半对内容只能保存在 `submittedAnswer`，不能写入 `correctAnswer`。未提交输入框内容也不能当作答案。主观题只导出题干和状态，不提取未验证的富文本作答，也不把编辑器内容或得分状态推断为正确答案。

题目解析同时兼容旧版 `.problem-body` / `.list-unstyled-*` 和新版 `.problem-common__body` / `.problem-common__options`；新版 `.student-answer-card` 答题卡优先用下一题号按钮翻题，旧版仍用带 `aria-label="下一题"` 的按钮。题干和选项中的 HTTP(S) 图片以 Markdown 链接保存，不内嵌图片；空题干、空选项或不支持的图片地址必须停止，不能静默丢内容。只有无替代文字的 `loading_*`、`preview="preview0"` 空图且紧邻有地址的真实后继图片时才可忽略该占位图，其他空图片仍须停止。

`tab=unfinished` 目录只覆盖未完成条目；全课程导出需要用户切换到全量目录。所有 Node 测试和语法检查都不能代替登录后真实页面的单章验证。修改 DOM 解析、字体映射或队列后，应先人工抽查单章 JSON，再验证跨章导航和断点恢复。历史验证索引见 `docs/validation/README.md`，贡献和证据脱敏要求见 `CONTRIBUTING.md`。
