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
<summary><b>☀️ 浅色主题（Light Mode · 首页实盘行情脉冲 + 分渠道筛选）</b></summary>
<br />
<img src="docs/assets/preview-light-v4.png" alt="AI Price Hub Light Mode" width="100%" />
</details>

<details open>
<summary><b>🌙 深色主题（Dark Mode）</b></summary>
<br />
<img src="docs/assets/preview-dark-v4.png" alt="AI Price Hub Dark Mode" width="100%" />
</details>

<details>
<summary><b>📈 30 天大盘行情趋势 & 实时降价异动流</b></summary>
<br />
<img src="docs/assets/preview-trends-v4.png" alt="AI Price Hub Market Trends" width="100%" />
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
| **首页行情脉冲 & 独立分渠道筛选** | 首屏直接展示当前搜索商品的**实时最低/P25/中位价、价格分布直方图与 30 天走势**以及**相关降价/低价现货 Top 3**；筛选栏将 **链动 / TG 渠道 / LowB / 数卡 / PriceAI / CardNav / AIProbe** 分开独立筛选并实时显示各渠道件数，点击商品标题直达原页。 |
| **30天大盘走势 & 实时降价异动** | 「**行情趋势**」频道开箱即看 76 个品类的 **30 天最低价 / P25 / 中位价三线走势图**与**全网实时降价 / 补货 / 涨价异动流**。 |
| **收藏追踪 & 本地快照** | 一键星标收藏商品并记录基准价，后续检索自动提示**涨价 / 降价幅度**，并与云端历史走势融合展示。 |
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

- [x] **v4.0 全栈迁移 Rust + Tauri v2**（macOS / Windows 统一 Rust 后端 + 双端隐藏 WebView 实价提取）
- [x] **30 天大盘价格趋势图 + 90 天单品历史调价曲线 + 全网实时降价/补货异动流**
- [x] 虚拟滚动 120Hz 零卡顿表格 & 液态玻璃 GPU 分段控件
- [x] 6 源聚合 + TG 频道验真伪 + 在线中转站监控 + 五重防封 IP 护盾
- [ ] 桌面系统托盘常驻与收藏商品定时低频降价系统通知

---

## 👤 作者与许可

<div align="center">

Made with ❤️ by [**Versior**](https://github.com/Versior)

本项目仅做公开聚合信息只读检索，不提供下单、登录或绕过风控能力。价格与库存请以下单前店铺原页为准。

基于 [**MIT + No Capture License (MITNC-1.1)**](LICENSE)（[the-shop/mitnc](https://github.com/the-shop/mitnc)）发布。

</div>
