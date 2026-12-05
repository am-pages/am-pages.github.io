# 三个项目的职责、代码入口与迁移方案

## 项目职责

| 项目 | 职责 | 迁移约束 |
|---|---|---|
| `am-cf-tunnel` | 节点通道，负责协议握手和流量转发 | 本轮保持现状；如果 EDT 所需协议不兼容，先给独立适配方案 |
| `am-cf-tunnel-sub` | 配置、订阅生成、管理 API 和 KV 持久化 | 清理原 Worker 的旧功能，按 API 模块承载 EDT 管理服务 |
| `am-pages.github.io` | 面向用户的工作台和静态部署 | 迁移 EDT 全部页面能力并重新设计 UI，不照搬旧单文件视觉布局 |
| `EDT-Pages.github.io-main` | EDT 迁移参照，尤其 `admin/index.html` | 只作功能基线；不能把源配置里的部署值/凭据复制到新项目 |
| `edgetunnel-main` | 原通道能力参考 | 用于核实协议和参数，不替代用户指定的 EDT 页面功能清单 |

## 当前可见代码结构

### `am-cf-tunnel-sub`

- `_worker.js`：Cloudflare Worker 请求入口。
- `core/api.js`：订阅 API、EDT 管理 API、KV 配置读写和格式转换。
- `core/edt-proxy-check.js`：SOCKS5/HTTP CONNECT 代理检测与边缘 IP 测速。
- `wrangler.toml`：Worker、KV 及环境配置。
- `.github/workflows/`：部署工作流。
- `README.md`、`LICENSE`：部署/API 文档和许可。

### `am-pages.github.io`

- `public/index.html`：工作台页面结构和模块入口。
- `public/app.js`：表单、配置、订阅生成、调用管理 API 的前端逻辑。
- `public/style.css`：响应式主题、布局与组件样式。
- `public/snippet-template.js`：本地 UUID Snippet 模板。
- `.github/workflows/pages.yml`：静态页面发布。
- `EDT-MIGRATION.md`：逐项功能覆盖审计与通道边界。
- `README.md`：部署、使用和数据安全说明。

### 参照项目

- `EDT-Pages.github.io-main/admin/index.html`：EDT 主管理页面，约 43,700 行，含多组内嵌 UI/业务代码。
- `EDT-Pages.github.io-main/admin/config.json`：示例配置格式；该文件含部署相关数据，迁移时仅采用字段结构，绝不复制其值。
- `EDT-Pages.github.io-main/admin/{check,getCloudflareUsage,log.json,ADD.txt,getADDAPI}`：旧管理接口/数据约定。
- `EDT-Pages.github.io-main/{index.html,login/,noKV/,noADMIN/,sub,locations,version,cdn-cgi/trace}`：公开订阅页、登录/错误页和订阅辅助端点。
- `edgetunnel-main/_worker.js`：通道功能参考；本轮不改 `am-cf-tunnel`。

## 实施方案

1. **建功能验收表**：以 EDT 所有页面、设置字段、按钮、弹窗、下载/复制动作及对应数据端点为基线，给每项标记“完成、部分完成、未开始、通道不支持”。
2. **稳定服务端数据模型**：在 `am-cf-tunnel-sub` 为 EDT 配置、Cloudflare/TG 凭据、普通/反代 IP、订阅令牌与转换选项、请求日志、版本/模板/FAQ 数据确定独立存储与 API；旧数据导入时保留未知字段并脱敏返回。
3. **重建工作台交互**：将原单页按用量/网络、节点/配置、优选/IP 地图、代理链路、订阅、消息通知、日志、向导、Snippet、版本/帮助拆成可维护模块，沿用原功能，采用新的导航和视觉层级。
4. **适配旧 API 语义**：逐个映射旧 `/admin/config.json`、`ADD.txt`、`check`、`getCloudflareUsage`、`log.json`、`tg.json`、`cf.json`、`init`、`/version` 等接口，不让前端假设旧 Worker 路由仍然存在。
5. **处理外部数据依赖**：对 BestCF、代理库、地图、FAQ、节点模板、路径模板、订阅转换配置、版本和变更日志定义来源、超时、镜像/缓存、错误展示与手动重试。
6. **评估通道缺口**：gRPC、XHTTP、Shadowsocks、连接复用、白名单/多 IP 反代、TURN/SSTP 等逐项形成兼容方案；只有用户明确决定后才修改 `am-cf-tunnel`。
7. **验收**：按原功能清单验证桌面/移动布局、API 成功/失败/空数据、KV 保存回读、导入导出、下载/复制、凭据脱敏和旧配置兼容。

## 当前进度

已完成 EDT 配置 API/通用编辑器、基础用量/网络/凭据验证、Telegram 测试、IP 清单、有限的公网 IP 测速、公开源解析、代理基础检测、管理日志和基础订阅转换字段映射。EDT 的完整 UI/功能尚未全部迁完；具体未完成项和通道适配边界见 [EDT-MIGRATION.md](./EDT-MIGRATION.md)。
