# 雨课堂自动化用户脚本

三个可独立安装的 Tampermonkey 用户脚本：视频连播、课程习题助手，以及只读题库导出器。仓库同时保留完整源码、构建工具、自动化测试和真实页面验证记录。

> 请只在自己已登录且有权访问的课程中使用。三个脚本用途不同：习题助手会自动提交已确认的参考答案；题库导出器不会点击选项或提交答案，也不会绕过安全验证。

## 安装

先在浏览器中安装 [Tampermonkey](https://www.tampermonkey.net/) 等用户脚本管理器，再打开下表中的脚本文件，复制全部内容并创建新脚本。也可以将本地下载的 `.user.js` 文件直接导入脚本管理器。

| 脚本 | 版本 | 默认课程 | 行为 | 最终文件 |
| --- | --- | --- | --- | --- |
| 视频连播 | 1.2.6 | `33801187` | 按未完成列表连播视频，并通过播放器菜单设置 2 倍速 | [`dist/yuketang-video.user.js`](dist/yuketang-video.user.js) |
| 习题助手 | 1.1.1 | `33311258` | 按内置题库选择答案，二次确认后自动提交并等待判分 | [`dist/yuketang-homework-assist.user.js`](dist/yuketang-homework-assist.user.js) |
| 题库导出器 | 0.4.5 | 按当前课程路由识别 | 只读导出单章或全课程题目为 JSON，支持断点续抓 | [`dist/yuketang-question-exporter.user.js`](dist/yuketang-question-exporter.user.js) |

视频和习题脚本目前硬编码了课程 ID，并非通用课程工具。修改课程时，需要同步修改路由、存储键等耦合配置，详见各包说明和 [`CLAUDE.md`](CLAUDE.md)。

## 使用文档

- [视频连播说明](packages/video/README.md)
- [习题助手说明](packages/homework-assist/README.md)
- [题库导出器完整说明](packages/question-exporter/README.md)
- [导出的结构化题库 JSON](docs/question-banks/README.md)
- [真实页面验证记录](docs/validation/README.md)

题库中的参考答案并非平台官方评分答案，标有“待核”的题目需要人工确认。首次使用导出器时，请先导出单章并人工抽查 JSON，再运行全课程队列。

## 仓库结构

```text
.
├── dist/                             # 统一构建后的可安装脚本，不应直接编辑
├── packages/
│   ├── video/
│   │   └── src/                      # 视频连播原始用户脚本
│   ├── homework-assist/
│   │   ├── src/                      # 习题助手及内嵌题库
│   │   ├── tools/                    # JSON 转 bank 工具
│   │   └── tests/                    # 转换器自动化测试
│   └── question-exporter/
│       ├── src/                      # 浏览器模板、解析核心、字体解码器
│       ├── tools/                    # 构建和离线字体分析工具
│       ├── tests/                    # Node.js 自动化测试
│       └── resources/font-maps/      # 已验证字体映射和字形指纹
├── scripts/                          # 仓库级构建与语法检查入口
├── docs/
│   ├── question-banks/                 # 当前正式导出的结构化题库 JSON
│   ├── validation/
│   │   ├── reports/                  # 真实页面验证报告
│   │   └── evidence/                 # 可入库的 JSON 与审计证据
│   ├── research/                     # 历史页面样本和过时截图
│   └── question-banks/               # 结构化题库 JSON（含校核参考）
├── package.json                      # npm workspace 与统一命令
└── package-lock.json
```

最终使用者只需关注 `dist/`。开发源码、辅助工具、测试和历史材料均与该目录分离。

## 开发

推荐使用 Node.js 24。在仓库根目录执行：

```powershell
npm ci
npm run build
npm run check
npm test
```

- `npm run build`：复制两个独立脚本，并从模板、解析核心和字体资源生成导出器，全部输出到 `dist/`。
- `npm run check`：检查源码、构建工具和最终脚本的 JavaScript 语法。
- `npm test`：运行题库转换器和导出器的全部 Node.js 测试；缺少本机真实字体样本时，对应集成测试会明确跳过。

单独运行解析核心测试，或把 AI 作答 JSON 转换为习题助手的 `bank`：

```powershell
npm run test:core
node --test --test-name-pattern="识别五种已支持题型" packages/question-exporter/tests/exporter-core.test.cjs
npm run build:bank -- "<AI作答版.json>" --output "<bank.js>"
```

二次导出后再次转换，平台答案会逐题覆盖 AI 答案：

```powershell
npm run build:bank -- "<AI作答版.json>" "<二次导出版.json>" --output "<bank.js>" --force
```

不要只修改 `dist/` 中的生成文件。贡献流程、题库转换与共享要求和真实页面验证边界见 [`CONTRIBUTING.md`](CONTRIBUTING.md)。
