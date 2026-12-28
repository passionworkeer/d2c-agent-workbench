import { useState } from "react";
import { Puck, type Config, type Data } from "@measured/puck";
import puckStyles from "@measured/puck/puck.css?inline";
import type { SpecEditOp } from "@d2c/contracts";
import type { PrototypeEditorProps, PuckAdapterConfig, PuckAdapterData } from "./PrototypeEditor";

interface CanvasProps {
  config: PuckAdapterConfig;
  formData: PuckAdapterData;
  onEdit: PrototypeEditorProps["onEdit"];
}

type Conflict = { nodeId: string; name: string; form: string; canvas: string };

export function PuckCanvas({ config, formData, onEdit }: CanvasProps) {
  // Mount with the latest text, including changes made while this chunk loaded.
  const [data, setData] = useState(formData);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const conflict = conflicts[0];
  function resolveConflict(useCanvas: boolean) {
    if (useCanvas && conflict) {
      onEdit([{ kind: "set-content", nodeId: conflict.nodeId, text: conflict.canvas }]);
    }
    setConflicts((items) => items.slice(1));
  }
  return (
    <div className="prototype-canvas" data-testid="prototype-puck">
      {/* Keep the stylesheet in the same retryable request as the editor. */}
      <style>{puckStyles}</style>
      {conflict && (
        <dialog className="prototype-conflict" aria-label="选择要保留的文案"
          ref={(dialog) => { if (dialog && !dialog.open) dialog.showModal(); }}
          onCancel={() => setConflicts([])}>
          <h3>“{conflict.name}”在表单和画布中都有改动</h3>
          <p><strong>表单</strong> {conflict.form || "（空）"}</p>
          <p><strong>画布</strong> {conflict.canvas || "（空）"}</p>
          <div className="prototype-panel-actions">
            <button className="button primary" onClick={() => resolveConflict(false)}>保留表单文案</button>
            <button className="button secondary" onClick={() => resolveConflict(true)}>采用画布文案</button>
          </div>
        </dialog>
      )}
      <Puck
        config={config as unknown as Config}
        data={data as unknown as Data}
        onPublish={(published) => {
          const next = published as unknown as PuckAdapterData;
          const previous = new Map(data.content.map(({ props }) => [props.nodeId, props.text]));
          const form = new Map(formData.content.map(({ props }) => [props.nodeId, props]));
          const ops: SpecEditOp[] = [];
          const conflicts: Conflict[] = [];
          for (const { props } of next.content) {
            const { nodeId, text } = props;
            const original = previous.get(nodeId);
            const latest = form.get(nodeId);
            if (text === undefined || text === original || latest?.text === undefined || text === latest.text) continue;
            if (latest.text !== original) {
              conflicts.push({ nodeId, name: latest.name, form: latest.text, canvas: text });
            } else {
              ops.push({ kind: "set-content", nodeId, text });
            }
          }
          setData(next);
          setConflicts(conflicts);
          if (ops.length) onEdit(ops);
        }}
      />
    </div>
  );
}
