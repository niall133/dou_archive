<p align="center">
  <img src="assets/icon-128.png" width="96" height="96" alt="纳豆图标" />
</p>

<h1 align="center">纳豆 · dou_archive</h1>

<p align="center">把自己的豆瓣电影、读书、音乐记录，清楚、完整地保存到本地，并轻松迁移至 Letterboxd。</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/fgfjgngijgnagdelcnbbfhnkjhibcmpi"><img alt="Chrome Web Store" src="https://img.shields.io/badge/Chrome_Web_Store-安装纳豆-4285F4?logo=googlechrome&logoColor=white" /></a>
  <a href="https://github.com/niall133/dou_archive/releases/latest"><img alt="GitHub Release" src="https://img.shields.io/github/v/release/niall133/dou_archive?logo=github&label=Release" /></a>
  <a href="https://github.com/niall133/dou_archive/actions/workflows/ci.yml"><img alt="Checks" src="https://github.com/niall133/dou_archive/actions/workflows/ci.yml/badge.svg" /></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/github/license/niall133/dou_archive" /></a>
  <img alt="Manifest V3" src="https://img.shields.io/badge/Manifest-V3-087B50" />
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/fgfjgngijgnagdelcnbbfhnkjhibcmpi"><strong>从 Chrome Web Store 安装</strong></a>
  · <a href="https://github.com/niall133/dou_archive/releases/latest">下载最新版</a>
  · <a href="#导入-letterboxd">迁移到 Letterboxd</a>
</p>

纳豆是一款专注于豆瓣个人记录导出与 Letterboxd 迁移的桌面版 Chrome / Edge 扩展。它支持在任意豆瓣页面一站式读取当前登录账号的**电影、读书、音乐**（看过/读过/听过、想看/想读/想听、在看/在读/在听）记录，可生成按品类专属表头的 CSV、结构化 JSON，以及面向 Letterboxd 账户、Watchlist 和普通列表的电影导入文件。

没有账号服务器、在线影视库、统计服务或第三方影片数据库。数据整理全部在浏览器本机完成。

## 功能

- 一站式导出豆瓣**电影 / 读书 / 音乐**记录，自动拆分读书作者/出版社/出版时间与音乐歌手/发行时间/类型/流派
- 支持 CSV（多品类按品类分别生成专属表头表格）与 JSON
- 仅勾选电影时可按目标生成 Letterboxd 账户、Watchlist 和普通列表导入文件
- 支持全部、指定年月和自定义日期区间
- 正确拆分中文片名与原名 / 别名
- 导出评分、标记日期、标签、短评、豆瓣链接、封面链接和影片信息
- 支持暂停、继续和失败重试
- 支持一键停止任务并恢复初始状态
- 提供只读的网页兼容性检查
- 对网络超时、安全验证、空列表、页面结构异常和存储异常给出明确提示
- Letterboxd 大文件按大小与条数保守拆分，并显示每个文件的条数和大小
- 全程在浏览器本机处理，导出文件直接进入下载目录

## 安装

### Chrome Web Store（推荐）

访问[纳豆的 Chrome Web Store 页面](https://chromewebstore.google.com/detail/fgfjgngijgnagdelcnbbfhnkjhibcmpi)，点击“添加至 Chrome”。商店版本可由浏览器自动更新，也是普通用户最省心的安装方式。

Chromium 内核的 Edge、Brave 等浏览器通常也可以从 Chrome Web Store 安装；具体取决于浏览器自身的扩展商店策略。

本扩展面向桌面浏览器。Chrome iOS、手机浏览器和其他不支持桌面扩展的环境无法运行本项目。

### 从 GitHub Release 手动安装

1. 打开项目的 [Releases](https://github.com/niall133/dou_archive/releases)。
2. 下载最新 ZIP 并解压到一个固定目录。
3. Chrome 打开 `chrome://extensions/`；Edge 打开 `edge://extensions/`。
4. 开启“开发者模式”。
5. 点击“加载已解压的扩展程序”，选择包含 `manifest.json` 的目录。

手动安装版本不会自动跟随 Chrome Web Store 更新。加载后不要移动或删除该目录，否则浏览器将无法继续加载扩展。

## 使用

1. 在桌面版 Chrome / Edge 中登录自己的豆瓣账号（如迁移至 Letterboxd，请同时在当前浏览器登录 Letterboxd 账号）。
2. 打开任意豆瓣页面（`movie` / `book` / `music` / `www.douban.com`）并刷新一次；不需要停留在具体的“看过 / 想看 / 在看”列表页。
3. 点击浏览器工具栏中的「纳豆」，跟随四步极简对话引导：
   - **第 1 步**：选择「导出豆瓣记录到本地」或「将电影一键导入 Letterboxd」；
   - **第 2 步**：按品类 × 状态自由混选（电影、读书、音乐可任意组合）；
   - **第 3 步**：选择标记时间范围（支持全部时间、按年月、自定义区间；多选时可统一设时间，也可逐项分别设定）；
   - **第 4 步**：核对最终清单（单击任意项右侧时间胶囊可单独微调），点击开始即可。
4. 本地导出完成后，CSV 或 JSON 文件会自动保存到浏览器下载目录；点击弹窗底部的「详细使用说明 ↗」可在新标签页查看完整图文说明。

日期筛选依据的是豆瓣“标记日期”，不是影片上映日期。所选区间没有记录时，扩展会明确提示，不会生成空文件。

任务运行在当前豆瓣标签页中。关闭扩展弹窗不会中断任务；关闭或刷新承载任务的豆瓣标签页会停止当前运行，但已经保存的进度可以继续。

## 文件格式

- **CSV**：按品类分别生成专属表头表格（自带 UTF-8 BOM），适合 Excel、Numbers、WPS、数据库或数据分析工具；以 `= + - @` 开头的文本会经过公式前缀防护。
- **JSON**：适合备份、二次开发或导入其他程序，包含筛选条件和完整记录数组。
- **Letterboxd**：按豆瓣电影状态生成面向不同导入目标的 UTF-8 CSV，并支持一键自动打开确认页填充文件。

## 导入 Letterboxd

请先确保当前浏览器已登录 **Letterboxd 账号**。纳豆支持自动打开对应导入页并帮你填好 CSV 文件，但**不会替你登录或点击最终确认提交**，请核对匹配结果后手动点击页面保存按钮：

1. 第 1 步选择 **将电影一键导入 Letterboxd**；
2. 第 2 步勾选需要迁移的状态（**建议仅选「看过」和「想看」**：豆瓣「在看」多为电视剧，Letterboxd 对剧集适配较差，导入后常需手动修改甚至缺少条目）；
3. 抓取整理完成后，点击「打开 Letterboxd 确认页 ↗」（或勾选整理完自动打开）；
4. 扩展悬浮助手会自动将本批 CSV 填进对应页面；请核对匹配结果，**向下滚动到底部并手动点击页面上的绿色 Import 按钮（新建列表页为绿色 Save 按钮）**完成保存，再点助手里的「我已保存，继续下一批 / 关闭助手」。

> 也随时可以在完成页或悬浮助手中点击「下载 CSV 备份 / 下载本批 CSV」，按下方对照表手动上传兜底。

| 豆瓣状态 | 文件名标识 | 目标网址 | 页面确认操作 | 保留内容 |
| --- | --- | --- | --- | --- |
| 看过（推荐） | `letterboxd-watched-*.csv` | [https://letterboxd.com/import/](https://letterboxd.com/import/) | 助手自动填充 CSV → 核对匹配结果 → 滑到底部点击绿色 **Import** 按钮 | 片名、年份、评分、观看日期、标签、短评 |
| 想看（推荐） | `letterboxd-watchlist-*.csv` | [https://letterboxd.com/watchlist/](https://letterboxd.com/watchlist/) | 助手自动填充 CSV → 核对匹配结果 → 滑到底部点击 **Import / 确认** 按钮 | 片名、年份 |
| 在看（谨慎选择） | `letterboxd-list-*.csv` | [https://letterboxd.com/list/new/](https://letterboxd.com/list/new/) | 助手自动填好列表标题与 CSV → 核对片单 → 点击绿色 **Save** 按钮 | 片名、年份；短评、标签和日期写入 Notes |

三种入口使用同一套通用 CSV 识别规则，但导入行为不同。请勿混用入口，例如把“想看”文件导入账户会将影片标记为“看过”。详见 [Letterboxd 官方导入文档](https://letterboxd.com/about/importing-data/)。

同一目标出现多个 `part` 文件时，悬浮助手会自动排队分批引导；每个文件都包含表头。上传前请先登录 Letterboxd，并在确认页面检查电视剧、同名影片和未识别条目。

豆瓣未提供 Letterboxd、TMDB 或 IMDb ID，因此 Letterboxd 会依据片名和年份匹配；电视剧、同名影片或不同地区译名可能匹配错误，务必检查确认页。为降低大文件导入时的卡顿，扩展会同时按约 800KB 和 1500 条记录进行保守拆分，每一部分都会保留表头。单条记录本身过长时，文件仍可能超过建议大小，需要缩短该条短评后重新导出，或手动编辑对应 CSV。

豆瓣页面上以空格分隔的多个标签，会在 Letterboxd 账户文件中转换为其要求的逗号分隔格式；通用 CSV 和 JSON 保留豆瓣原始标签文本。

## 暂停、继续与恢复

- 暂停后，已经读取的记录和分页位置会保存在扩展本地；
- 使用相同账号、状态、日期范围和格式时，可以继续兼容的任务；
- 重新打开弹窗会恢复上次任务的范围、日期和文件格式；如果任务仍在运行，弹窗会连接承载任务的豆瓣标签页；
- 网络超时、限流或安全验证不会丢弃已经保存的进度；
- 底部「重置」会停止任务，并清除本地缓存、进度与导入队列。

重置不会删除已经下载的文件，也不会修改豆瓣或 Letterboxd 账户。

## 导出字段

- **电影**：状态、豆瓣条目 ID、中文片名、原名 / 别名、上映年份、评分、标记日期、标签、短评、影片信息、豆瓣链接、封面链接。
- **读书**：状态、豆瓣条目 ID、书名、原名 / 副标题、作者、出版社、出版时间、评分、标记日期、标签、短评、豆瓣链接、封面链接。
- **音乐**：状态、豆瓣条目 ID、专辑名、别名、歌手 / 表演者、发行时间、专辑类型、介质、流派、评分、标记日期、标签、短评、豆瓣链接、封面链接。

不同状态没有提供的字段会保持为空。

## 常见问题

### 提示未连接豆瓣

请使用桌面版 Chrome / Edge，确认当前标签页位于任意豆瓣页面（`movie` / `book` / `music` / `www.douban.com`）且已登录账号，然后刷新页面并重新打开扩展。扩展不要求当前页面必须是某个具体的列表页。

如果自动识别失败，手动输入框既可以填写账号 ID，也可以直接粘贴豆瓣个人主页地址；扩展会提取 `/people/` 后面的账号标识。

### “在看”提示页面结构无法识别

如果“在看”列表为空，部分豆瓣页面不会提供可解析的条目结构。新版会将能确认的空列表显示为“0 条”并跳过；如果仍提示结构异常，请先刷新豆瓣页面、完成登录或安全验证，再点击“检查页面兼容性”。

### 豆瓣要求安全验证

请先在豆瓣页面完成人机验证，再降低“请求速度”后继续导出。不要同时开启多个导出任务。

### 导出长时间没有响应

单次页面请求超过 30 秒会自动停止并保留进度。网络恢复后点击“重试并继续”。

### Letterboxd 导入卡顿或条数少于导出数量

Letterboxd 会按文件大小和自身处理能力限制单次导入，条数并不是固定值；标签、短评较长时，同样的条数会生成更大的文件。扩展已经按大小和条数拆分，但第三方导入页面仍可能卡顿。请按文件列表逐个上传，必要时使用豆瓣日期筛选进一步拆分，并在 Letterboxd 确认页检查电视剧、同名影片和未识别条目。

### 苹果手机可以使用吗

不可以。Chrome iOS 和普通手机浏览器不支持本扩展所需的桌面扩展接口，请在电脑上的 Chrome 或 Edge 中使用。

### 中途关闭弹窗会停止吗

不会。任务运行在当前豆瓣页面中；重新打开弹窗可以查看进度。关闭或刷新豆瓣标签页会暂停任务，之后可以继续。

### 文件在哪里

文件由浏览器下载，默认位于系统“下载”目录；实际位置取决于浏览器下载设置。

### 浏览器提示允许多个下载

Letterboxd 导出包含多个目标或拆分文件时，浏览器可能请求允许多个下载；允许后才能保存全部文件。

## 权限说明

- `storage`：临时保存导出进度，以支持暂停和继续。
- `unlimitedStorage`：避免大量记录超过扩展默认本地存储额度。
- `tabs`：识别当前豆瓣标签页并与页面中的导出程序通信。
- `movie.douban.com` / `book.douban.com` / `music.douban.com` / `www.douban.com`：仅在用户主动发起导出或兼容性检查时读取本人豆瓣书影音列表。
- `letterboxd.com`：仅在用户主动点击「一键自动导入 Letterboxd」后，向 Letterboxd 导入页自动填充已整理好的 CSV 文件并展示悬浮进度条，不会代替用户登录或点击最终确认导入按钮。

扩展不读取豆瓣密码，不上传 Cookie，不连接开发者服务器，也不访问 TMDB 等第三方影片服务。详见 [隐私政策](PRIVACY.md) 与 [安全说明](SECURITY.md)。

## 开发与测试

本项目不需要构建步骤。修改源码后，在扩展管理页点击“重新加载”即可。

```powershell
node --check background.js
node --check letterboxd-import.js
node --check letterboxd-list-bridge.js
node --check popup.js
node --check content.js
node --check parser-utils.js
node --test tests/title-parser.test.js tests/export-flow.test.js
```

## 历史版本

如果你习惯早期的单页经典界面（仅电影导出），所有历史版本均永久保留：
- **安装包下载**：前往 [GitHub Releases](https://github.com/niall133/dou_archive/releases) 可直接下载 `v0.12.10`、`v0.11.1`、`v0.11.0`、`v0.8.0` 等历史版本。
- **源码存档**：可在 [`legacy/v0.12`](https://github.com/niall133/dou_archive/tree/legacy/v0.12) 分支查看经典版完整源码。

## 反馈与贡献

- 功能建议或一般问题：[提交 Issue](https://github.com/niall133/dou_archive/issues)
- 隐私或安全问题：请先阅读[安全说明](SECURITY.md)，不要在公开 Issue 中附上 Cookie、真实观影记录或未脱敏截图
- 参与开发：请阅读[贡献指南](CONTRIBUTING.md)，并确保扩展仍保持“本地处理、单一导出用途”的产品边界

## 当前版本

v1.0.0：全新里程碑版本——全面升级为 Swiss Minimal 极简四步对话引导界面（电影感两段式幕间转场）；新增豆瓣**读书**与**音乐**一站式跨子站导出（自动拆分作者/出版社/出版时间、歌手/发行时间/流派等专属字段，按品类独立生成 CSV）；支持按品类×状态自由混选与**逐项独立时间筛选**（确认页点时间胶囊随时微调）；打通 **Letterboxd 全自动填表导入**（完整覆盖看过 `/import/`、想看 `/watchlist/` 与在看 `/list/new/`，含醒目手动保存提醒、一键滑到底部、剧集适配提示与登录引导）；新增独立标签页版《详细使用说明》与全新重绘的纳豆品牌 Logo / 全套高清图标，详见 [CHANGELOG.md](CHANGELOG.md)。

v0.12.10：修复浏览他人主页时的账号误识别、Letterboxd 多标签分隔、重新打开弹窗后续传设置丢失和跨标签页状态误判；加强异常空页、超时、分片下载与缓存清除处理，并增加导出流程回归测试。

v0.12.9：调整初始未连接界面中豆瓣连接区域与使用指南之间的间距，改善模块层次。

v0.12.8：加强登录失效、分页空页、初始化失败、暂停和清除期间的状态处理；支持粘贴豆瓣个人主页地址作为账号 ID；可见文字改为自动换行，并补充键盘焦点反馈。

v0.12.7：将页面兼容性检查结果移动到检查按钮下方，并移除重复的说明文字，避免用户下翻查找结果。

v0.12.6：移除重复的“导出全部观影记录”大卡片，减少弹窗占用空间，让导出范围与设置更直接。

v0.12.5：移除导出范围卡片的文字省略，确保字段提示完整显示。

v0.12.4：将导出范围调整为三列并排的紧凑圆角卡片，保留状态图标与字段提示，减少弹窗纵向占用。

v0.12.3：在扩展内加入折叠式使用指南，整理豆瓣连接、Letterboxd 三种上传入口、页面按钮、分片文件和匹配检查步骤。

v0.12.2：依据 Letterboxd 实际页面按钮名称，改为使用 `SELECT A FILE`、`Import films to watchlist` 和列表页 `Import` 的具体操作指引。

v0.12.1：将 Letterboxd 导入说明改为“文件名、网址、Import 模块”的逐项操作指引，并同步更新弹窗按钮与 README 表格。

v0.12.0：改进空列表与页面结构识别提示，补充桌面端使用引导；Letterboxd 文件按大小和条数保守拆分，并在完成页显示文件明细。

本轮账号识别和标签问题参考了 [@ltspace](https://github.com/ltspace) 提交的 [#3](https://github.com/niall133/dou_archive/pull/3)、[#4](https://github.com/niall133/dou_archive/pull/4) 修复建议，感谢贡献。

## 许可证

见 [LICENSE](LICENSE)。

## 免责声明

本项目是独立开发的非官方工具，与豆瓣、Letterboxd、Google、Microsoft 或 OpenAI 不存在隶属、授权、赞助或背书关系。相关名称、商标和服务归各自权利人所有。

本工具仅用于导出和迁移使用者本人有权访问的观影记录。使用者应自行遵守豆瓣、Letterboxd、浏览器扩展商店及所在地区适用的服务条款和法律法规，并对导出文件的保存、核对和后续使用负责。

网页结构、平台规则和第三方导入行为可能随时变化。尤其是 Letterboxd 依赖片名与年份进行模糊匹配，可能出现同名影片、电视剧或地区译名误匹配。请始终在确认页面核对结果。项目作者及贡献者不对数据遗漏、错误匹配、服务限制或由使用本工具造成的间接损失承担责任。

## 基于 Codex 开发

本项目在设计、编码、代码审查、测试和文档整理过程中使用了 [OpenAI Codex](https://openai.com/codex/) 作为开发辅助工具。所有功能取舍、代码合并、版本发布与项目维护均由项目维护者负责；使用 Codex 不代表 OpenAI 对本项目提供认证、担保或官方支持。
