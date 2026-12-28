# 参与 D2C Agent Workbench

请围绕一个可复现的差异组织贡献。例如「同一张长图在缩放后漏算了底部 32 行」比「提高还原度」更便于评审。先在 [README](README.md) 的内置样例上确认问题属于转换、编辑、渲染还是评分。

## 从证据找到代码

| 观察到的现象 | 修改入口 | 回归重点 |
| --- | --- | --- |
| 上传与离线结果不一致 | [契约](packages/contracts/)、[导入](packages/figma-importer/)、[编译](packages/ui-compiler/) | 同一输入的节点、引用与事件一致，非法输入在边界被拒绝 |
| 组件命中不合理 | [扫描器](packages/asset-indexer/)、[匹配器](packages/component-matcher/) | 同时给出命中、未命中和解析失败样本 |
| 产物错误或评分失真 | [生成器](packages/codegen/)、[评测器](packages/evaluator/) | 独立推导期望值，避免用生成器的输出作为唯一真值 |
| 修复覆盖错误文件 | [编排器](packages/orchestrator/)、[执行环境](packages/production-runtime/)、[目标定义](apps/server/src/profiles.ts) | 写入边界、失败回滚、任务超时和并发运行的隔离 |
| 画布、回放或 Figma 数据丢失 | [前端](apps/web/)、[后端](apps/server/)、[编辑指令](packages/canvas-ops/)、[补丁转换](packages/figma-patcher/) | 切换运行、离页取消订阅、双标签冲突与资源缺失 |

## 先写回归，再改变结果

1. 从 `master` 建分支。用最小、可分享的样例复现，记录原始失败、视口、运行模式和模型来源。涉及上传时给出目录结构，不上传客户原稿。
2. 写一个能暴露问题的断言。修复评测时至少检查完整证据和缺一项证据两种情况。修复生成时同时检查 TSX、样式、节点标记和 Source Map。
3. 运行关联测试，再按 README 完成类型检查、单测、构建及 E2E。不要用存档播放替代新的生产闭环，也不要用固定分数替代逐条证据。

```bash
pnpm exec vitest run scripts/consistency.test.ts
pnpm --filter @d2c/web test
pnpm --filter @d2c/web test:bundle
pnpm skill:check
pnpm demo:check
```

首次执行浏览器相关检查前按 README 安装 Chromium。前端变更请对比首次加载和打开编辑器后的下载量，提供相同视口下的前后截图。若当前环境不支持某项检查，明确写出缺口。

## 有意更新可下载产物时

- 编辑 [Skill 源目录](skills/d2c-agent-workbench/) 后运行 `pnpm skill:build`，再以 `pnpm skill:check` 校验。不要手工修改压缩包。
- `pnpm demo:check` 重建和校验预览。`pnpm demo:record` 会重录并改写历史存档。仅在明确要刷新样例时使用，并解释旧记录为什么需要替换。
- 普通测试对比已提交的 Figma 样例。确需刷新导入包时，在 POSIX shell 中单独执行下方命令并逐个检查差异。离线测试通过后，还需区分是否完成了 [Figma 客户端验收](docs/figma-validation/README.md)。

```bash
D2C_RECORD_FIGMA=1 pnpm --filter @d2c/figma-importer-plugin test -- src/generate-bundles.test.ts
```

## 提交评审

PR 目标分支是 `master`。写清输入来源、修改前后行为、实跑命令、失败或跳过项，以及需要更新的存档和兼容性影响。评分变动要列出影响分数的具体指标和原始证据。删去本机路径、凭据和无关生成目录。发现敏感问题按[安全说明](SECURITY.md)处理。
