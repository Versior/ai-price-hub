<div align="center">

<img src="docs/assets/icon.png" width="116" height="116" alt="AI Price Hub Icon" />

# AI Price Hub · AI 卡网聚合搜索

**轻量、极速、自带五重防封 IP 护盾的跨平台 AI 卡网聚合比价客户端**

支持 **macOS（原生 WKWebView，仅 ~768 KB DMG）** 与 **Windows（原生 Edge WebView2，单文件 ~8.5 MB）**

<p>
  <a href="https://github.com/Versior/ai-price-hub/actions/workflows/release.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/Versior/ai-price-hub/release.yml?style=for-the-badge&logo=githubactions&logoColor=white&label=Build" alt="Build Status" />
  </a>
  <a href="https://github.com/Versior/ai-price-hub/releases">
    <img src="https://img.shields.io/badge/macOS-12%2B%20Universal-0f766e?style=for-the-badge&logo=apple&logoColor=white" alt="macOS" />
  </a>
  <a href="https://github.com/Versior/ai-price-hub/releases">
    <img src="https://img.shields.io/badge/Windows-10%2F11%20x64-0284c7?style=for-the-badge&logo=windows&logoColor=white" alt="Windows" />
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-10b981?style=for-the-badge" alt="MIT License" />
  </a>
  <a href="https://axoxe.com/">
    <img src="https://img.shields.io/badge/Homepage-axoxe.com-1e293b?style=for-the-badge&logo=safari&logoColor=white" alt="Homepage" />
  </a>
</p>

[快速下载](#-下载与安装) · [界面预览](#-界面预览) · [核心特性](#-核心特性) · [防封 IP 护盾](#-五重防封-ip-护盾与实价同步) · [架构设计](#-跨平台架构设计) · [本地构建](#-本地开发与构建)

</div>

---

## ✨ 界面预览

采用 **React 19 + Tailwind CSS v4 + shadcn/ui（Radix UI）+ TanStack Virtual + Sonner** 打造，基于系统原生 WebView 离线单文件运行，支持**浅色 / 深色 / 跟随系统**三态外观与 **120Hz 零卡顿虚拟滚动**。

<details open>
<summary><b>☀️ 浅色主题（Light Mode）</b></summary>
<br />
<img src="docs/assets/preview-light.png" alt="AI Price Hub Light Mode" width="100%" />
</details>

<details open>
<summary><b>🌙 深色主题（Dark Mode）</b></summary>
<br />
<img src="docs/assets/preview-dark.png" alt="AI Price Hub Dark Mode" width="100%" />
</details>

---

## 🚀 核心特性

| 模块 | 能力说明 |
| :--- | :--- |
| **6 源并发聚合 + 多渠道黄页** | 同步检索 `ldxp` / `lowb`（11万+库）/ `priceai` / `shuka`（数卡星球）/ `cardnav` / `aiprobe` + `Business` 通道；并内置 **TG / 供货频道目录**（支持 `t.me/s/` 公开预览验真伪）与 **API 中转站 30 天在线率监控**。 |
| **反虚假链接 & 反引流清洗** | 入口自动拦截裸域名首页、非法协议、异常占位价（`≤0` 或 `>50000`）与非在售条目；自动标记并默认过滤「补差价 / 专拍 / 8折优惠码 / 1元测试链接」等虚假低价引流项。 |
| **最新时间优先合并** | 统一将 ISO-8601 UTC 转为本地时间与 Unix 时间戳，按**最新采集时间优先**去重合并，彻底告别「旧缓存僵尸低价覆盖最新实价」；多源报价不一致时自动标出价差区间。 |
| **单条实价同步 + 五重防封护盾** | 列表阶段 0 店铺请求；点某条「核实实价」时按需单条同步原页真实售价、多规格区间、库存与下架状态，受持久化防封护盾严格保护，避免拉黑本机 IP。 |
| **120Hz 虚拟滚动零卡顿** | 引入 `@tanstack/react-virtual` 虚拟列表 + `useDeferredValue` + 纯 GPU `translate3d` 液态玻璃分段控件，800–5,000+ 条商品切换倍率、筛选与滚动全程毫秒级响应。 |
| **收藏追踪 & 历史价格走势** | 一键星标收藏商品并记录基准价，后续检索自动提示**涨价 / 降价幅度**；点击任意商品展开详情抽屉查看本地自动归档的 **SVG 历史价格走势曲线**。 |
| **偏好设置 & 快捷命令面板** | 内置可视化设置（数据源开关、翻页深度、系统/自定义 HTTP 代理、防封配额、列表密度、自定义常用词），按 `⌘K` / `Ctrl+K` 呼出命令面板，支持一键导出 **CSV** 或复制 **Markdown 比价表**。 |

---

## 🛡️ 五重防封 IP 护盾与实价同步

> 许多发卡店铺站部署了严格 WAF，如果后台并发批量扫链接极易触发 `428 / 429 / 520` 导致整个 IP 被封。AI Price Hub 从架构层根治这一风险：

1. **列表零店铺请求**：常规搜索仅访问公开聚合接口，各聚合域名拥有独立串行节流队列（`1.5s–2.0s` 最小间隔，遇 `403/428/429` 自动冷却 10 分钟）。
2. **严禁批量并发核价**：仅提供单条手动「核实实价」入口，全局严格单飞串行（同时最多 1 条在飞）。
3. **单域名滑动窗口硬配额**：同店铺域名相邻核价间隔 **≥ 8 秒**（带随机抖动，设置中安全下限锁定 ≥ 6 秒）、全局 **≥ 3 秒**；默认每 10 分钟最多 **5 次**、每小时最多 **15 次**。
4. **持久化 30 分钟实价缓存**：核验结果写入本地缓存目录，重启应用依然保留并自动叠加回搜索结果，绝不重复消耗配额。
5. **WAF 零容忍自动熔断（60 分钟）**：一旦目标站返回 `403 / 428 / 429 / 503 / 520–525` 或人机验证页特征，立即中止并持久化熔断该域名 60 分钟——绝不重试、绝不绕过验证码。
   - **macOS 端**通过隐藏的原生 Safari `WKWebView` + `WKContentRuleList`（屏蔽图片/媒体/字体，单次仅 2–3 个轻量请求）只读捕获 SPA 商品 JSON 与 DOM 实价，实测精准支持 `wzyp.cn`、`16688.store` 等动态 SPA 店铺。
   - 点击顶栏「**护盾**」按钮可随时查看各域名配额进度条与熔断倒计时。

---

## 🏗️ 跨平台架构设计

双端共享 100% 同一套离线打包的 React 单文件前端，分别使用系统自带原生 WebView，无 Electron 臃肿体积：

```mermaid
flowchart LR
    UI["共享前端 UI<br/>React 19 + shadcn/ui + Tailwind v4<br/>TanStack Virtual + Sonner<br/>(vite-plugin-singlefile 离线单文件)"]

    Bridge["统一桥接层<br/>ui/src/lib/bridge.ts"]

    MAC["macOS 原生壳<br/>Objective-C + AppKit + WKWebView<br/>~768 KB DMG · 含隐藏 WKWebView 实核"]
    WIN["Windows 原生壳<br/>Go (CGO_ENABLED=0) + Edge WebView2<br/>~8.5 MB 单文件 EXE · 内嵌图标与 UI"]

    Core["核心能力（双端对齐）<br/>• Per-Host 串行限流采集<br/>• 最新时间戳优先去重合并<br/>• 五重防封 IP 护盾与持久化缓存<br/>• 热生效设置与自定义代理"]

    AGG[("6 大公开聚合源 + TG/中转目录<br/>ldxp · lowb · priceai · shuka<br/>cardnav · aiprobe · t.me/s 预览")]

    UI --> Bridge
    Bridge --> MAC
    Bridge --> WIN
    MAC --> Core
    WIN --> Core
    Core -->|仅读公开接口 / 串行节流| AGG
```

> **关于 Rust (Tauri v2) 架构考量**：
> 当前版本采用「共享 React 单文件前端 + macOS 原生 Objective-C (`768 KB DMG`) + Windows 原生 Go WebView2 (`8.5 MB EXE`)」，零重量级运行时依赖、秒级编译、CI 双端自动构建。由于前端与原生层已通过 `ui/src/lib/bridge.ts` 完全解耦，后续版本（Roadmap v4）亦支持平滑迁移至 **Rust + Tauri v2** 统一后端，让 Windows 端同样获得原生隐藏 WebView2 SPA 实价核验能力。

---

## 📦 下载与安装

前往 [**Releases 页面**](https://github.com/Versior/ai-price-hub/releases) 下载对应平台的最新安装包：

- **macOS（Apple Silicon & Intel Universal）**：
  - 下载 `AI-Price-Hub-macOS-universal.dmg`（或 `.zip`），拖入 `Applications` 文件夹即可使用。
  - 首次打开若系统提示未公证的本地签名应用，右键点击应用选择 **「打开」** 一次即可，或执行：
    ```bash
    xattr -dr com.apple.quarantine "/Applications/AI 卡网聚合搜索.app"
    ```
- **Windows（Windows 10 / 11 x64）**：
  - 下载 `AI-Price-Hub-Windows-x64.exe`（绿色单文件，内置多分辨率图标与离线前端，系统预装 Edge WebView2 即可双击运行）。

---

## ⌨️ 快捷键一览

| 功能 | macOS | Windows |
| :--- | :---: | :---: |
| 打开快捷命令面板 | `⌘ K` | `Ctrl + K` |
| 聚焦主搜索框 | `⌘ L` | `Ctrl + L` |
| 跳过缓存强制刷新 | `⌘ R` | `Ctrl + R` |
| 打开偏好设置 | `⌘ ,` | `Ctrl + ,` |
| 聚焦结果内本地过滤（0 请求） | `/` | `/` |

---

## 🛠️ 本地开发与构建

### 环境要求
- **前端构建**：Node.js 20+
- **macOS 端编译**：Xcode Command Line Tools（`clang`）
- **Windows 端编译**：Go 1.24+（支持在 macOS / Linux / Windows 任意平台零 CGO 交叉编译）

### 一键构建命令

```bash
# 1. 安装前端依赖
cd ui && npm install && cd ..

# 2. 构建 macOS .app 并安装到 ~/Applications
./build.sh --install

# 3. 一键构建双端安装包（dist/AI-Price-Hub-macOS.dmg + dist/AI-Price-Hub-Windows-x64.exe）
./build.sh --all

# 4. 仅运行 Windows Go 核心引擎单元测试
cd desktop/windows && go test -v ./...
```

### 调试与自检（macOS）

```bash
# 仅跑聚合数据管线，输出 JSON 诊断信息
"./AI 卡网聚合搜索.app/Contents/MacOS/Hub" --selftest "team 5x"

# 单条实价核验自检（受防封护盾保护）
"./AI 卡网聚合搜索.app/Contents/MacOS/Hub" --verify "https://wzyp.cn/item/bleeb2"

# 渲染真实 WKWebView 浅色/深色快照
"./AI 卡网聚合搜索.app/Contents/MacOS/Hub" --snapshot "team" docs/assets/preview-light.png light
"./AI 卡网聚合搜索.app/Contents/MacOS/Hub" --snapshot "team" docs/assets/preview-dark.png dark
```

---

## 🗺️ Roadmap

- [x] macOS + Windows 双端原生客户端与 GitHub Actions 自动打包发布
- [x] 虚拟滚动 120Hz 零卡顿表格 & 液态玻璃 GPU 分段控件
- [x] 最新时间戳优先合并 & 五重防封 IP 护盾单条实价同步
- [x] 收藏夹降价追踪、本地历史价格曲线、设置面板与 `⌘K` 命令面板
- [ ] Rust + Tauri v2 统一后端演进（为 Windows 端补齐原生隐藏 WebView2 SPA 实价提取）
- [ ] 桌面系统托盘常驻与收藏商品定时低频降价提醒

---

## 👤 作者与许可

<div align="center">

Made with ❤️ by [**Versior**](https://github.com/Versior) · 个人主页：[**https://axoxe.com/**](https://axoxe.com/)

本项目仅做公开聚合信息只读检索，不提供下单、登录或绕过风控能力。价格与库存请以下单前店铺原页为准。

基于 [**MIT License**](LICENSE) 开源发布。

</div>
