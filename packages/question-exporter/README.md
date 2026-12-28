# 雨课堂题库只读导出器

从已登录、自己有权访问的雨课堂习题页面读取题目，保存为 JSON。支持单选、多选、判断、填空题和主观题题干，以及当前已分析的 `exam-data-decrypt-font` 加密字体。

**导出器不会点击选项或提交答案，不会故意答错换取答案，也不会绕过安全验证。** 自动运行时只点击章节打开按钮和“下一题”/题号导航。

## 直接使用

浏览器使用不需要安装 Node.js。安装仓库根目录构建好的：

```text
dist/yuketang-question-exporter.user.js
```

将它添加到 Tampermonkey，确认浏览器已允许该扩展运行用户脚本。导出时最好暂停其他会操作同一习题页面的答题脚本。

### 1. 先验证单章

1. 打开课程中的一章习题，例如 `/ai-workspace/lms-graph/课程ID/exercise/习题ID`。
2. 等题目和字体加载完成，手动切换到第 1 题。
3. 点击右下角“导出当前章”。
4. 脚本逐题读取并自动翻到下一题，结束后点击“下载 JSON”。

如果是中断后的本章续抓，当前题号必须与断点一致；脚本会提示应切换到第几题。重新导出已完成章节会从第 1 题重新开始。若翻题点击后题号一直未变化，脚本会重新获取导航控件并只重试一次；其他解析错误不会触发重试。新版 `.student-answer-card` 答题卡优先使用连续的下一题号按钮，旧版页面仍使用带 `aria-label="下一题"` 的导航按钮。

### 2. 再运行全部章节队列

1. 打开 `/v2/web/studentLog/课程ID` 课程学习目录，点击“学习内容”（URL 通常为 `tab=content`），等待动态章节列表出现。
2. **需要全课程时，使用能同时看到已完成和未完成作业的“学习内容”全量目录。** URL 中的 `tab=unfinished` 只表示“未完成”列表，不在该列表里的章节无法被加入新队列。
3. 点击“开始 / 继续全部章节”。脚本会依次打开目录中的“作业”，逐章导出，再返回目录。
4. 全部完成后点击“下载 JSON”。

新版“学习内容”目录位于同源 `/pro/lms/.../studycontent` iframe。导出器会核对可见条目的图标、标题和组件 `leafData`，其中 `leaf_type: 6` 为作业、`leaf_type: 5` 为考试；只有数值 `id`、`chapter_id` 和课程 ID 均校验通过才会生成同源习题地址，并在当前标签页打开。标识缺失、标题不一致或条目锁定时停止，不猜测目标地址。

默认排除“考试”。只有首次建立队列前勾选“包含考试”才会加入考试条目；已有队列不会被复选框偷偷改变。如需重新建队列，先下载备份，再清空本课程进度。

每题都会保存到当前站点 origin 下的 `localStorage`，键为：

```text
yuketang-question-exporter:v1:<课程ID>
```

不同课程分开保存。停止、报错或页面刷新后，已保存题目不会立即丢失；清理浏览器站点数据会删除这些进度，所以重要结果应及时下载。停止全课程队列后，回到目录点击“开始 / 继续全部章节”即可恢复队列。

如果通过浏览器前进/后退或站内路由无刷新切换到另一课程，脚本会停止原任务并禁用导出、下载和清空按钮，防止把旧课程状态写入新课程。此时请刷新页面，让脚本按当前课程重新初始化；返回原课程则可继续操作。

从 0.3.0 起，检测到安全核验时任务会保留当前断点并等待人工完成，不操作核验控件。核验消失后会自动恢复；即使平台刷新 iframe，也会根据本地运行状态恢复。队列模式单独保存，因此在核验或手动停止后点击“继续当前章”，本章完成仍会继续下一讲，不会意外退化为单章任务。

## 答案来源与限制

每题的 `answerSource` 明确记录答案依据。导出器自身只产生下表前三种值：

| 值 | 含义 |
| --- | --- |
| `revealed` | 页面“正确答案”区明确公布的答案。 |
| `correct-submission` | 页面判为全对，但没有公布答案；回读本次已选选项或填空作答作为答案。 |
| `missing` | 未提交、未公布，或无法确认全对；`correctAnswer` 为 `null`。 |

共享题库文件（`docs/question-banks/`）中可能出现第四种值 `ai`，表示冷启动工作流中由 AI 根据题干离线推断、未经平台验证的答案；它由人工离线写入，不是导出器输出，标注与升级规则见根目录 `CLAUDE.md` 的“冷启动课程工作流”。

答错或半对内容只会出现在独立字段 `submittedAnswer`，**不会被复制到 `correctAnswer`**。未提交的填空输入也不会被当成正确答案。主观题保存题干和作答状态，但不提取富文本编辑器中的作答内容，也不把编辑器内容或得分状态推断为正确答案。缺答案题目需要之后人工补全，脚本不会猜测。

其他边界：

- 遇到不支持的题型、空题干、空选项、选项与答案字母不一致、填空数量不一致、未知加密字符、多个无法区分的字体或页面结构异常时停止，而不是输出猜测结果。
- 检测到与视口相交的安全验证/人机验证时暂停，不操作或绕过核验；人工完成后自动恢复，也可随时停止。完全位于屏幕外的预置核验容器不会被误判为可见验证。
- 只读取同源 iframe；雨课堂 DOM 或路由改版后需要同步修改解析器。
- 当前支持单选、多选、判断、填空和主观题题干；论述等其他未识别题型仍会停止。主观题的富文本作答不在当前结构化导出范围内。

## JSON 结构

```json
{
  "format": "yuketang-question-bank",
  "version": 1,
  "courseId": "33451874",
  "chapters": [
    {
      "key": "90568707",
      "title": "章节标题",
      "status": "complete",
      "questions": [
        {
          "order": 1,
          "type": "single",
          "stem": "题干",
          "options": [{ "letter": "A", "text": "选项内容" }],
          "correctAnswer": "A",
          "answerSource": "revealed",
          "submissionStatus": "wrong"
        }
      ]
    }
  ],
  "summary": {
    "chapters": 1,
    "questions": 1,
    "revealed": 1,
    "correctSubmission": 0,
    "missing": 0
  }
}
```

选择题答案是排序后的字母字符串，例如 `AC`；判断题页面公布的“正确/错误”分别记录为 `A/B`，来源为 `revealed`。填空答案是 `{ "blank": 1, "answer": "内容" }` 数组。`allowUnordered` 表示页面注明“可乱序作答”。主观题使用 `type: "subjective"`，`options` 为空数组，`blankCount` 为 0；未验证的富文本作答不会写入 `submittedAnswer` 或 `correctAnswer`。`status: "error"` 的章节可能只有部分题目，并带有 `error` 说明。

题干或选项中的 HTTP(S) 图片保存为 Markdown 图片链接，例如 `![新的图片](https://.../image.png)`；JSON 只保留图片地址，不内嵌图片文件，离线查看图片需要另行保存资源。相对地址会转换为基于当前习题 iframe 的绝对地址；空地址或非 HTTP(S) 地址会停止。唯一例外是已经由真实页面确认的 `loading_*` 空占位图：它必须没有替代文字、`preview="preview0"`，并且紧邻一张有地址的后继图片才会被忽略；其他空图片不会静默跳过。

## 开发与构建

只有修改源码或重新生成字体映射时才需要 Node.js。

在**仓库根目录**执行：

```powershell
npm ci
npm run build
npm run check
npm test
```

`npm run build` 将 `src/exporter-core.cjs`、`src/sfnt-codec.cjs`、已验证的 `resources/font-maps/exam_font_*.json` 和自动字形指纹配置内嵌进 `src/template.js`，在根目录 `dist/` 生成独立用户脚本。浏览器运行时不需要 `opentype.js`、网络字体分析服务或其他模块。自动识别新字体时只下载页面已经使用的公开字体文件，不发送账号凭据。

普通单元测试不依赖真实字体。若本机保留加密字体和参考字体，可同时运行真实字体集成测试：

```powershell
$env:YKT_ENCRYPTED_FONT = "D:\字体样本\encrypted.ttf"
$env:YKT_REFERENCE_FONT = "D:\字体样本\SourceHanSansSC-ExtraLight.otf"
npm test
```

测试中的真实样本应映射 882 个 code point，最大轮廓差异不得超过 24；当前样本实际最大差异为 11。该数字是当前字体样本的验证结果，不代表未来所有字体。

### 动态字体自动识别

从 0.2.0 起，遇到同系列的新字体 URL 不再需要逐份更新脚本。三份样本的对比证明：平台只随机改写了 `cmap` 字符编码和字体校验头，字形内容及字形索引保持不变。浏览器会：

1. 下载当前页面已经使用的字体，请求不携带账号凭据。
2. 对除 `cmap`/`head` 外的全部 SFNT 表计算 SHA-256，确认字形库与已验证样本完全一致。
3. 解析 `cmap` format 4/12，按稳定的字形索引生成当前字体映射。
4. 要求映射数量与已验证的 882 个字符一致，否则停止。

指纹不同、字体下载失败、字符指向未知字形或映射数量变化时仍会停止。这表示字形库可能真的变了，需要重新做离线轮廓验证，不能强行套用旧配置。

自动字形配置的生成命令如下。字体工具命令在本包目录执行：

```powershell
cd "packages/question-exporter"
node tools/build-font-profile.cjs "resources\font-maps\glyph-profile-source-han-2.004.json" "<字体1.ttf>" "<字体1.report.json>" "[字体2.ttf]" "[字体2.report.json]"
```

可追加多组字体和报告。生成器会交叉验证所有字体的指纹、字形索引及自动映射，只有全部一致才输出配置。

### 新字体的完整轮廓验证

只有指纹变化、需要验证全新字形库时，才需要下面的完整流程。

当前内置映射：

```text
https://fe-static-yuketang.yuketang.cn/fe_font/product/exam_font_406141f644fa4418843e43aba5cc6ae5.ttf
https://fe-static-yuketang.yuketang.cn/fe_font/product/exam_font_20022e72bd82453fbd2504d4202da2d8.ttf
https://fe-static-yuketang.yuketang.cn/fe_font/product/exam_font_90fd3dccda9f4416b105ac4cde467cac.ttf
```

参考字体是 **Source Han Sans SC 2.004 ExtraLight**。版本不一致可能产生误匹配，因此生成器会比较字形轮廓，差异过大时默认拒绝输出。

```powershell
cd "packages/question-exporter"
node tools/decode-font.cjs "<加密字体.ttf>" "<参考字体.otf>" "resources\font-maps\新字体.json" "<完整字体URL>"
npm run build
npm run check
npm test
```

同时会生成 `新字体.report.json`，记录每个字形的候选与轮廓差异。`--allow-uncertain` 只用于人工分析，不应在无法确认映射时用于正式导出。字体映射不全或参考版本不确定时，必须停止并补齐映射，不能保留乱码。

## 文件

- `src/template.js`：浏览器 UI、iframe 定位、逐题队列、断点与下载。
- `src/exporter-core.cjs`：可独立测试的路由、题号、答案和文本解析函数。
- `src/sfnt-codec.cjs`：浏览器端 TrueType cmap 解析及字形库 SHA-256 指纹校验。
- `tools/decode-font.cjs`：Node.js 字体映射生成器。
- `tools/build-font-profile.cjs`：交叉验证动态字体并生成自动字形配置。
- `tools/build-exporter.cjs`：将核心代码和映射打包成单个用户脚本。
- `resources/font-maps/`：已验证映射及生成报告。
- `tests/`：Node.js 内置测试运行器测试。
- `../../dist/yuketang-question-exporter.user.js`：统一构建后的最终安装文件。
- `exports/`：可供手动保存导出结果的目录；浏览器下载默认仍由浏览器管理。

静态检查和单元测试不能证明真实网页交互已验证。首次使用务必先导出单章，并人工抽查题干、选项、答案来源和缺失答案数量，再运行全课程队列。
