# AM Tunnel 配置工作台

这是一个 GitHub Pages 前端与配套 Cloudflare Worker 管理 API。节点协议、WebSocket 路径与实际隧道连接继续沿用 [`am-cf-tunnel`](https://github.com/amclubs/am-cf-tunnel)；新 Worker 只提供管理辅助 API，不处理代理流量，也不替换节点 Worker。

管理 API 包含健康检查、当前访问网络信息、白名单订阅抓取，以及 Cloudflare Workers/Pages Functions 用量统计。订阅节点由前端解析后合入当前节点列表，再按 `am-cf-tunnel` 的 VLESS/Trojan 参数生成配置。

## 部署

仓库中的 `.github/workflows/pages.yml` 会在推送到 `main` 时，把 `public/` 发布到 GitHub Pages，也可以从 Actions 页面手动运行 `Publish GitHub Pages`。首次部署请在仓库 **Settings → Pages → Build and deployment** 中选择 **GitHub Actions**。

## 使用

1. 填写 Worker 入口域名、HOST/SNI、Worker 使用的 UUID、节点协议和一个或多个节点地址。HOST/SNI 留空时使用 Worker 入口域名。
2. 确认 TLS、WebSocket 路径和客户端指纹与 Worker 及客户端设置一致。
3. 同时生成 VLESS/Trojan 节点链接、Base64 订阅、Clash/Mihomo YAML 和 Sing-box JSON；每种输出都可以单独复制或下载。
4. 使用“导出 JSON”保存工作台输入；之后可通过“导入 JSON”恢复。

节点地址每行一个，格式为 `address[:port][#备注]`。省略端口时使用表单中的默认端口。UUID、Worker 地址及节点参数只在当前浏览器内处理；页面不会将配置上传到服务端或保存到浏览器存储。

默认 WebSocket 路径为 `/?ed=2560`。生成器会按所选协议自动附加 `PROT_TYPE`；识别到 `*.workers.dev` 或 `*.pages.dev` 域名时，也会自动加上 Worker 域名前缀。请以当前 Worker 实际部署配置为准。生成的协议类型应与 Worker 的 `PROT_TYPE` 配置相符。

前端在浏览器内生成分享链接、Base64 订阅、Clash/Mihomo、Sing-box 和详细配置摘要。ECH 开关会写入 Mihomo 和 Sing-box 客户端配置；VLESS/Trojan 分享 URI 不包含客户端专属 ECH 字段。ECHConfig 支持 Mihomo Base64 或 sing-box PEM 格式。也可选填兼容 subconverter 的服务地址，将节点链接转换为 Surge、Quantumult X、Loon 等格式。生成转换地址不会联网；打开转换服务前会提示确认。确认后，节点链接（包含 UUID）会通过请求地址发送给该服务，并可能出现在服务端日志或浏览器历史中。转换后端需要支持浏览器直接访问 GET 转换接口。

## 部署管理 API

在 Cloudflare Workers 部署 `worker/`：

1. 安装 Wrangler 并运行 `cd worker && npx wrangler deploy`。
2. 将 `APP_ORIGIN` 设为 Pages 的完整来源（例如 `https://am-pages.github.io`）。多个来源用逗号分隔。
3. 设置 `SUBSCRIPTION_HOSTS` 为允许抓取的订阅域名列表，逗号分隔，例如 `sub.example.com,api.example.net`。订阅抓取仅允许 HTTPS、默认端口和白名单域名，并限制响应大小与数量。
4. 通过 `npx wrangler secret put ADMIN_TOKEN` 设置面板管理令牌；再设置 `CF_API_TOKEN`、`CF_ACCOUNT_ID`、`CF_WORKER_NAME`。Cloudflare API Token 需要 Account Analytics Read 权限。
5. 页面中的“配套 Worker API 地址”填写该管理 Worker 地址；“管理令牌”填写 `ADMIN_TOKEN`。令牌只保存在当前页面内存中，不进入导入/导出配置。

`/api/usage` 汇总指定 Worker 最近 1、7 或 30 天的请求、错误和子请求，并尝试读取账户下 Pages Functions 总请求量。Cloudflare Pages Functions Analytics 数据集在部分账户/区域不可用时，接口会返回 Workers 统计并附带 Pages 查询原因。此 API 统计的是 Cloudflare Analytics 中的调用量，不是流量字节数或计费账单。

节点 Worker 和管理 API 是两个独立部署：节点域名继续填写现有 `am-cf-tunnel` 部署地址；管理 API 域名仅供页面调用。管理 API 不会接管、代理或改写 `am-cf-tunnel` 的隧道连接。

## 目录

- `public/`：静态前端和浏览器内配置生成逻辑。
- `worker/`：管理工具用 Cloudflare Worker API，不承担节点代理。
- `.github/workflows/pages.yml`：GitHub Pages 部署工作流。
