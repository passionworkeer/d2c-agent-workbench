import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  // No backend, external fonts or credentials are required for the static demo.
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    return url.origin !== "http://127.0.0.1:4481" || url.pathname.startsWith("/api/")
      ? route.abort() : route.continue();
  });
});

test("首屏和离线设计演示无需生产样例与拖拽画布", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.goto("./", { waitUntil: "networkidle" });
  await expect(page.getByRole("button", { name: "运行完整演示" })).toBeEnabled();
  await expect(page.getByRole("link", { name: "导出 D2C Skill" })).toHaveAttribute(
    "href", new URL("d2c-agent-workbench-skill.zip", page.url()).pathname,
  );
  const sizes = await page.evaluate(() => {
    const resources = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
    return resources.filter((entry) => entry.name.startsWith(new URL("assets/", document.baseURI).href))
      .map((entry) => ({ file: new URL(entry.name).pathname, bytes: entry.decodedBodySize }));
  });
  console.log("Initial assets", sizes);
  const scripts = sizes.filter(({ file }) => file.endsWith(".js"));
  expect(scripts.length).toBeGreaterThan(0);
  expect(scripts.every(({ bytes }) => bytes > 0)).toBe(true);
  expect(scripts.reduce((sum, entry) => sum + entry.bytes, 0)).toBeLessThan(500_000);
  await page.getByRole("button", { name: "运行完整演示" }).click();
  for (let step = 0; step < 11; step++) await page.getByTestId("next-step").click();
  await expect(page.getByTestId("final-score")).toHaveText("94");
  await page.getByRole("button", { name: /参考图 → 设计稿/ }).click();
  await page.getByRole("button", { name: "运行设计稿生成演示" }).click();
  await expect(page.getByText("参考图已导入").first()).toBeVisible();
  expect(requests.filter(url => /ProductionWorkbench|PuckCanvas|production-demos|\/api\//.test(url))).toEqual([]);
});

const production = /\/assets\/ProductionWorkbench-[^/]+\.js(?:\?.*)?$/;
const canvas = /\/assets\/PuckCanvas-[^/]+\.js(?:\?.*)?$/;

test("切回设计模式后迟到的生产模块不会打开工作台或访问历史", async ({ page }) => {
  let finish!: () => void;
  const waiting = new Promise<void>(resolve => { finish = resolve; });
  const requests: string[] = [];
  page.on("request", request => requests.push(request.url()));
  await page.route(production, async route => {
    await waiting;
    await route.continue();
  });
  await page.goto("./");
  const response = page.waitForResponse(production);
  await page.getByRole("button", { name: /活动页生产/ }).click();
  try {
    await expect(page.getByRole("status")).toHaveText("正在加载活动页生产…");
    await expect(page.getByRole("button", { name: "运行 Mock 演示" })).toBeDisabled();
    await page.getByRole("button", { name: /参考图 → 设计稿/ }).click();
  } finally {
    finish();
  }
  await (await response).finished();
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("button", { name: "运行设计稿生成演示" })).toBeVisible();
  await expect(page.getByTestId("production-sample")).toHaveCount(0);
  expect(requests.filter(url => url.includes("/api/production/"))).toEqual([]);
  await page.getByRole("button", { name: /活动页生产/ }).click();
  await expect(page.getByTestId("production-sample")).toBeVisible();
  expect(requests.filter(url => production.test(url))).toHaveLength(1);
  expect(requests.filter(url => canvas.test(url))).toEqual([]);
});

test("生产模块首次下载失败后可原地重试并离线回放", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", request => requests.push(request.url()));
  await page.route(production, route => route.abort(), { times: 1 });
  await page.goto("./");
  await page.getByRole("button", { name: /活动页生产/ }).click();
  await expect(page.getByRole("alert")).toContainText("活动页生产加载失败");
  await page.getByRole("button", { name: "重新加载活动页生产" }).click();
  await page.getByRole("button", { name: /夏日游戏节/ }).click();
  await page.getByRole("button", { name: "运行 Mock 演示" }).click();
  await expect(page.getByRole("region", { name: "运行产物" })).toContainText("本地实跑回放");
  await expect(page.locator(".live-code-preview")).toHaveAttribute("data-ready", "true");
  expect(requests.filter(url => production.test(url))).toHaveLength(2);
  expect(requests.filter(url => canvas.test(url))).toEqual([]);
  expect(requests.filter(url => url.includes("/production-demos/")))
    .toEqual([new URL("production-demos/summer-game-festival.json", page.url()).href]);
  const scene = page.frameLocator('iframe[title="真实代码交互预览"]').locator('[data-d2c-node-id="festival-hero-art"]');
  await expect.poll(() => scene.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
});

test("画布下载失败时仍可编辑和导出，恢复后保留草稿", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", request => requests.push(request.url()));
  await page.route(canvas, route => route.abort(), { times: 1 });
  await page.goto("./");
  await page.getByRole("button", { name: /活动页生产/ }).click();
  await page.getByRole("button", { name: /快手商城/ }).click();
  await expect(page.getByRole("button", { name: "下载 Figma 导入包" })).toBeEnabled();
  expect(requests.filter(url => canvas.test(url))).toEqual([]);
  await page.getByRole("button", { name: "展开文案编辑" }).click();
  await expect(page.getByRole("alert")).toContainText("原型画布加载失败");
  const field = page.getByLabel("top-tab-follow 文本", { exact: true });
  await field.fill("保留这份编辑");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "下载 Figma 导入包" }).click();
  const bundle = JSON.parse(await readFile(await (await download).path(), "utf8"));
  expect(JSON.stringify(bundle.nodes)).toContain("保留这份编辑");
  await page.getByRole("button", { name: "重新加载原型画布" }).click();
  const publish = page.getByTestId("prototype-puck").getByText("Publish", { exact: true });
  await expect(publish).toBeVisible();
  await publish.click();
  await expect(field).toHaveValue("保留这份编辑");
  await field.fill("画布加载后继续编辑");
  await publish.click();
  await expect(field).toHaveValue("画布加载后继续编辑");
  await expect(page.getByText("1 处未保存编辑")).toBeVisible();
  expect(requests.filter(url => canvas.test(url))).toHaveLength(2);
  await page.getByRole("button", { name: "收起文案编辑" }).click();
  await page.getByRole("button", { name: "展开文案编辑" }).click();
  await expect(field).toHaveValue("画布加载后继续编辑");
  expect(requests.filter(url => canvas.test(url))).toHaveLength(2);
});

test("模块初始化失败后拒绝混用其他版本，当前构建恢复后可重试", async ({ page }) => {
  const scripts: string[] = [];
  page.on("request", request => {
    if (request.resourceType() === "script") scripts.push(request.url());
  });
  await page.route(production, route => route.fulfill({
    contentType: "application/javascript",
    body: 'throw new Error("fixture initialization failure")',
  }), { times: 1 });
  let invalidManifest = 0;
  await page.route("**/bundle-manifest.json", async route => {
    const manifest = await (await route.fetch()).json();
    if (++invalidManifest === 1) manifest["index.html"].file = "assets/index-other-build.js";
    else manifest["src/components/ProductionWorkbench.tsx"].file = manifest["src/components/PuckCanvas.tsx"].file;
    await route.fulfill({ json: manifest });
  }, { times: 2 });
  await page.goto("./");
  await page.getByRole("button", { name: /活动页生产/ }).click();
  await expect(page.getByRole("alert")).toContainText("活动页生产加载失败");
  const retry = page.getByRole("button", { name: "重新加载活动页生产" });
  for (let index = 0; index < 2; index++) {
    const manifest = page.waitForResponse("**/bundle-manifest.json");
    await retry.click();
    await (await manifest).finished();
    await expect(page.getByRole("alert")).toContainText("模块与当前页面版本不符");
    expect(scripts.filter(url => production.test(url))).toHaveLength(1);
    expect(scripts.filter(url => canvas.test(url))).toHaveLength(0);
  }
  await retry.click();
  await expect(page.getByTestId("production-sample")).toBeVisible();
  expect(scripts.filter(url => production.test(url))).toHaveLength(2);
});

test("画布发布只覆盖已确认的同一节点改动，其他表单文案不回滚", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: /活动页生产/ }).click();
  await page.getByRole("button", { name: /快手商城/ }).click();
  await page.getByRole("button", { name: "展开文案编辑" }).click();
  const panel = page.getByTestId("prototype-puck");
  const publish = panel.getByText("Publish", { exact: true });
  const form = page.getByLabel("top-tab-follow 文本", { exact: true });
  const other = page.getByTestId("prototype-fields").getByRole("textbox").nth(1);
  await panel.getByRole("listitem").getByRole("button", { name: "text", exact: true }).first().click();
  const canvasText = panel.getByRole("textbox", { name: "text", exact: true });
  await expect(canvasText).toHaveValue("关注");
  await other.fill("保留另一栏");
  await canvasText.fill("首次画布编辑");
  await publish.click();
  await expect(form).toHaveValue("首次画布编辑");
  await expect(other).toHaveValue("保留另一栏");

  await canvasText.fill("较早的画布修改");
  await form.fill("较新的表单输入");
  await publish.click();
  const conflict = page.getByRole("dialog", { name: "选择要保留的文案" });
  await expect(conflict).toContainText("较早的画布修改");
  await expect(conflict).toContainText("较新的表单输入");
  await conflict.getByRole("button", { name: "保留表单文案" }).click();
  await expect(form).toHaveValue("较新的表单输入");
  await canvasText.fill("最终采用的画布输入");
  await publish.click();
  await conflict.getByRole("button", { name: "采用画布文案" }).click();
  await expect(form).toHaveValue("最终采用的画布输入");
  await expect(other).toHaveValue("保留另一栏");
  await expect(conflict).toHaveCount(0);
  await canvasText.fill("关闭提示前的草稿");
  await form.fill("退出确认时默认保留表单");
  await publish.click();
  await expect(conflict).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(conflict).toHaveCount(0);
  await expect(form).toHaveValue("退出确认时默认保留表单");
});

test("创建任务中切换模式，仅订阅用户再次启动的任务", async ({ page }) => {
  let starts = 0;
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  const subscriptions: string[] = [];
  await page.route("**/api/production/runs", async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { runs: [] } });
    const first = ++starts === 1;
    if (first) await delayed;
    const runId = first ? "prod-previous" : "prod-current";
    return route.fulfill({ json: { runId }, headers: { "x-fixture": runId } });
  });
  await page.route("**/api/production/runs/*", route => route.fulfill({ json: { events: [], violations: [] } }));
  await page.route("**/api/production/runs/*/events", route => {
    const runId = new URL(route.request().url()).pathname.split("/").at(-2)!;
    subscriptions.push(runId);
    const event = { runId, id: "done", state: "COMPLETED", title: "任务已完成", timestamp: new Date().toISOString() };
    return route.fulfill({ contentType: "text/event-stream", body: `data: ${JSON.stringify(event)}\n\n` });
  });
  const start = async () => {
    await page.getByRole("button", { name: /活动页生产/ }).click();
    await page.getByRole("button", { name: /快手商城/ }).click();
    await page.getByRole("button", { name: "运行生产闭环" }).click();
  };
  await page.goto("./");
  const previous = page.waitForResponse(response => response.headers()["x-fixture"] === "prod-previous");
  try {
    await start();
    await expect.poll(() => starts).toBe(1);
    await page.getByRole("button", { name: /Figma → 代码/ }).click();
    await start();
    await expect(page.locator(".topbar")).toContainText("prod-current");
    await expect(page.locator(".topbar")).toContainText("已完成");
  } finally {
    release();
  }
  await (await previous).finished();
  await page.waitForLoadState("networkidle");
  expect(starts).toBe(2);
  expect(subscriptions).toEqual(["prod-current"]);
});
