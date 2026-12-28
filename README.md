# D2C Agent Workbench

从一张商品列表设计稿出发，追踪每张卡片匹配了哪个组件、生成了什么代码、哪条规则扣了分，以及修复究竟改了哪几行。工作台同时提供离线设计转换、参考图编辑和活动页构建三种路径。

![商品列表完成态，包含设计预览、执行轨迹和评分](docs/workbench-completed.png)

[演示脚本](docs/demo-script.md) · [设计记录](docs/superpowers/specs/2026-08-24-d2c-agent-workbench-design.md) · [岗位能力映射](docs/jd-mapping.md) · [贡献方法](CONTRIBUTING.md) · [安全边界](SECURITY.md)

## 先选你想验证的结果

| 目标 | 入口 | 执行位置与依赖 |
| --- | --- | --- |
| 解释组件选择、代码差异和复评结果 | D2C → 运行完整演示 | 内置样例在浏览器内计算，安装后无需 API 或模型 |
| 上传自己的结构化设计包 | D2C → 上传 Figma 资产包 | 本地 Fastify 服务读取 ZIP，SSE 推送事件 |
| 把参考图变为可编辑设计稿 | I2D → 参考图 → 设计稿 | 默认演示与规则编辑，可选视觉模型和 Figma |
| 回看活动页交付结果 | PRODUCTION → 运行 Mock 演示 | 查看历史快照，预览由已保存源码编译 |
| 生成并实际构建活动页 | PRODUCTION → 运行生产闭环 | 目标项目安装、类型检查、Vite 构建、Chromium 渲染和评测 |

**PRODUCTION 是本机的生成与验收模式。** 执行会写入工作目录并可能下载依赖，不会因此发布到线上。

## 快速上手

准备 Node.js 22 系列的新版本和 [package.json](package.json) 指定的 pnpm 11.21.0。以下命令均在仓库根目录执行。

```bash
pnpm install --frozen-lockfile
pnpm --filter @d2c/web dev
```

打开 [127.0.0.1:5173](http://127.0.0.1:5173)，选择「运行完整演示」。前端启动时会先构建历史活动页的交互预览。

1. 查看 [product-grid](examples/figma-bundles/product-grid/) 的节点树。沿 Auto Layout 和样式引用找到 UISpec 中的布局、组件候选与命中依据。
2. 对比草稿和终稿。在 Trace 中找到违规项，再到 Diff 核对修复。该固定样例的[回归期望](scripts/consistency.test.ts)为 72 → 94。这个分数只适用于对应样例。
3. 下载报告，用运行 ID 对照 Trace、Mapping、Evaluation、工具调用和已解决的违规 ID。另一个 [form-page](examples/figma-bundles/form-page/) 样例可检查未映射控件如何呈现。
4. 如需在别的工具里复用方法，选择「导出 D2C Skill」。离线 ZIP 对应[仓库中的技能目录](skills/d2c-agent-workbench/)，包含输入检查、降级条件、参考资料及只读扫描脚本。

### 从默认样例切换到上传

先停掉上面的单独前端，再启动完整工作台。需要重新执行活动页构建时提前安装浏览器。

```bash
pnpm exec playwright install chromium --only-shell
pnpm dev
```

确认 [API 健康检查](http://127.0.0.1:8787/api/health) 可访问，上传仓库中的 [product-grid.zip](product-grid.zip)。自制 ZIP 参考[样例目录](examples/figma-bundles/)，将该设计的文件置于包根目录。服务启动会在后台[预热目标项目依赖](apps/server/src/warm.ts)，API 就绪并不表示预热完成。

若上传失败，先检查后端、文件结构和大小。选择「使用演示数据继续」后看到的是内置样例，不能用来证明刚才的 ZIP 已解析成功。切换运行时，按当前运行 ID 核对报告、截图和代码。

## 如何判断活动页是否可交付

选择快手商城、夏日游戏节或养萌宠红包。先回看存档，再重新运行，区分历史记录与本次生成结果。[样例目录](examples/activity-pages/) 还包含 `campaign` 和 `summer-form` 两个回归骨架。

```text
ActivitySpec v2 + 已注册目标 → 复制目标骨架 → 生成 TSX / CSS Module / Source Map
  → 类型检查 → 构建 → 浏览器截图与节点采样 → 评分和归因
  → 针对性补丁 → 重新构建与评测 → 交付或保留未解决项
```

| 检查点 | 到哪里看 | 如何解释 |
| --- | --- | --- |
| 运行身份 | 当前运行、事件流、导出文件 | 工作区位于服务工作目录的 `.data/production/workspaces/<runId>`。不要混用旧运行的截图。 |
| 构建 | 类型检查、构建输出和预览 | 构建失败属于 P0，分数再高也无法弥补。 |
| 视口 | 对比页截图、溢出标记和区域框 | 任一视口横向溢出都会阻止通过。几何误差为零只说明已登记节点的位置匹配。 |
| 证据 | 评测分构成、文本明细和 provider | 缺失项显示为不可用。缺少必要几何、有效像素或语义证据会阻止通过。长图比较会计入多出的尾部。 |
| 修复 | 违规 ID → 节点 → 源码位置 | 检查补丁范围及复评结果。修复后的类型检查或构建失败时，核对回滚记录。 |

例如 `campaign` 的 Hero 间距用来检查局部修复。先找到 `layout:hero`，再看补丁是否只触及目标样式。Puck 画布和对比页按需加载。若两个标签同时改稿出现版本冲突，先保留当前修改，再重新读取最新稿并合并，避免覆盖他人编辑。

## 参考图、模型与 Figma

默认不需要密钥。在 I2D 中观察导入、布局推断、组件识别、Token 绑定和设计稿生成。试着输入「把第二张卡片换成 lime」，核对画布变化及 `CANVAS_EDITED` 事件，然后导出设计稿 JSON。

- **模型编辑与视觉识别**。在 I2D 设置中选择 `llm`。仓库示例为 `https://api.minimaxi.com/anthropic` 和 `MiniMax-M3`。代理分别使用 `/api/canvas/interpret` 和 `/api/vision/interpret`。失败时检查界面提示与 `fallback`，规则编辑或演示输出不代表模型调用成功。
- **活动页语义评审**。服务端[读取配置](apps/server/src/model-config.ts)时优先使用 `MINIMAX_API_KEY`、`MINIMAX_BASE_URL` 和 `MINIMAX_MODEL`。使用注册基准时核对 provider。单独发起的视觉复核与闭环评分并列展示，不改变 `finalScore`。
- **离线导入**。优先用[本地插件](apps/figma-importer-plugin/)加载样例中的 `figma-import.json`。导入包保留图像、裁剪和降级记录。[Figma Desktop 验收方法](docs/figma-validation/README.md)说明怎样导出 PNG、差异图和报告。
- **远程写入**。在授权的测试文件上先预览变更。点击应用会尝试向 Figma 写入，遇到 401 或 403 还可能发布含变更内容的评论。请核对返回的 transport 和目标文件，评论成功不等于节点修改成功。

## 接入自己的设计系统

先看[六组件样本](examples/sample-design-system/README.md)。下面的片段用于已有 UISpec 变量 `spec` 的工作区模块。

```ts
import { scanRepo } from "@d2c/asset-indexer";
import { buildRegistryFromEntries, mapSdsComponents } from "@d2c/component-matcher";

const entries = await scanRepo({ repoRoot: "./examples/sample-design-system" });
const mappings = mapSdsComponents(spec, buildRegistryFromEntries(entries));
```

检查导出的 React 函数、Code Connect 的 `figmaComponentNames`、Storybook 的 `title` 与 `argTypes`。扫描后先看 `parseError`，再比对组件映射和置信度。[动态健康检查](http://127.0.0.1:8787/api/health?scan=dynamic)可用于检查样本注册表规模。

## 验证

```bash
pnpm exec playwright install chromium --only-shell
pnpm typecheck
pnpm test
pnpm build
pnpm e2e
```

执行 E2E 前先停止自己的开发服务。Playwright 需要独占 5173 和 8787，串行运行并保留失败轨迹。完整 E2E 还会安装目标项目依赖。关于局部测试、存档重录与贡献范围，请读[贡献指南](CONTRIBUTING.md)。

## 参考与授权

设计参考包括 [Figma Plugin Samples](https://github.com/figma/plugin-samples)、[Figma SDS](https://github.com/figma/sds)、[Code Connect](https://github.com/figma/code-connect)、[Raw JSON Exporter](https://github.com/kasper573/figma-plugin-raw-json-exporter) 和 [DesignFit](https://github.com/as9978/designfit)。[依赖许可证审计](docs/licenses.md)记录当时的第三方依赖情况。仓库根目录未附项目许可证，复用源码、截图和设计资产前请分别确认授权。
