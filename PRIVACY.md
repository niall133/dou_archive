# 纳豆（dou_archive）隐私政策

生效日期：2026 年 7 月 4 日

纳豆是一款用于导出用户本人豆瓣书影音记录（电影、读书、音乐）的 Chrome / Edge 扩展。扩展没有开发者服务器，数据处理在用户浏览器本机完成。

## 1. 处理的数据

在用户主动开始导出时，扩展会处理：

- 当前豆瓣账号的数字用户标识或个人主页标识；
- 用户勾选导出的电影、读书、音乐列表中对应的名称、状态、评分、标记日期、标签、短评、豆瓣链接、封面链接及页面展示的条目信息；
- 导出内容、范围、文件格式、请求速度和任务进度。

扩展不读取豆瓣密码，不收集付款、健康、位置、通讯或与导出功能无关的浏览活动。

## 2. 数据用途与保存

上述数据仅用于生成用户主动要求的 CSV、JSON 或 Letterboxd 兼容 CSV 文件。任务进行期间，部分记录与进度会暂存在 Chrome 扩展本地存储中，以支持暂停和继续；`unlimitedStorage` 权限仅用于避免大量记录超过扩展默认本地存储额度。任务完成后临时记录会被清除。导出文件由浏览器保存到用户本机。

开发者无法访问用户浏览器中的数据，不运营接收或保存观影记录的服务器，也不使用数据进行广告、画像、营销或信用评估。

## 3. 网络访问

扩展仅通过 HTTPS 读取 `movie.douban.com`、`book.douban.com`、`music.douban.com` 与 `www.douban.com` 中用户本人能够看到且主动要求导出的记录。当用户主动点击「一键自动导入 Letterboxd」时，扩展会打开 `letterboxd.com` 对应导入页面并将本机整理好的 CSV 填充到页面上传控件中，最终匹配核对与确认提交仍由用户本人完成；扩展不会读取 Letterboxd 密码、不会自动登录，也不会把个人记录、账号标识或 Cookie 发送给开发者或其他第三方服务。

## 4. Cookie

扩展可能从豆瓣页面提供的登录状态中识别数字账号标识，以定位当前用户自己的列表。扩展不会保存、导出或上传完整 Cookie。

## 5. Chrome Web Store Limited Use

纳豆对从 Chrome API 获得的信息的使用符合 Chrome Web Store User Data Policy，包括 Limited Use 要求。数据仅用于扩展清楚呈现的单一导出用途，不出售给第三方，也不用于个性化广告。

The use of information received from Google APIs will adhere to the Chrome Web Store User Data Policy, including the Limited Use requirements.

## 6. 用户控制

用户可以在任何时候暂停任务、删除导出文件，或点击弹窗底部的「重置」清除本地缓存、进度与导入队列；卸载扩展也会移除其本地数据。清除扩展数据不会删除已经下载的文件，也不会修改豆瓣或 Letterboxd 账户。

## 7. 联系方式

项目主页：<https://github.com/niall133/dou_archive>

报告问题时，请勿在公开 Issue 中附上真实个人记录、Cookie 或未脱敏截图。
