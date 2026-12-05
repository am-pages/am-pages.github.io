# am-pages.github.io

GitHub Pages 前端工作台，为 `am-cf-tunnel` 节点通道和 `am-cf-tunnel-sub` 订阅 API 提供统一界面。

## 部署

仓库的 `.github/workflows/pages.yml` 在推送到 `main` 后发布 `public/`。首次部署时，在仓库 Settings → Pages 中选择 **GitHub Actions**。

## 使用

1. 部署 `am-cf-tunnel-sub` Worker，并绑定 KV、设置 `ADMIN_TOKEN` 和 `ALLOWED_ORIGIN`。
2. 打开页面，在“订阅服务连接”填入 Worker 地址和相同的管理令牌。
3. 填写 `am-cf-tunnel` 入口、UUID、HOST/SNI、节点地址和其他协议参数；可在浏览器本地生成节点二维码。
4. 可在优选订阅页面添加公开 HTTPS 节点源；保存后，订阅 Worker 会在每次客户端拉取订阅时更新来源内容。
5. 选择“保存到订阅服务”以创建自动更新 URL；不保存也可以只在浏览器本地生成节点、Base64、Clash/Mihomo 与 Sing-box 配置。
6. 可选使用外部订阅转换服务生成更多客户端格式。打开前页面会说明 URI/订阅令牌将发送到该服务。
7. “EDT 管理功能”目前可导入、编辑和保存 EDT 配置，并使用已迁移的网络信息、Cloudflare 用量、Telegram 测试、优选 IP 清单、优选源解析和管理日志等功能。EDT 原管理页仍有其他功能未迁完，按 [迁移审计表](./EDT-MIGRATION.md) 跟踪，不应视作完整替代品。

## 数据和安全

- Cloudflare 管理令牌只在当前页面输入，不写入仓库或前端构建文件。
- 管理令牌仅在当前页面内存中使用，不写入 `localStorage`。
- 配置保存到你部署的 `am-cf-tunnel-sub` Worker 所绑定的 KV。
- 自动更新订阅 URL 带有随机读取 token；请像密码一样保管。
- `am-cf-tunnel` 保持独立，继续处理节点连接和流量转发。
- EDT 配置会保存在订阅服务的独立 KV 对象中；含 Cloudflare API 或 Telegram 凭据时，仅向自己部署的订阅 Worker 保存，并保护好管理令牌。
- EDT 配置中的 gRPC、XHTTP、Shadowsocks 等通道选项会保留，但当前 `am-cf-tunnel` 只支持 VLESS/Trojan over WebSocket；需要额外的通道适配方案才能实际连接。
- ECH 参数只生成客户端配置，不代表通道 Worker 会修改 TLS 握手。
- 二维码在浏览器本地生成；首次使用按需加载固定版本的二维码脚本，不调用远程二维码图片服务。

## 项目结构

- `public/`：GitHub Pages 静态页面、样式和配置生成逻辑。
- `.github/workflows/pages.yml`：GitHub Pages 发布工作流。
- `EDT-MIGRATION.md`：EDT 功能迁移清单、当前进度和通道适配方案。
- `PROJECTS-AND-PLAN.md`：三个项目与两个参照仓库的职责、代码入口和分阶段迁移方案。
