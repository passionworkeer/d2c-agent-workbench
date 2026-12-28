# 工作台前端

在仓库根目录安装工作区依赖和 Playwright 的 Chromium 后，运行以下命令。静态演示无需启动 API 服务，也无需配置 Figma 或模型凭据。

```sh
pnpm --filter @d2c/web build
pnpm --filter @d2c/web exec vite preview --host 127.0.0.1
```

默认设计演示在浏览器中运行。进入「活动页生产」时加载样例与生产工具，选择页面后点「运行 Mock 演示」即可回放已存档的构建与渲染结果。离开生产模式时工作台停止接收该次运行的事件。服务端已接受的任务仍可继续执行，之后可从历史记录查看。

展开文案编辑时才加载 Puck。画布加载失败时仍能编辑文本和导出 Figma 导入包，导出时须能读取同站点的图片素材。表单中的文字是运行和导出使用的版本。画布中的改动要点 Publish 才会传回表单。两处同时改了同一项时，工作台会逐项询问保留哪份文案，按 Esc 保留尚未决定的表单内容。重新展开编辑器会按表单内容重建画布，收起前请先处理未发布的画布修改。

## 部署

完整发布 `apps/web/dist`，包括 `bundle-manifest.json`、`assets`、`production-demos` 和 `production-previews`。首次加载使用常规动态导入。浏览器会缓存失败的模块请求，点击重试时工作台读取本次构建的清单，重新请求对应的模块。若已部署新版，请先保留编辑内容，再刷新页面。真实生产、上传和模型调用需要另行提供同源 `/api` 服务。

## 验证

静态构建的 Chromium 回归占用本机回环端口 4481，检查首屏实际请求的脚本总量、模式切换、断线重试、原型编辑和离线回放。

```sh
pnpm --filter @d2c/web test:bundle
```

验证部署到子目录时，先生成离线预览，再指定 Vite 的部署前缀。以下命令会将输出目录切换到 `/workbench/` 前缀。再次运行默认构建即可恢复根路径版本。

```sh
pnpm demo:build-previews
pnpm --filter @d2c/web exec vite build --base /workbench/
D2C_TEST_SUBPATH=1 pnpm exec playwright test --config tests/web-bundle/playwright.config.ts
```
