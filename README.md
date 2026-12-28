# Game Time

Allen 和 Ethan 的家庭游戏时间记录。两人独立计时，所有日期、星期、时段和结算均使用纽约时间，自动处理美国东部夏令时。网页记录实际使用时间，设备限制由 Apple Screen Time 管理。

## 快速使用

1. 打开网站，点右上角齿轮，在 **Settings → Parent PIN** 点 **Set PIN**，自行设置六位家长 PIN。
2. 允许游戏时，孩子在自己的卡片上点 **START**，玩完点 **END**。两人可以同时游戏。关页或锁屏后，再打开会恢复计时或按原截止时间补结算。
3. 点日历中的日期，输入 PIN 后选择 **Holiday**、**No Game Day**、**Custom Allowance** 或恢复常规安排。自定义分钟数适用于两人，沿用该星期的常规开放与截止时间。点 **History** 查看每日记录和周汇总。
4. 点 **Reports** 选周。**Export PDF** 直接下载单页 A4 文件，**Print** 打开浏览器打印对话框。每周一首页提供 **Last Week’s Report**。

## 默认规则

| 日期 | 基础额度 | 最早开始（东部） | 截止（东部） |
| --- | ---: | --- | --- |
| 周一到周三 | 每天 90 分钟 | 4:00 PM | 7:00 PM |
| 周四 | 0 分钟 | Movie Night | 禁止游戏 |
| 周五 | 120 分钟 | 4:00 PM | 7:00 PM |
| 周六 | 150 分钟 | 全天开放 | 8:00 PM |
| 周日 | 150 分钟 | 全天开放 | 7:00 PM |
| Holiday | 150 分钟 | 全天开放 | 8:00 PM |

普通周每人 690 分钟。余额和欠额在同一周内滚动，跳过停玩日。周一午夜以东部时间独立重置。超过当日额度后，计时可继续至截止时刻；重新开始时会检查当日和当周额度。

## iPhone 主屏幕

1. 在 **Safari** 联网打开 GitHub Pages 地址。
2. 点**分享 → 添加到主屏幕**。如有「作为网页 App 打开」，保持开启。
3. 从新图标联网打开一次。看到页脚 **Ready offline** 后，可用飞行模式试开一次。建议此后固定从这个图标使用。

[Apple 添加主屏幕说明](https://support.apple.com/guide/iphone/bookmark-a-website-iph42ab2f3a7/ios)

## 备份与恢复

- **Settings → Export Backup** 保存带日期的 JSON 文件。文件包含记录、运行中的计时、单日安排、规则和 PIN 验证信息，应自行保管。
- **Settings → Import Backup** 选择 JSON 文件并查看备份日期和记录数。可先导出现有数据，然后输入当前 PIN 并确认覆盖。若备份含有 PIN 验证信息，恢复后使用备份原来的 PIN。v1.0 的记录和 JSON 备份会自动转换，原 Holiday 设置继续生效。
- 更换设备、浏览器、网站域名或清理浏览器数据前先导出。各环境的数据独立，浏览器或系统清理站点数据后需要从备份恢复。

## 本地运行

在项目目录运行以下命令。

```sh
python3 -m http.server 8767 --bind 127.0.0.1
```

浏览器打开 [本地 Game Time](http://127.0.0.1:8767/)。正式环境使用 HTTPS，PWA 和 PIN 使用浏览器的安全上下文。本项目没有后端、账号或运行时网络依赖。

## GitHub Pages 部署与更新

1. 建立独立的 `game-time` 仓库，将此目录的文件放在仓库根目录，保留 `.github/workflows/pages.yml`。
2. 在 **Settings → Pages → Build and deployment** 将 **Source** 设为 **GitHub Actions**。
3. 推送到 `main`，或在 **Actions → Test and deploy Game Time → Run workflow** 运行一次。工作流先运行测试，再发布应用文件。打开 Pages 设置中实际显示的网址。
4. 更新应用时保持原网址和数据键 `game-time.household`，并同步更新 `src/model.js` 中的版本和 `sw.js` 的缓存版本。修改数据结构时先为旧版本编写迁移，再提高数据结构版本。已打开的标签页关闭后新版缓存可以接管；本地历史数据独立于页面缓存。

[GitHub Pages 工作流文档](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)

## 测试

```sh
node --test tests/*.test.mjs
```

自动化测试覆盖额度滚动、Movie Night、Holiday、周重置、东部时区、夏令时、时间精度、计时恢复、去重、备份验证、PIN 和离线缓存。40 项自动化测试通过。另在桌面 Chromium 和 390 像素宽度下完成浏览器验收，覆盖双人计时、离线重开、历史编辑、备份恢复和 PDF。导出的 PDF 与浏览器打印均实测为单页 A4，中英文正常显示。macOS Safari 另行验证了离线打开、报告预览和单页 A4 打印预览。

可选的浏览器回归测试使用隔离浏览器环境。启动上文的本地服务器后，可运行以下命令。

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
node tests/browser.cjs
```

测试截图、PDF 和备份写入系统临时目录。新打开的正式站点从空记录开始。

## 边界处理

- 修改单日安排或默认规则会重新计算历史额度。已保存记录保持实际时间，运行中的计时沿用 START 时保存的预计结束和截止时间。日期已有记录或计时时，保存单日安排前会提示确认。
- 在 History 补录、修改或删除记录时，相关玩家的进行中计时会根据更正后的额度更新预计结束时间，并沿用原截止时间。
- 补录允许纠正时段以外的真实游戏。开始和结束须在同一个东部日期，同一孩子的记录不能重叠。遇到夏令时缺失的时间会提示更正，重复时刻默认采用第一次，必要时用第二次结束以确保先开始后结束。
- 当天停止游戏只影响计时资格，仍显示可结转的额度。浏览其他周时保留当前计时卡，允许结束已开始的游戏。
- 系统时间错误会影响计时。运行中的到期结算在页面可以执行时完成，历史记录按原截止时间保存。
- PIN 是本地家长操作保护。浏览器配置或站点数据被清除时，需要备份才能恢复。导出的 PDF 为固定 A4 图像版，网页预览和浏览器打印保留文本。
- iPhone 实机仍需确认主屏幕安装、锁屏恢复、飞行模式与保存到「文件」。

报告固定中文字形使用 Noto Sans SC 子集，许可证见 [SIL Open Font License](fonts/OFL.txt)。
