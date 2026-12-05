# AM Tunnel 管理控制台与配置工作台

这是一个 GitHub Pages 前端与配套 Cloudflare Worker 管理 API。控制台提供 API 登录、隧道 KV 设置管理、网络信息、用量统计和订阅节点导入；配置工作台在浏览器本地生成客户端配置。节点协议、WebSocket 路径与实际隧道连接继续沿用 [`am-cf-tunnel`](https://github.com/amclubs/am-cf-tunnel)；管理 Worker 不处理代理流量，也不替换节点 Worker。

管理 API 包含令牌验证、当前访问网络信息、白名单订阅抓取、Cloudflare Workers/Pages Functions 用量统计、A/AAAA 域名诊断、可选 KV 审计日志，以及对 `am-cf-tunnel` KV_CONFIG 的受限读写代理。订阅节点由前端解析后填入配置工作台，再按 `am-cf-tunnel` 的 VLESS/Trojan 参数生成配置。

## 部署

仓库中的 `.github/workflows/pages.yml` 会在推送到 `main` 时，把 `public/` 发布到 GitHub Pages，也可以从 Actions 页面手动运行 `Publish GitHub Pages`。首次部署请在仓库 **Settings → Pages → Build and deployment** 中选择 **GitHub Actions**。

## 使用

1. 打开控制台即可浏览页面。要使用后端管理功能，在顶部填写管理 Worker 地址和 `ADMIN_TOKEN` 并连接；令牌只保存在当前页面内存中，地址会保存在本机浏览器。
2. 可在“隧道设置”中查看 `am-cf-tunnel` KV 中的 UUID，并编辑订阅域名白名单。UUID 轮换需要同步更新管理 Worker 的 Secret，控制台将其设为只读以防锁死管理路由。
3. 在“管理工具”中查询网络与 Cloudflare 用量、域名 A/AAAA 记录、读取审计事件及抓取白名单订阅；订阅节点会通过当前标签页会话交接到配置工作台。
4. 在“配置工作台”填写 Worker 入口域名、HOST/SNI、Worker 使用的 UUID、节点协议和一个或多个节点地址。HOST/SNI 留空时使用 Worker 入口域名。
5. 确认 TLS、WebSocket 路径和客户端指纹与 Worker 及客户端设置一致。
6. 同时生成 VLESS/Trojan 节点链接、Base64 订阅、Clash/Mihomo YAML 和 Sing-box JSON；每种输出都可以单独复制或下载。
7. 使用“导出 JSON”保存工作台输入；之后可通过“导入 JSON”恢复。

节点地址每行一个，格式为 `address[:port][#备注]`。省略端口时使用表单中的默认端口。配置工作台中的 UUID、Worker 地址及节点参数只在当前浏览器内处理；导入/导出文件由用户主动操作。

默认 WebSocket 路径为 `/?ed=2560`。生成器会按所选协议自动附加 `PROT_TYPE`；识别到 `*.workers.dev` 或 `*.pages.dev` 域名时，也会自动加上 Worker 域名前缀。请以当前 Worker 实际部署配置为准。生成的协议类型应与 Worker 的 `PROT_TYPE` 配置相符。

前端在浏览器内生成分享链接、Base64 订阅、Clash/Mihomo、Sing-box 和详细配置摘要。ECH 开关会写入 Mihomo 和 Sing-box 客户端配置；VLESS/Trojan 分享 URI 不包含客户端专属 ECH 字段。ECHConfig 支持 Mihomo Base64 或 sing-box PEM 格式。也可选填兼容 subconverter 的服务地址，将节点链接转换为 Surge、Quantumult X、Loon 等格式。生成转换地址不会联网；打开转换服务前会提示确认。确认后，节点链接（包含 UUID）会通过请求地址发送给该服务，并可能出现在服务端日志或浏览器历史中。转换后端需要支持浏览器直接访问 GET 转换接口。

## 部署管理 API

在 Cloudflare Workers 部署 `worker/`：

1. 安装 Wrangler 并运行 `cd worker && npx wrangler deploy`。
2. 将 `APP_ORIGIN` 设为 Pages 的完整来源（例如 `https://am-pages.github.io`）。多个来源用逗号分隔。
3. 设置 `SUBSCRIPTION_HOSTS` 为允许抓取的订阅域名列表，逗号分隔，例如 `sub.example.com,api.example.net`。订阅抓取仅允许 HTTPS、默认端口和白名单域名，并限制响应大小与数量。
4. 设置 `TUNNEL_ORIGIN` 为现有 `am-cf-tunnel` Worker 的 HTTPS 来源地址。该 Worker 必须绑定 `amclubs` KV，并支持 `/{ID}/get` 与 `/{ID}/set`。不要填写路径或查询参数。
5. 使用 `npx wrangler secret put ADMIN_TOKEN` 设置面板管理令牌，再使用 `npx wrangler secret put TUNNEL_ADMIN_ID` 设置该 `am-cf-tunnel` Worker 当前实际使用的管理路径 ID（即当前 `kv_id`，为空时为环境变量 `ID`）。两个值必须是不同用途的秘密。管理代理读取 `kv_id`、`kv_pDomain`、`kv_p64Domain`，并只允许更新两个域名列表。
6. 用 `npx wrangler secret put CF_API_TOKEN` 设置 Cloudflare API Token，再设置 `CF_ACCOUNT_ID`、`CF_WORKER_NAME`。Token 需要 Account Analytics Read 权限。
7. （可选）创建 Cloudflare Workers KV namespace，并在管理 Worker 的 Settings → Bindings 中添加 KV namespace 绑定 `ADMIN_AUDIT`。管理登录及域名白名单修改事件会保存 90 天；未绑定时其他控制台功能仍可用，只是不提供历史操作列表。
8. 打开 Pages 根路径，按需连接管理 Worker。`ADMIN_TOKEN` 是部署管理 Worker 时由你设置的秘密；Cloudflare 不会通过页面显示已设置的值，忘记后可重新设置一个新值。令牌仅在页面内存中使用，不会进入浏览器存储或配置导出。

`/api/usage` 汇总指定 Worker 最近 1、7 或 30 天的请求、错误和子请求，并尝试读取账户下 Pages Functions 总请求量。Cloudflare Pages Functions Analytics 数据集在部分账户/区域不可用时，接口会返回 Workers 统计并附带 Pages 查询原因。此 API 统计的是 Cloudflare Analytics 中的调用量，不是流量字节数或计费账单。

节点 Worker 和管理 API 是两个独立部署：节点域名继续填写现有 `am-cf-tunnel` 部署地址；管理 API 域名仅供页面调用。管理 API 不会接管、代理或改写 `am-cf-tunnel` 的隧道连接。当前 DNS 诊断只检查 Cloudflare DNS over HTTPS 返回的 A/AAAA 记录和查询耗时，不代表节点 TCP、TLS 或 VLESS/Trojan 隧道测速。`am-cf-tunnel` 基础 Worker 没有公开操作日志、反代设置和节点探测 API；控制台中的可选审计日志只记录面板登录与 KV 域名列表修改，不是隧道运行日志。要实现参考面板的全量功能，仍需在隧道 Worker 增加并审计相应 API 后再接入前端。

## 目录

- `public/`：控制台、配置工作台和浏览器内配置生成逻辑。
- `worker/`：管理工具用 Cloudflare Worker API，不承担节点代理。
- `.github/workflows/pages.yml`：GitHub Pages 部署工作流。
