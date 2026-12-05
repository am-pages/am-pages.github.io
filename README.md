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

## 数据和安全

- Cloudflare 管理令牌只在当前页面输入，不写入仓库或前端构建文件。
- 管理令牌仅在当前页面内存中使用，不写入 `localStorage`。
- 配置保存到你部署的 `am-cf-tunnel-sub` Worker 所绑定的 KV。
- 自动更新订阅 URL 带有随机读取 token；请像密码一样保管。
- `am-cf-tunnel` 保持独立，继续处理节点连接和流量转发。
- ECH 参数只生成客户端配置，不代表通道 Worker 会修改 TLS 握手。
- 二维码在浏览器本地生成；首次使用按需加载固定版本的二维码脚本，不调用远程二维码图片服务。

## 项目结构

- `public/`：GitHub Pages 静态页面、样式和配置生成逻辑。
- `.github/workflows/pages.yml`：GitHub Pages 发布工作流。
