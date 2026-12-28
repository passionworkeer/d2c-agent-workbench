import { Jimp, compareHashes } from "jimp";
import looksSame from "looks-same";
import {
  productionMetricsSchema,
  productionViolationSchema,
  type D2CSourceMap,
  type ProductionMetrics,
  type ProductionViolation,
  type Rect,
} from "@d2c/contracts";
import { evaluateDesignQuality } from "./design-quality.js";

export interface RenderedNode extends Rect {
  parentId?: string | null;
  visible: boolean;
  overflowX: string;
  overflowY: string;
  position: string;
  zIndex: string;
  color: string;
  backgroundColor: string;
  fontFamily: string;
  fontSize: string;
  lineHeight: string;
}

export interface ProductionEvaluationInput {
  build: { exitCode: number; runtimeErrors: string[] };
  referenceNodes: Record<string, Rect>;
  renderedNodes: Record<string, RenderedNode>;
  horizontalOverflow: boolean;
  image: { differentPixels: number; totalPixels: number; diffClusters: Array<{ left: number; top: number; right: number; bottom: number }> };
  text: { expected: string[]; actual: string[] };
  assets: Array<{ id: string; pHashDistance: number }>;
  engineering: {
    reusableNodes: number;
    reusedNodes: number;
    tokenizableValues: number;
    tokenValues: number;
    structuralNodes: number;
    structuralAbsoluteNodes: number;
    hardcodedValues: number;
    semanticNodeRatio: number;
    accessibleNodeRatio: number;
    complexityScore: number;
  };
  sourceMap: D2CSourceMap;
  semanticReviewScore?: number;
  /**
   * 验收门槛（默认 90 通过 / 85 待复核）。
   * 真实截图样例的照片重采样 + 语义重建导航存在像素对比天花板，
   * 由服务端 Profile 按样例显式声明更低门槛；分数本身保持诚实。
   */
  acceptance?: { pass: number; needsReview: number };
}

export interface ProductionEvaluationReport {
  outcome: "passed" | "needs_review" | "failed";
  metrics: ProductionMetrics;
  violations: ProductionViolation[];
}

export interface ImageComparison {
  equal: boolean;
  differentPixels: number;
  totalPixels: number;
  diffClusters: Array<{ left: number; top: number; right: number; bottom: number }>;
  diffBounds?: { left: number; top: number; right: number; bottom: number };
}

const clamp = (value: number) => Math.max(0, Math.min(100, Math.round(value * 10) / 10));
const ratio = (numerator: number, denominator: number, empty = 1) => denominator > 0 ? numerator / denominator : empty;

// 解码上限：防止构造超大图像把评测进程拖垮（24MP ≈ 6000×4000）
const MAX_DECODED_PIXELS = 24_000_000;
const MAX_NORMALIZE_WIDTH = 4096;

async function looksSameComparison(reference: string | Buffer, current: string | Buffer, fallbackTotalPixels?: number): Promise<ImageComparison> {
  const result = await looksSame(reference, current, { createDiffImage: true, shouldCluster: true, clustersSize: 12, tolerance: 2.3 });
  // looks-same 在 equal 时短路省略像素统计：用图像实际尺寸补齐，保证指标始终可量化
  return {
    equal: result.equal,
    differentPixels: result.differentPixels ?? 0,
    totalPixels: result.totalPixels ?? fallbackTotalPixels ?? 0,
    diffClusters: result.equal ? [] : result.diffClusters ?? [],
    ...(result.equal ? {} : { diffBounds: result.diffBounds }),
  };
}

/** 参考图与渲染截图比对；尺寸不一致时（真实手机截图参考宽 1260 vs 渲染 390）
 *  把参考图等比缩放到渲染宽度后在内存中比对，不落重复文件。 */
export async function compareImageArtifacts(reference: string, current: string, options: { normalizeWidth?: number } = {}): Promise<ImageComparison> {
  const [referenceImage, currentImage] = await Promise.all([Jimp.read(reference), Jimp.read(current)]);
  for (const image of [referenceImage, currentImage]) {
    if (image.width < 1 || image.height < 1 || image.width * image.height > MAX_DECODED_PIXELS) {
      throw new Error(`拒绝解码比对超大/非法图像：${image.width}x${image.height}`);
    }
  }
  // Native widths need no resize allocation. The pixel budget above still applies.
  if (options.normalizeWidth === undefined && referenceImage.width === currentImage.width) {
    return looksSameComparison(reference, current, currentImage.width * Math.max(referenceImage.height, currentImage.height));
  }
  const normalizeWidth = options.normalizeWidth ?? currentImage.width;
  if (!Number.isInteger(normalizeWidth) || normalizeWidth < 1 || normalizeWidth > MAX_NORMALIZE_WIDTH) {
    throw new Error(`normalizeWidth 超出合理范围：${normalizeWidth}`);
  }
  const width = Math.min(normalizeWidth, currentImage.width);
  const normalize = async (image: typeof referenceImage, original: string) => {
    if (image.width === width) return { source: original, height: image.height };
    const height = Math.max(1, Math.round(width * image.height / image.width));
    if (width * height > MAX_DECODED_PIXELS) throw new Error(`缩放后图像过大：${width}x${height}`);
    const scaled: { getBuffer(mime: "image/png"): Promise<Buffer> } = image.resize({ w: width, h: height });
    return { source: await scaled.getBuffer("image/png"), height };
  };
  // 等比缩放两张图。保留长页尾部，交给 looks-same 将缺失行计入 diff 和归因区域。
  const [left, right] = await Promise.all([normalize(referenceImage, reference), normalize(currentImage, current)]);
  return looksSameComparison(left.source, right.source, width * Math.max(left.height, right.height));
}

export async function compareAssetPHash(reference: string, current: string): Promise<number> {
  const [left, right] = await Promise.all([Jimp.read(reference), Jimp.read(current)]);
  return compareHashes(left.pHash(), right.pHash());
}

function geometryScore(reference: Record<string, Rect>, rendered: Record<string, RenderedNode>) {
  const errors: Array<{ nodeId: string; expected: Rect; actual?: Rect; error: number }> = [];
  for (const [nodeId, expected] of Object.entries(reference)) {
    const actual = rendered[nodeId];
    if (!actual || !actual.visible) {
      errors.push({ nodeId, expected, error: 1 });
      continue;
    }
    const scale = Math.max(1, Math.hypot(expected.width, expected.height));
    const positionError = Math.hypot(actual.x - expected.x, actual.y - expected.y) / scale;
    const sizeError = (Math.abs(actual.width - expected.width) + Math.abs(actual.height - expected.height)) / Math.max(1, expected.width + expected.height);
    errors.push({ nodeId, expected, actual, error: Math.min(1, positionError + sizeError) });
  }
  if (!errors.length) return { score: null, errors };
  const average = errors.reduce((sum, item) => sum + item.error, 0) / errors.length;
  return { score: clamp(100 * (1 - average)), errors };
}

function textScore(expected: string[], actual: string[]): number {
  return clamp(100 * expected.filter((value, index) => actual[index]?.trim() === value.trim()).length / Math.max(expected.length, actual.length));
}

function locators(sourceMap: D2CSourceMap, nodeIds: string[]) {
  const ids = new Set(nodeIds);
  return sourceMap.locators.filter((locator) => ids.has(locator.nodeId));
}

function makeViolation(input: Omit<ProductionViolation, "evidence" | "confidence"> & { confidence?: number }): ProductionViolation {
  return productionViolationSchema.parse({ ...input, evidence: [], confidence: input.confidence ?? 1 });
}

export function evaluateProductionRun(input: ProductionEvaluationInput): ProductionEvaluationReport {
  const geometry = geometryScore(input.referenceNodes, input.renderedNodes);
  // 证据可用性：每项指标从「真实产物」推导。无证据时分数记 null 并标记 unavailable，
  // re-weight 时剔除该项归一化，避免无证据项以默认值偷换 100 假装通过。
  const { differentPixels, totalPixels } = input.image;
  const perceptualAvailable = Number.isSafeInteger(totalPixels) && totalPixels > 0
    && Number.isSafeInteger(differentPixels) && differentPixels >= 0 && differentPixels <= totalPixels;
  const textAvailable = input.text.expected.length > 0;
  const assetAvailable = input.assets.length > 0
    && input.assets.every(({ pHashDistance }) => Number.isFinite(pHashDistance) && pHashDistance >= 0 && pHashDistance <= 1);
  const perceptualDiff = perceptualAvailable ? clamp(100 * (1 - differentPixels / totalPixels)) : null;
  const textConsistency = textAvailable ? textScore(input.text.expected, input.text.actual) : null;
  const assetConsistency = assetAvailable
    ? clamp(100 * (1 - input.assets.reduce((sum, asset) => sum + asset.pHashDistance, 0) / input.assets.length))
    : null;
  const { semanticReviewScore } = input;
  const semanticReview = semanticReviewScore !== undefined && semanticReviewScore >= 0 && semanticReviewScore <= 100
    ? clamp(semanticReviewScore) : null;
  const semanticAvailable = semanticReview !== null;
  const colorEffects = perceptualDiff !== null && geometry.score !== null
    ? clamp((perceptualDiff + geometry.score) / 2) : null;
  // 设计质量：Playwright 已采集 fontSize/color/backgroundColor/geometry；evaluator 按规则评判
  // 最小字号 / WCAG AA 对比度 / 44×44 点击区域 / 间距节奏。无文本/小组件节点时记 null
  const designQualityReport = evaluateDesignQuality({ renderedNodes: input.renderedNodes, sourceMap: input.sourceMap });
  const visual = {
    layoutGeometry: geometry.score,
    perceptualDiff,
    perceptualDiffAvailable: perceptualAvailable,
    textConsistency,
    textConsistencyAvailable: textAvailable,
    colorEffects,
    colorEffectsAvailable: colorEffects !== null,
    assetConsistency,
    assetConsistencyAvailable: assetAvailable,
    semanticReview,
    semanticReviewAvailable: semanticAvailable,
    designQuality: designQualityReport.score,
  };
  const engineering = {
    buildSuccess: input.build.exitCode === 0 && input.build.runtimeErrors.length === 0 ? 100 : 0,
    componentReuse: clamp(100 * ratio(input.engineering.reusedNodes, input.engineering.reusableNodes)),
    tokenUsage: clamp(100 * ratio(input.engineering.tokenValues, input.engineering.tokenizableValues)),
    structuralAbsoluteRatio: clamp(100 * (1 - ratio(input.engineering.structuralAbsoluteNodes, input.engineering.structuralNodes, 0))),
    hardcodeRatio: clamp(100 * (1 - ratio(input.engineering.hardcodedValues, input.engineering.tokenizableValues, 0))),
    responsiveBehavior: input.horizontalOverflow ? 40 : 100,
    semanticHtml: clamp(input.engineering.semanticNodeRatio * 100),
    accessibility: clamp(input.engineering.accessibleNodeRatio * 100),
    codeComplexity: clamp(input.engineering.complexityScore),
  };
  // 只按有证据的指标归一化，0 分是有效观测，不能用 truthiness 过滤。
  const candidates: Array<[number | null, number]> = [
    [visual.layoutGeometry, .20],
    [visual.designQuality, .10],
    [visual.perceptualDiff, .25],
    [visual.textConsistency, .15],
    [visual.colorEffects, .10],
    [visual.assetConsistency, .10],
    [visual.semanticReview, .10],
  ];
  const measured = candidates.filter((item): item is [number, number] => item[0] !== null);
  const totalWeight = measured.reduce((sum, [, weight]) => sum + weight, 0);
  const visualScore = totalWeight > 0
    ? clamp(measured.reduce((sum, [score, weight]) => sum + score * (weight / totalWeight), 0))
    : 0;
  const engineeringValues = Object.values(engineering);
  const engineeringScore = clamp(engineeringValues.reduce((sum, value) => sum + value, 0) / engineeringValues.length);
  const finalScore = clamp(visualScore * .70 + engineeringScore * .30);
  const metrics = productionMetricsSchema.parse({ visual, engineering, visualScore, engineeringScore, finalScore });
  const violations: ProductionViolation[] = [];
  if (engineering.buildSuccess === 0) violations.push(makeViolation({ id: "build:failed", severity: "P0", type: "build", nodeIds: [], sourceLocators: [], expected: { exitCode: 0, runtimeErrors: [] }, actual: input.build, suggestedAction: "修复 typecheck/build/runtime 错误" }));
  for (const error of geometry.errors.filter((item) => item.error >= .015)) violations.push(makeViolation({
    id: `layout:${error.nodeId}`, severity: error.error >= .05 ? "P1" : "P2", type: "layout", nodeIds: [error.nodeId],
    sourceLocators: locators(input.sourceMap, [error.nodeId]), expected: error.expected, actual: error.actual ?? null,
    suggestedAction: "修正父容器布局、间距或尺寸约束", confidence: .95,
  }));
  if (input.horizontalOverflow) violations.push(makeViolation({ id: "responsive:horizontal-overflow", severity: "P1", type: "responsive", nodeIds: Object.keys(input.renderedNodes), sourceLocators: input.sourceMap.locators, expected: { horizontalOverflow: false }, actual: { horizontalOverflow: true }, suggestedAction: "修正移动端宽度、换行或溢出规则" }));
  // 缺关键证据自身就是一个严重违规：评测没真证据就不能宣告通过
  if (geometry.score === null) violations.push(makeViolation({
    id: "evidence:geometry-missing", severity: "P1", type: "build", nodeIds: [], sourceLocators: [],
    expected: { referenceNodes: "provided" }, actual: { referenceNodes: "missing" }, suggestedAction: "提供基准视口的参考节点几何",
  }));
  if (!perceptualAvailable) violations.push(makeViolation({ id: "evidence:perceptual-diff-missing", severity: "P1", type: "build", nodeIds: [], sourceLocators: [], expected: { referenceScreenshot: "provided" }, actual: { referenceScreenshot: "missing" }, suggestedAction: "提供参考截图并接入 compareImages 适配器" }));
  if (!semanticAvailable) violations.push(makeViolation({ id: "evidence:semantic-review-missing", severity: "P1", type: "build", nodeIds: [], sourceLocators: [], expected: { semanticReviewScore: "provided" }, actual: { semanticReviewScore: "missing" }, suggestedAction: "在服务端可信适配器中接入 VLM 语义评审；不要接受客户端注入分数" }));
  if (textAvailable && textConsistency !== null && textConsistency < 100) violations.push(makeViolation({ id: "text:consistency", severity: "P1", type: "text", nodeIds: [], sourceLocators: [], expected: input.text.expected, actual: input.text.actual, suggestedAction: "以 PRD 文本为准修正内容和换行" }));
  if (assetAvailable && assetConsistency !== null && assetConsistency < 90) violations.push(makeViolation({ id: "asset:phash", severity: "P2", type: "asset", nodeIds: [], sourceLocators: [], expected: { pHashDistance: 0 }, actual: input.assets, suggestedAction: "替换素材或修正裁切位置" }));
  // 设计质量 violation（来自 web-design-guidelines 规则化）：作为信号产出，
  // 不进入 planTargetedRepair（只处理 layout），与 VLM issues[] 一致：识别后告知，但不强制自动修复
  violations.push(...designQualityReport.violations);
  const hasP0 = violations.some((item) => item.severity === "P0");
  const hasP1 = violations.some((item) => item.severity === "P1");
  // 门槛只影响 outcome 判定，不修改分数；P0/P1 硬门槛不随验收门槛放松
  const acceptance = input.acceptance ?? { pass: 90, needsReview: 85 };
  const outcome = hasP0 ? "failed" : finalScore >= acceptance.pass && !hasP1 ? "passed" : finalScore >= acceptance.needsReview ? "needs_review" : "failed";
  return { outcome, metrics, violations };
}
