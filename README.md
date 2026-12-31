<div align="center">

<img src="docs/assets/icon-v4.png" width="116" height="116" alt="AI Price Hub Icon" />

# AI Price Hub · AI 卡网聚合搜索

**基于 Rust + Tauri v2 的轻量、极速、自带五重防封 IP 护盾的跨平台 AI 卡网聚合比价客户端**

支持 **macOS（Apple Silicon & Intel）**、**Windows x64（`.msi` / `.exe`）** 与 **Linux x64（`.deb` / `.AppImage`）**

<p>
  <a href="https://github.com/Versior/ai-price-hub/actions/workflows/release.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/Versior/ai-price-hub/release.yml?style=for-the-badge&logo=githubactions&logoColor=white&label=Build" alt="Build Status" />
  </a>
  <img src="https://img.shields.io/badge/Rust-Tauri%20v2-ea580c?style=for-the-badge&logo=rust&logoColor=white" alt="Rust + Tauri v2" />
  <a href="https://github.com/Versior/ai-price-hub/releases">
    <img src="https://img.shields.io/badge/macOS-arm64%20%7C%20x64-0284c7?style=for-the-badge&logo=apple&logoColor=white" alt="macOS" />
  </a>
  <a href="https://github.com/Versior/ai-price-hub/releases">
    <img src="https://img.shields.io/badge/Windows-x64%20msi%2Fexe-0284c7?style=for-the-badge&logo=windows&logoColor=white" alt="Windows" />
  </a>
  <a href="https://github.com/Versior/ai-price-hub/releases">
    <img src="https://img.shields.io/badge/Linux-deb%20%7C%20AppImage-0f766e?style=for-the-badge&logo=linux&logoColor=white" alt="Linux" />
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-MITNC--1.1-10b981?style=for-the-badge" alt="MITNC-1.1 License" />
  </a>
</p>

[快速下载](#-下载与安装) · [界面预览](#-界面预览) · [核心特性](#-核心特性) · [防封 IP 护盾](#-五重防封-ip-护盾与实价同步) · [架构设计](#-跨平台架构设计) · [本地构建](#-本地开发与构建)

</div>

---

## ✨ 界面预览

采用 **React 19 + Tailwind CSS v4 + shadcn/ui（Radix UI）+ TanStack Virtual + Sonner** 打造，基于系统原生 WebView 离线单文件运行，支持**浅色 / 深色 / 跟随系统**三态外观与 **120Hz 零卡顿虚拟滚动**。

<details open>
<summary><b>☀️ 浅色主题（Light Mode · 首页实盘行情脉冲 + 结构化规格/质保/单倍性价比 + 预设）</b></summary>
<br />
<img src="docs/assets/preview-light-v5.png" alt="AI Price Hub v5.0 Light Mode" width="100%" />
</details>

<details open>
<summary><b>🌙 深色主题（Dark Mode）</b></summary>
<br />
<img src="docs/assets/preview-dark-v5.png" alt="AI Price Hub v5.0 Dark Mode" width="100%" />
</details>

<details>
<summary><b>📈 30 天大盘行情趋势 & 实时降价异动流</b></summary>
<br />
<img src="docs/assets/preview-trends-v5.png" alt="AI Price Hub v5.0 Market Trends" width="100%" />
</details>

---

## 🚀 核心特性

| 模块 | 能力说明 |
| :--- | :--- |
| **流式渐进聚合 + 0ms SWR 磁盘秒开** | Rust 后端采用 `tokio::JoinSet` 流式推送每个完成的聚合源（先到先渲染，无需死等慢源），配合持久化磁盘快照实现二次打开 **0ms 首屏秒开**；对 `401` 失效源自动冷却 60 分钟，非 OpenAI/Team 查询自动跳过无关 Business 接口。 |
| **结构化履约 / 质保 / 单倍性价比** | Rust 引擎自动从混乱标题中解析 **履约形态**（`仅反代` / `独享账密` / `邀请进组` / `独立席位`）、**质保天数**（`无质保` / `保首登` / `保24h` / `保N天`）与 **折合单倍价（`¥/x`）**；支持一键「排仅反代」「仅账密」「仅质保」与「单倍性价比优先」排序。 |
| **个人店铺黑白名单 & 备注** | 鼠标移至「店铺」列一键标为 **信任置顶**（全站高亮、支持「信任店铺优先」排序与回购备注）或 **永久拉黑屏蔽**（跨所有聚合渠道自动隐藏）；点击发卡平台域名（如 `wzyp.cn`、`www.16688.com.cn`）或店铺名一键反筛同站商品。 |
| **2–4 件横向对比抽屉 & 单品 90 天曲线** | 行内点击天平图标加入底部悬浮对比条，支持 2–4 件候选商品并排对照实价、单倍性价比、履约、质保、库存与店铺备注（自动绿色高亮同组最优）；点击走势图标随时弹出该商品近 90 天历史调价曲线，同时保持**点击标题直达原页**。 |
| **一键筛选预设 & 低频盯盘 + 系统托盘** | 支持将常用查询 + 筛选组合保存为顶部一键胶囊预设；内置 **20 分钟低频价格盯盘雷达**（仅查公开聚合 API，0 店铺请求、0 封 IP 风险），命中心理价自动弹出跨平台系统原生通知；支持**原生系统托盘常驻**快速呼出。 |
| **单条实价同步 + MutationObserver 加速** | 列表阶段 0 店铺请求；点某条「核实实价」时通过隐藏原生 WebView + `MutationObserver` 毫秒级捕获 SPA 实价与库存，受五重持久化防封 IP 护盾严格保护。 |
| **120Hz 虚拟滚动 & 键盘高速导航** | 引入 `@tanstack/react-virtual`（稳定 URL key）+ `useDeferredValue` + 零 `framer-motion` 轻量动画（主包瘦身 ~20%）；支持 `↑↓/jk` 选行、`Enter` 直达、`V` 核实、`Space` 对比、`S` 收藏、`C` 复制全程免鼠标。 |
| **首页行情脉冲 & 30 天大盘趋势** | 首屏直接展示当前搜索商品的**实时最低/P25/中位价、价格分布直方图与 30 天走势**；「**行情趋势**」频道开箱即看 76 个品类的 30 天三线走势与全网实时降价/补货异动流；内置 **TG 货源验真伪** 与 **API 中转监控**。 |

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

## 🏗️ Rust + Tauri v2 统一跨平台架构

v4.0 全面迁移至 **Rust + Tauri v2**，macOS 与 Windows 100% 共享同一套内存安全的异步 Rust 后端与 React 19 前端，双端均可原生拉起隐藏系统 WebView 完成动态 SPA 实价同步：

```mermaid
flowchart LR
    UI["共享前端 UI<br/>React 19 + shadcn/ui + Tailwind v4<br/>TanStack Virtual + Sonner<br/>(卡网比价 · 行情趋势 · TG 货源 · API 中转)"]

    IPC["Tauri v2 Typed IPC<br/>ui/src/lib/bridge.ts"]

    RUST["统一 Rust 后端核心 (src-tauri/)<br/>Tokio Async + Reqwest (rustls)<br/>• 6 源 Per-Host 串行限流采集<br/>• 最新时间戳优先去重 & 反虚假链接清洗<br/>• 30天大盘走势 / 90天单品历史 / 降价异动<br/>• 五重防封 IP 护盾持久化"]

    VER["双端隐藏原生 WebView 实核器<br/>macOS WKWebView / Windows WebView2<br/>只读观测 SPA JSON + DOM · 零远程 IPC 暴露"]

    AGG[("6 大公开聚合源 + 行情/TG/中转目录<br/>ldxp · lowb · priceai · shuka<br/>cardnav · aiprobe · t.me/s 预览")]

    UI <--> IPC
    IPC <--> RUST
    RUST --> VER
    RUST -->|公开只读接口 / 串行节流| AGG
```

---

## 📦 下载与安装

前往 [**Releases 页面**](https://github.com/Versior/ai-price-hub/releases) 下载对应平台的最新安装包：

- **macOS（Apple Silicon & Intel）**：
  - M 系列芯片下载 `AI-Price-Hub-*-macos-arm64.dmg`，Intel 芯片下载 `AI-Price-Hub-*-macos-x64.dmg`，拖入 `Applications` 即可使用。
  - 首次打开若系统提示未公证的本地签名应用，右键点击应用选择 **「打开」** 一次即可，或执行：
    ```bash
    xattr -dr com.apple.quarantine "/Applications/AI 卡网聚合搜索.app"
    ```
- **Windows（Windows 10 / 11 x64）**：
  - 下载 `AI-Price-Hub-*-Windows-x64-setup.exe` 或 `AI-Price-Hub-*-Windows-x64.msi`（内置简体中文安装向导，基于系统自带 Edge WebView2 极速运行）。
- **Linux（Ubuntu / Debian / 通用 x64）**：
  - 下载 `AI-Price-Hub-*-Linux-x64.deb`（`sudo apt install ./AI-Price-Hub-*.deb`）或免安装 `AI-Price-Hub-*-Linux-x64.AppImage`。

---

## ⌨️ 快捷键一览

| 功能 | macOS | Windows |
| :--- | :---: | :---: |
| 打开快捷命令面板 | `⌘ K` | `Ctrl + K` |
| 聚焦主搜索框 | `⌘ L` | `Ctrl + L` |
| 跳过缓存强制刷新 | `⌘ R` | `Ctrl + R` |
| 打开偏好设置 | `⌘ ,` | `Ctrl + ,` |
| 聚焦结果内本地过滤（0 请求） | `/` | `/` |
| 表格行上下移动选择 | `↑` / `↓` 或 `j` / `k` | `↑` / `↓` 或 `j` / `k` |
| 打开选中商品原页 | `Enter` | `Enter` |
| 单条核实选中商品实价 | `V` | `V` |
| 加入 / 移出横向对比（最多 4 件） | `Space` | `Space` |
| 收藏选中商品 / 复制商品链接 | `S` / `C` | `S` / `C` |

---

## 🛠️ 本地开发与构建

### 环境要求
- **前端构建**：Node.js 20+
- **Rust 后端**：Rust 1.80+（`rustup`）+ Tauri v2 CLI（已内置于 `ui/package.json`）

### 一键构建命令

```bash
# 1. 安装前端与 Tauri CLI 依赖
cd ui && npm install && cd ..

# 2. 运行 Rust 单元测试与 TypeScript 检查
./build.sh --test

# 3. 编译并打包当前平台安装包（macOS 生成 .app/.dmg；Windows 生成 .msi/.exe）
./build.sh

# 4. macOS 编译并同步安装到 ~/Applications
./build.sh --install
```

---

## 🗺️ Roadmap

- [x] **v5.0 深度体验重构**（流式渐进聚合 + SWR 磁盘秒开、履约/质保/单倍性价比结构化解析、店铺黑白名单与备注、2–4 件横向对比抽屉、一键筛选预设、20 分钟低频盯盘 + 跨平台系统原生通知、原生系统托盘常驻、全键盘导航与 `MutationObserver` 加速核价）
- [x] **v4.0 全栈迁移 Rust + Tauri v2**（macOS / Windows / Linux 四端矩阵自动构建 + 双端隐藏 WebView 实价提取）
- [x] **30 天大盘价格趋势图 + 90 天单品历史调价曲线 + 全网实时降价/补货异动流**
- [x] 虚拟滚动 120Hz 零卡顿表格 & 液态玻璃 GPU 分段控件
- [x] 6 源聚合 + TG 频道验真伪 + 在线中转站监控 + 五重防封 IP 护盾

---

## 👤 作者与许可

<div align="center">

Made with ❤️ by [**Versior**](https://github.com/Versior)

本项目仅做公开聚合信息只读检索，不提供下单、登录或绕过风控能力。价格与库存请以下单前店铺原页为准。

基于 [**MIT + No Capture License (MITNC-1.1)**](LICENSE)（[the-shop/mitnc](https://github.com/the-shop/mitnc)）发布。

</div>
