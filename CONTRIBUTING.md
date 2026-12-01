# 贡献指南

感谢你愿意改进纳豆。这个项目刻意保持小而专注：导出用户自己的豆瓣书影音记录（电影、读书、音乐），生成可审查的本地文件并支持迁移至 Letterboxd。

## 开始之前

- 功能应服务于豆瓣记录导出、备份或 Letterboxd 迁移；
- 不引入开发者服务器、广告、统计 SDK 或不必要的第三方数据服务；
- 不收集密码、完整 Cookie 或与导出无关的浏览活动；
- 涉及权限、数据处理或外部服务时，同步更新 README、隐私政策和安全说明。

## 本地开发

项目没有构建步骤或第三方运行时依赖。修改源码后，在 `chrome://extensions/` 或 `edge://extensions/` 中重新加载扩展，并刷新已打开的豆瓣页面。

提交前运行：

```powershell
node --check background.js
node --check letterboxd-import.js
node --check letterboxd-list-bridge.js
node --check popup.js
node --check content.js
node --check parser-utils.js
node --test tests/title-parser.test.js tests/export-flow.test.js
```

还应手动检查与你的改动相关的流程，例如首次导出、暂停继续、日期边界、多品类混选、Letterboxd 自动导入或重置。

## 提交 Pull Request

1. 从最新 `main` 创建分支；
2. 让一次提交或一次 PR 聚焦于一个清晰目标；
3. 在说明中写明改了什么、为什么改以及如何验证；
4. UI 改动请附截图，豆瓣页面结构改动请提供脱敏后的示例；
5. 等待 GitHub Actions 检查通过。

报告问题时，请勿公开真实 Cookie、账号标识、导出文件或未脱敏截图。
