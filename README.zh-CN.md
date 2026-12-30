# domain2seo

**只需要注册一个域名，就能零服务器成本跑起来的 Agent-Native SEO / GEO 内容工程框架。**

[English](README.md) · [简体中文](README.zh-CN.md)

`domain2seo` 是一套专为 **AI 编程工作流**（Cursor、Antigravity、Claude Code）与 **Google 现代排序机制**（信息增量 Information Gain、Query Fan-Out、Navboost、防内部蚕食）打造的 Astro 静态建站框架。

市面上大多数 AI 建站脚本主打“一天批量生成 500 篇”，极易被 Google Core / Spam Update 清洗；`domain2seo` 反其道而行之——用**单一配置 + 硬门禁脚本 + 本地可视化 Studio + Agent 契约体系**，把“高质量 SEO 实战规范”固化进代码里，且全项目仅依赖 **3 个运行时包**（`astro`、`@astrojs/sitemap`、`sharp`）。

---

## 核心特性

- **一页一意图硬门禁（`npm run audit:content`）**：自动检测同语种重复意图、子串冲突与近义词 Jaccard 相似度，避免站内页面互相抢排名。
- **反 AI 垃圾站结构化模板**：正文强制拆解为 `answer`（结论先行）/ `facts` / `steps`（含每步核验）/ `comparison` / `boundaries`（明确边界）/ `faq`，配合字数下限、防夸大承诺与占位符拦截。
- **单语起步、多语无缝扩展（`npm run i18n:check`）**：支持纯单语零摩擦启动，也可在 `registry.json` 一键开启多语种，自带源码哈希防漂移、跨语内链纠偏与薄语种自动踢出 sitemap。
- **可开关的两跳变现漏斗**：在 `site.config.json` 配置 `funnel.enabled` 与推广码后，门禁自动确保只有 `conversion` 页可出现优惠码与 `rel="sponsored nofollow"` 外链，`reminder`/`hub`/`concept` 页与 `llms.txt` 绝不泄漏。纯内容站一键关闭即可。
- **本地开发专用 Studio + GSC 作战台（`npm run work`）**：提供运营体检、可视化块编辑、内链知识图谱、GSC CSV 拖入分析（自动识别 8–20 名冲首页机会与点击衰减），**仅在 `astro dev` 生效，打包 `dist/` 零残留**。
- **零 API 自动封面与品牌图标**：复用 `sharp` 一键生成 `favicon`/`logo`/`og-default` 与 `1280×720` 文章封面 + 响应式 WebP `srcset`，无需购买生图 API 也能立刻发站。
- **PageSpeed 四项 100 + Cloudflare 免费托管**：纯静态 HTML 输出 + `llms.txt` AI 可读索引 + 完整 JSON-LD（`Article`/`HowTo`/`FAQPage`/`BreadcrumbList`），通过 `wrangler` 免费部署到 Cloudflare Workers Static Assets（最高支持 20,000 文件）。

---

## 线上实战案例（Production Showcase）

本框架核心架构已在实际线上站 **[edge2trade.com](https://edge2trade.com)** 经过完整验证：

- **100% 满额收录**：5 个语种共 `246 / 246` 个 sitemap 页面在 Google Search Console 全部编入索引，完整扛过 2026 年 12 月 Google Core Update 与 Spam Update，**零掉页**。
- **PageSpeed Insights 四项满分**：桌面端与手机端均为 **性能 100 / 无障碍 100 / 最佳做法 100 / SEO 100**。
- **零服务器成本**：静态构建产物直接托管在 Cloudflare Workers Static Assets。

---

## 5 分钟快速上手（买好域名即可开跑）

### 1. 克隆并安装依赖

```bash
git clone https://github.com/cub4libre/domain2seo.git my-seo-site
cd my-seo-site
npm install
```

### 2. 运行交互式初始化向导

```bash
npm run init
```

按提示输入站点名、你的域名、启用语种（单语如 `en` 或 `zh-CN`，多语如 `en,zh-CN`）、是否开启两跳漏斗与优惠码、Cloudflare Worker 名称——自动写入 `site.config.json`、`content/locales/registry.json`、`wrangler.jsonc` 和 `public/robots.txt`。

### 3. 一键生成品牌图标与文章封面

```bash
npm run icons:build
npm run cover:auto
```

### 4. 启动本地工作台，或让 AI Agent 接管写作

```bash
npm run work
```

浏览器自动打开 `http://127.0.0.1:4321/studio/ops/`（仅绑定本地 `127.0.0.1`）：
- **`/studio/ops/`**：全站健康度、漏斗分布、超 90 天复核提醒
- **`/studio/`**：所见即所得块编辑器 + 实时 SEO 预检
- **`/studio/gsc/`**：拖入 Google Search Console 导出的 `Pages.csv` / `Queries.csv` 直接生成作战清单
- **`/studio/graph/`**：全站主题簇与内链图谱

如果使用 **Cursor / Antigravity / Claude Code**，仓库内置了 `AGENTS.md`、`.agents/skills/seo-batch`、`.agents/skills/seo-check` 与 `.agents/rules/impact-analysis-contract.md`，AI 会自动按高标准契约帮你扩文并跑验收。

### 5. 全量门禁验收并免费部署到 Cloudflare

```bash
npm run audit
npx wrangler login        # 首次授权登录 Cloudflare
npm run deploy:cf
```

在 Cloudflare 后台绑定你注册的域名，去 Google Search Console 提交 `https://你的域名/sitemap-index.xml` 即可完成上线闭环。

---

## 核心目录结构

```text
domain2seo/
├── site.config.json               # 单一配置中心（域名/语种/分类/漏斗/工具/GSC词典）
├── AGENTS.md                      # AI Agent 协作铁律
├── .agents/
│   ├── rules/impact-analysis-contract.md
│   └── skills/{seo-batch,seo-check}/
├── content/
│   ├── locales/registry.json      # 多语启停注册表
│   ├── meta/funnel-roles.json     # 两跳漏斗角色清单
│   ├── hubs/ & intents/           # 意图库（防内部蚕食）
│   └── documents/{locale}/        # 结构化 JSON 文章（内置 IndieKit 双语示例）
├── content-framework/             # Schema、模板骨架与校验规则
├── integrations/                  # Astro 集成（sitemap 过滤、WebP srcset、仅 dev 生效 Studio API）
├── scripts/                       # init / audit-content / check-html / i18n-sync / gsc-report / cover-auto
└── src/                           # Astro 布局、组件、页面、示例计算器与本地 Studio 界面
```

---

## 打赏支持

如果这套框架帮你省下几周踩坑时间，或者帮你顺利跑通了自己的独立内容站，欢迎支持作者继续维护：

> **⚠️⚠️⚠️活不起了，求老板打赏：USDT · TRC20 == `TPJSPviHoXFsPfnjzmTbAZxpJNYvkVGksR`⚠️⚠️⚠️**

```text
TPJSPviHoXFsPfnjzmTbAZxpJNYvkVGksR
```

---

## 开源协议

[MIT](LICENSE)
