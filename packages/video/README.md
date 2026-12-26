# 雨课堂视频连播

源码位于 `src/yuketang-video.user.js`，构建后安装仓库根目录的 `dist/yuketang-video.user.js`。

当前版本 `1.2.6` 针对课程 `33801187`：从“未完成”列表读取视频，按顺序连播，并通过 XTPlayer 菜单设置 2 倍速。脚本使用当前标签页的 `sessionStorage` 保存队列，支持暂停、可见弹窗、跨页恢复和自动播放被浏览器拦截后的手动继续。

该脚本依赖当前课程 ID、雨课堂 DOM、同源 iframe 和播放器菜单。修改目标课程时不能只改 `@match`，还需同步 `coursePath`、`courseUrl`、`videoPath`、`storageKey` 和 iframe 选择器。

本包没有独立构建步骤或自动化测试；根目录 `npm run build` 会原样复制源码，`npm run check` 会检查语法。行为仍需在真实课程页面人工验证。
