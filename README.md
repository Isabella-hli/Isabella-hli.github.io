# 黄丽 · 个人档案

一个「深色桌面 + 档案纸 + 分类页签」的个人主页，不是求职专用页。左侧是一张档案纸，右侧 01–04 是分类页签：经历 / 在做 / 联系 / 待续。点页签换一页，地址栏会记住当前页，浏览器前进后退也能用。

纸面有极细的颗粒，左侧两个装订孔让这张纸像活页；换页时新内容按页码方向从右或从左进入，运行页头的页码会跳一下。

纯静态站点，无框架、无构建步骤，可直接部署到 GitHub Pages。线上地址：https://isabella-hli.github.io/

## 目录

```
index.html      页面内容（封面 + 四个分类页，文案都在这里）
styles.css      样式（纸、桌、页签、排版、响应式）
script.js       页面切换、课笺流程步骤、键盘与历史记录
demo-bar.css    两个离线演示页顶部共用的说明条样式
demo/kejian/    课笺离线演示（真实前端 + 应用自带的离线演示模式，含 KaTeX）
demo/pindian/   评点离线演示（真实前端 + 回放 2026-12-23 真实运行结果，不调用模型）
assets/         课笺真实界面截图（shot-*.png）
downloads/      学生版/教师版讲义、题目来源对应表、产品需求文档
serve.mjs       本地预览用的小服务器（不参与部署也可以）
start.cmd       双击启动本地预览
```

## 本地预览

任选一种：

- **双击 `start.cmd`**：弹出可见窗口启动服务器，并自动打开浏览器（关闭窗口即停止服务）；
- 直接双击 `index.html` 打开（页面切换和 PDF 下载都可用）；
- 用自带服务器：`node serve.mjs`，然后打开 http://127.0.0.1:8080

改完文件刷新页面即可，服务器已禁用缓存。

## 页面结构

- **00 封面**：名字、在读印章、一句现在的状态；桌面端右侧带目录，平板和手机上用顶部页签切换。
- **01 经历**：一条完整的来路——读书（哈工大深圳的环境工程＋经济学双学位、计算机第二学位）、教书（初高中理科兼职、化学教学实习、社区支教）、比赛与技能，最后落到「教书怎么引出了课笺」。
- **02 在做**：当前状态、课笺和评点两个项目的故事（为什么做 / 怎么做 / 取舍或评测 / 还没做好的地方 / 可以打开看的文件），每个项目都有离线演示、GitHub 仓库和作品集 PDF 入口；顶部项目索引可随时跳到课笺或评点，并会随滚动高亮当前项目；在学的方向与实习意向。叙事口吻，不是产品汇报格式。
- **03 联系**：邮箱 `Isabella_Hli@outlook.com`，以及「学习交流」「实习」「打个招呼」三封预填主题的邮件。
- **04 待续**：以后要放的内容清单。

网址带 hash 可直接分享某一页，例如 `.../#now`；也可以直接分享某个项目，例如 `.../#now/project-kejian` 或 `.../#now/project-pindian`。页面只展示邮箱，不展示手机号。

## 两个离线演示

- **`demo/kejian/`**：课笺（`kejian-teacher-agent`）的真实前端文件。没有服务时应用自己进入「离线演示」模式：载入示例要求、编辑并确认大纲、再用本地模板整理课后反馈；AI 大纲、讲义生成和 PDF 编译要在本机启动完整版。
- **`demo/pindian/`**：评点（`pindian`）的真实前端文件 + `demo-adapter.js`。打开后自动回放 2026-12-23 用 deepseek-chat 跑示例 20 条评论的真实运行结果（报告和 CSV / Markdown 导出都是原件），本页不调用任何模型，也不能贴入自己的数据。
- 两页顶部共用 `demo-bar.css` 的说明条，可互相跳转、也可回到主页 `#now`；链接全部用绝对地址 `https://isabella-hli.github.io/...`，本地预览同样指向线上。
- 从项目仓库更新前端文件时整份覆盖同名文件即可；`demo/pindian/demo-adapter.js` 是本站独有的，不要被覆盖。

## 日常修改

- **改文案**：编辑 `index.html`，按 `<!-- ================= 01 PATH ================= -->` 这类注释定位。
- **换截图**：替换 `assets/shot-*.png`，保持同名即可；截图对应的说明在 02 页的 `.walker` 里。
- **加一个新分类页**：
  1. 在 `<nav class="tabs">` 里加一个 `<a class="tab" href="#xxx" data-view="xxx">…</a>`；
  2. 在 `<main class="sheet">` 里加一个 `<section class="view" id="view-xxx" hidden>`，写内容和 `view-head`；
  3. 在 `script.js` 顶部的 `meta` 里加一行 `xxx: { num: "05", title: "…" }`；
  4. 如果希望封面目录里也有入口，在 `.cover-index` 里加一行 `.idx-row`；首页计数 `00 / 04`、页签编号和封面那句「四页」需要一起改。
- **换邮箱**：搜索 `Isabella_Hli@outlook.com`，全站同步替换。
- **加下载文件**：放进 `downloads/`，用 `<a class="deliverable">` 链接；旧版简历 PDF 含手机号和旧邮箱，所以没有放到页面上，要放的话先用现在的邮箱重做一版。

## 部署到 GitHub Pages

当前已部署在 **https://isabella-hli.github.io/**（仓库 `Isabella-hli/Isabella-hli.github.io`，`main` 分支根目录）。之后改完文件，提交并推送到 `main`，Pages 会自动重新发布：

```bash
cd D:/work/portfolio-site
git add .
git commit -m "update"
git push
```

下面是第一次部署时的完整步骤，留作参考。

### 方式一：个人主页仓库（链接最短，推荐）

1. 在 GitHub 新建仓库，仓库名必须是 `<你的用户名>.github.io`；
2. 把本目录下的所有文件上传到仓库根目录（`serve.mjs`、`start.cmd` 可传可删，不影响网站）；
3. 打开仓库 Settings → Pages，Source 选 “Deploy from a branch”，分支选 `main`，目录选 `/ (root)`，保存；
4. 等 1–2 分钟，访问 `https://<你的用户名>.github.io`。

### 方式二：普通仓库

1. 新建仓库（如 `homepage`），上传同样文件；
2. Settings → Pages 同上；
3. 访问 `https://<你的用户名>.github.io/homepage/`。

### 用命令行上传

```bash
cd D:/work/portfolio-site
git init
git add .
git commit -m "personal archive homepage"
git branch -M main
git remote add origin https://github.com/<用户名>/<仓库名>.git
git push -u origin main
```

## 说明

- 课笺项目的数字来自项目交接文档（210 项回归、双版本编译），截图来自本机工作台真实运行界面，内容为教学示例；课后反馈模块当前为模板整理，页面中已如实标注。
- 评点项目的数字来自 `D:\work\pindian` 的评测记录（自建 200 条评测集上迭代调优，主类别 0.94、噪声 F1 0.94），演示页回放的是 2026-12-23 真实运行报告（示例 20 条），不是新跑的结果。
- 已在 320 / 390 / 768 / 1024 / 1440 / 1920 宽度检查过排版，无横向溢出；页签、课笺步骤都支持键盘操作，并尊重系统的「减少动态效果」设置。
