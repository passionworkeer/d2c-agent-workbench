import { useEffect, useState, type ComponentType } from "react";

type PanelName = "ProductionWorkbench" | "PuckCanvas";
class VersionMismatch extends Error {}

// Browsers cache a failed import by URL for the lifetime of the document.
// The happy path uses Vite's regular import. Only retries need the manifest.
async function retryImport(name: PanelName, attempt: number) {
  const base = new URL(import.meta.env.BASE_URL, document.baseURI);
  if (base.origin !== location.origin) throw new Error("模块地址无效");
  const source = `src/components/${name}.tsx`;
  let file = source;
  if (import.meta.env.PROD) {
    const response = await fetch(new URL("bundle-manifest.json", base), { cache: "no-cache" });
    if (!response.ok) throw new Error("无法读取模块清单");
    const manifest = await response.json() as Record<string, { file: string; isDynamicEntry?: boolean }>;
    const entry = manifest[source];
    // A new deployment can replace the manifest while this page is open.
    // Never mix React runtimes or import an arbitrary manifest URL.
    const main = manifest["index.html"];
    if (!main || new URL(main.file, base).href !== import.meta.url ||
        !entry?.isDynamicEntry || !new RegExp(`^assets/${name}-[\\w-]+\\.js$`).test(entry.file)) {
      throw new VersionMismatch();
    }
    file = entry.file;
  }
  const url = new URL(file, base);
  url.searchParams.set("retry", String(attempt));
  return import(/* @vite-ignore */ url.href);
}

export function deferredPanel<Name extends PanelName, Props extends object>(
  name: Name,
  title: string,
  load: () => Promise<Record<Name, ComponentType<Props>>>,
) {
  type View = ComponentType<Props>;
  let ready: View | undefined;
  let pending: Promise<View> | undefined;
  let attempt = 0;
  async function resolveView(): Promise<View> {
    const modules = await (attempt === 0 ? load() : retryImport(name, attempt));
    const view = modules[name] as View;
    if (!view) throw new Error("模块加载失败");
    ready = view;
    return view;
  }

  return function DeferredPanel(props: Props) {
    const [View, setView] = useState<View | "loading" | "failed" | "outdated">(() => ready ?? "loading");
    useEffect(() => {
      if (View !== "loading") return;
      let active = true;
      // A late import may warm the cache but must not mount a previous tab.
      pending ??= resolveView().catch((error) => {
        pending = undefined;
        attempt++;
        throw error;
      });
      pending.then(
        (component) => { if (active) setView(() => component); },
        (error) => { if (active) setView(error instanceof VersionMismatch ? "outdated" : "failed"); },
      );
      return () => { active = false; };
    }, [View]);
    if (View === "loading") return <div role="status" className="panel-loading">正在加载{title}…</div>;
    if (View === "failed" || View === "outdated") {
      return (
        <div role="alert" className="panel-loading">
          {View === "outdated"
            ? "模块与当前页面版本不符。请先保留编辑内容，再刷新页面。"
            : `${title}加载失败，请检查网络后重试。`}
          <button className="button secondary" onClick={() => setView("loading")}>重新加载{title}</button>
        </div>
      );
    }
    return <View {...props} />;
  };
}
