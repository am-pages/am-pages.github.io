# am-cf-tunnel 管理入口

这是一个纯静态 GitHub Pages 站点，为已部署的 am-cf-tunnel Worker 提供管理后台入口。页面不会在 GitHub Pages 上运行 Worker，也不会保存管理员密码或节点配置。

## 部署到 GitHub Pages

仓库包含 GitHub Actions 工作流：`.github/workflows/pages.yml`。它会在推送到 `main` 分支时，把 `public/` 发布到 GitHub Pages，也可以在 Actions 页面手动运行 `Publish GitHub Pages`。

首次启用时，在仓库 **Settings → Pages → Build and deployment** 中选择 **GitHub Actions**。部署完成后，访问 Pages 显示的站点地址。

## 使用

打开站点，输入已部署的 Worker 完整网址（例如 `https://sub.example.com`），页面会跳转到该 Worker 的 `/admin` 管理后台。管理员登录、隧道和订阅功能由 Worker 提供；需要单独部署 Worker 并配置其运行环境。

## 项目结构

- `public/`：Pages 发布内容。
- `.github/workflows/pages.yml`：GitHub Pages Actions 部署工作流。
