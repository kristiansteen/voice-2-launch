import { useEffect, useRef, useState } from 'react';

// Read-only view of a signed-off AS-IS (B12): steps with performers, and the diagram.
// Used by the approver's screen and when the owner opens an older version.

function ReadOnlyDiagram({ xml }) {
  const ref = useRef(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!xml || !ref.current) return undefined;
    let viewer = null;
    let cancelled = false;
    (async () => {
      try {
        const [{ default: NavigatedViewer }, rendererMod] = await Promise.all([
          import('bpmn-js/lib/NavigatedViewer'), import('../bpmn/customRenderer.js'),
        ]);
        if (cancelled) return;
        viewer = new NavigatedViewer({ container: ref.current, additionalModules: [rendererMod.customRenderModule] });
        await viewer.importXML(xml);
        viewer.get('canvas').zoom('fit-viewport');
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => { cancelled = true; viewer?.destroy(); };
  }, [xml]);
  if (!xml || failed) return null;
  return <div ref={ref} className="h-[28rem] border border-line rounded-md bg-white" />;
}

export default function SnapshotView({ snapshot, t }) {
  const steps = snapshot?.description?.steps || [];
  return (
    <div className="space-y-4">
      {steps.length > 0 && (
        <div>
          <h4 className="text-xs font-semibold text-mid uppercase tracking-wide mb-1.5">{t.soSteps}</h4>
          <ol className="border-t border-line">
            {steps.map((s, i) => (
              <li key={i} className="flex gap-3 py-2 border-b border-line text-sm">
                <span className="w-6 text-mid tabular-nums">{i + 1}</span>
                <span className="flex-1">
                  <span className="font-medium text-ink">{s.name}</span>
                  {s.description && <span className="block text-mid text-[13px] mt-0.5">{s.description}</span>}
                </span>
                {s.performer && <span className="text-[13px] text-mid whitespace-nowrap">{s.performer}</span>}
              </li>
            ))}
          </ol>
        </div>
      )}
      {snapshot?.xml && (
        <div>
          <h4 className="text-xs font-semibold text-mid uppercase tracking-wide mb-1.5">{t.soDiagramTitle}</h4>
          <ReadOnlyDiagram xml={snapshot.xml} />
        </div>
      )}
    </div>
  );
}
