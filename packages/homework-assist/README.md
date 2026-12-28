# 雨课堂本讲习题助手

源码位于 `src/yuketang-homework-assist.user.js`，构建后安装仓库根目录的 `dist/yuketang-homework-assist.user.js`。

当前版本 `1.1.1` 针对课程 `33311258`（《中国式现代化的理论与实践》）。脚本按内嵌题库预选参考答案，回读确认全部选项后自动提交，获得全对再翻题；答错、半对、答案待核、页面结构变化或出现安全验证时停止。

**该脚本会真实提交答案，不是只读工具。** 请只在自己有权作答的课程中使用，并在运行前核对题库。

脚本的 `bank` 是唯一权威的运行时题库数据。人工校核以 [`docs/question-banks/33311258-中国式现代化的理论与实践.json`](../../docs/question-banks/33311258-中国式现代化的理论与实践.json) 为参考，校核结论直接更新到本文件中的 `bank`。答案并非平台官方评分答案，请保持题数、题序和选项顺序与真实页面一致。

## JSON 转换为 bank

在仓库根目录使用转换器。只有 AI 作答版时：

```powershell
npm run build:bank -- "<AI作答版.json>" --output "<bank.js>"
```

答题助手作答并再次导出后，把二次导出版作为第二个输入：

```powershell
npm run build:bank -- "<AI作答版.json>" "<二次导出版.json>" --output "<bank.js>" --force
```

转换器逐题使用二次导出版中的 `revealed`/`correct-submission` 答案；导出版仍缺答案的题保留 AI 答案和 `"ai"` 标注。输出是 `const bank = {...};` JavaScript 片段，可替换脚本中的同名变量。课程、习题、题号、题干、题型或选项不匹配时停止，避免答案配错；输出文件默认不覆盖，只有明确传入 `--force` 才重写。

当前运行时只支持单选、多选和判断题。填空、主观题会停止转换；使用其他课程时还需同步适配脚本的课程路由和 `locate()` 的章节标题规则。

转换器有 Node.js 自动化测试；习题助手脚本本身仍没有独立构建步骤或页面自动化测试。根目录 `npm run build` 会原样复制脚本，`npm run check` 会检查语法，`npm test` 会运行转换器测试。自动提交行为仍需在真实页面人工验证。
