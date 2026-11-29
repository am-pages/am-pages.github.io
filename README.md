# AM Tunnel 配置工作台

这是一个纯静态 GitHub Pages 前端，用于在浏览器中编辑参数、导入/导出 JSON，并生成指向现有 `am-cf-tunnel` 的节点配置。它不包含 Worker 后端，也不改变 Worker 的节点通讯职责。

## 部署

仓库中的 `.github/workflows/pages.yml` 会在推送到 `main` 时，把 `public/` 发布到 GitHub Pages，也可以从 Actions 页面手动运行 `Publish GitHub Pages`。首次部署请在仓库 **Settings → Pages → Build and deployment** 中选择 **GitHub Actions**。

## 使用

1. 填写 Worker 入口域名、HOST/SNI、Worker 使用的 UUID、节点协议和一个或多个节点地址。HOST/SNI 留空时使用 Worker 入口域名。
2. 确认 TLS、WebSocket 路径和客户端指纹与 Worker 及客户端设置一致。
3. 同时生成 VLESS/Trojan 节点链接、Base64 订阅、Clash/Mihomo YAML 和 Sing-box JSON；每种输出都可以单独复制或下载。
4. 使用“导出 JSON”保存工作台输入；之后可通过“导入 JSON”恢复。

节点地址每行一个，格式为 `address[:port][#备注]`。省略端口时使用表单中的默认端口。UUID、Worker 地址及节点参数只在当前浏览器内处理；页面不会将配置上传到服务端或保存到浏览器存储。

默认 WebSocket 路径为 `/?ed=2560`。生成器会按所选协议自动附加 `PROT_TYPE`；识别到 `*.workers.dev` 或 `*.pages.dev` 域名时，也会自动加上 Worker 域名前缀。请以当前 Worker 实际部署配置为准。生成的协议类型应与 Worker 的 `PROT_TYPE` 配置相符。

当前版本在浏览器内生成分享链接、Base64 订阅、Clash/Mihomo 和 Sing-box 配置。也可选填兼容 subconverter 的服务地址，将节点链接转换为 Surge、Quantumult X、Loon 等格式。生成转换地址不会联网；打开转换服务前会提示确认。确认后，节点链接（包含 UUID）会通过请求地址发送给该服务，并可能出现在服务端日志或浏览器历史中。转换后端需要支持浏览器直接访问 GET 转换接口。

## 目录

- `public/`：静态前端和浏览器内配置生成逻辑。
- `.github/workflows/pages.yml`：GitHub Pages 部署工作流。
