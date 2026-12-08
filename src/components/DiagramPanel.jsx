import ExportMenu from './ExportMenu.jsx';
import { buildN8nWorkflow, n8nFilename } from '../services/n8nExport.js';
import { buildCamundaXml, camundaFilename } from '../services/camundaExport.js';
import { businessCaseSummary } from '../lib/businessCase.js';
import { buildQuickPlaybook, quickPlaybookFilename } from '../services/quickPlaybook.js';
import { useState, useRef, useEffect, useMemo } from 'react';
import BpmnViewer from './BpmnViewer.jsx';
import BpmnErrorBoundary from './BpmnErrorBoundary.jsx';
import StepCurtain from './StepCurtain.jsx';
import ComparisonPanel from './ComparisonPanel.jsx';
import { useLang } from '../i18n/LangContext.jsx';
import { generateSop } from '../services/sopGenerator.js';
import { compareProcesses } from '../services/processComparison.js';
import { processTimes, formatMinutes, updateActivityMetric, updateGatewayBranch } from '../lib/processMetrics.js';
import { valueSummary, valueMapFor, applySuggestions, setValueClass } from '../lib/valueAnalysis.js';
import { suggestValueClasses } from '../services/anthropicService.js';
import { demoValueSuggestions } from '../data/demoValue.js';
import { docControl } from '../lib/signoff.js';

// Minimal valid BPMN XML for a blank blueprint canvas
const BLANK_BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL"
             xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
             xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"
             xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
             targetNamespace="http://bpmn.io/schema/bpmn"
             id="Definitions_blueprint">
  <process id="Process_blueprint" isExecutable="false" name="Blueprint">
    <startEvent id="Start_1" name="Start" />
  </process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_1">
    <bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="Process_blueprint">
      <bpmndi:BPMNShape id="Start_1_di" bpmnElement="Start_1">
        <dc:Bounds x="152" y="162" width="36" height="36" />
      </bpmndi:BPMNShape>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</definitions>`;

export default function DiagramPanel({
  raciTable = null,
  signoffVersions = [],
  renderSignoff = null,
  xml, onXmlChange, bpmnLoading, processName, parsed, toBeParsed, processDescription,
  onGetImprovements, apiKey, proxyAuth, companyLogo,
  asIsXml, toBeXml, onToBeXmlChange, toBeLoading,
  openRoundPoints = 0, onShowReview,
  asIsMetrics, onAsIsMetricsChange, toBeMetrics, onToBeMetricsChange,
  systemRepository, systemMap, onUpdateSystemMap, onAddSystem,
  businessCase = null, businessCaseInputs = {},
  videoMap, onUpdateVideoMap,
  comparisonResult, onComparisonResultChange, onUseComparisonForPlan,
  blueprintXml, onBlueprintXmlChange,
  flowId = null, isDemo = false,
}) {
  const { t, lang } = useLang();
  const viewerRef     = useRef(null);
  const toBeViewerRef = useRef(null);
  const blueprintRef  = useRef(null);

  const [activeTab, setActiveTab] = useState('asis'); // 'asis' | 'tobe' | 'blueprint'

  function handleUpdateMetric(id, changes) {
    const updater = prev => updateActivityMetric(prev, id, changes);
    if (activeTab === 'tobe') onToBeMetricsChange?.(updater);
    else onAsIsMetricsChange?.(updater);
  }

  // ── Value view (B06) ──────────────────────────────────────────────
  const [valueMode, setValueMode] = useState(false);
  const [valueLoading, setValueLoading] = useState({}); // per tab: { asis: true }
  const [valueError, setValueError] = useState(null);
  const valueTab = activeTab === 'tobe' ? 'tobe' : 'asis';
  const valueParsed = valueTab === 'tobe' ? toBeParsed : parsed;
  const valueMetrics = valueTab === 'tobe' ? toBeMetrics : asIsMetrics;
  const valueOn = valueMode && activeTab !== 'blueprint';
  const valueMap = useMemo(() => (valueOn ? valueMapFor(valueMetrics) : null), [valueOn, valueMetrics]);
  const valueLabels = useMemo(() => ({ va: t.valBand_va, nnva: t.valBand_nnva, waste: t.valBand_waste }), [t]);
  const vSummary = useMemo(() => (valueOn ? valueSummary(valueParsed, valueMetrics) : null), [valueOn, valueParsed, valueMetrics]);
  // Placeholder keys ('granted', 'demo') mean "use the proxy", never a real key
  const realKey = apiKey && apiKey !== 'granted' && apiKey !== 'demo' ? apiKey : null;
  const canAskAilean = isDemo || !!realKey || !!proxyAuth?.token;
  // A result that arrives after the user has moved to another flow is dropped
  const flowRef = useRef(flowId);
  flowRef.current = flowId;

  function handleSetValue(id, patch) {
    const setter = valueTab === 'tobe' ? onToBeMetricsChange : onAsIsMetricsChange;
    setter?.(prev => setValueClass(prev, id, patch));
  }
  async function handleSuggestValue(tab = valueTab) {
    const model = tab === 'tobe' ? toBeParsed : parsed;
    const setter = tab === 'tobe' ? onToBeMetricsChange : onAsIsMetricsChange;
    if (!model?.activities?.length || valueLoading[tab] || !canAskAilean) return;
    const ids = model.activities.map(a => a.id);
    if (isDemo) { setter?.(prev => applySuggestions(prev, demoValueSuggestions(lang), ids)); return; }
    const startFlow = flowRef.current;
    setValueLoading(l => ({ ...l, [tab]: true })); setValueError(null);
    try {
      const steps = await suggestValueClasses(model, processDescription, tab === 'tobe' ? toBeMetrics : asIsMetrics, realKey, proxyAuth, lang);
      if (!steps) throw new Error('no answer');
      if (flowRef.current !== startFlow) return;
      setter?.(prev => applySuggestions(prev, steps, ids));
    } catch {
      if (flowRef.current === startFlow) setValueError(t.valSuggestFailed);
    } finally {
      setValueLoading(l => ({ ...l, [tab]: false }));
    }
  }
  // Opening the value view on a diagram with no classes asks Ailean once per tab
  useEffect(() => {
    if (valueOn && valueParsed?.activities?.length && !Object.keys(valueMapFor(valueMetrics)).length) {
      handleSuggestValue(valueTab);
    }
  }, [valueOn, valueTab, flowId]); // eslint-disable-line react-hooks/exhaustive-deps

  function handleUpdateGatewayBranch(gatewayId, condition, changes) {
    const model = activeTab === 'tobe' ? toBeParsed : parsed;
    const updater = prev => updateGatewayBranch(prev, model, gatewayId, condition, changes);
    if (activeTab === 'tobe') onToBeMetricsChange?.(updater);
    else onAsIsMetricsChange?.(updater);
  }

  // Expected time per case for the diagram on screen (weighted by branch rates)
  const times = activeTab === 'blueprint'
    ? null
    : processTimes(activeTab === 'tobe' ? toBeParsed : parsed, activeTab === 'tobe' ? toBeMetrics : asIsMetrics);

  // Switch to TO-BE tab as soon as it's ready
  useEffect(() => { if (toBeXml) setActiveTab('tobe'); }, [toBeXml]);
  // Reset to asis when AS-IS is cleared (new session)
  useEffect(() => { if (!asIsXml) setActiveTab('asis'); }, [asIsXml]);
  // Fit viewport when switching to TO-BE or Blueprint tab
  useEffect(() => {
    if (activeTab === 'tobe' && toBeViewerRef.current) {
      setTimeout(() => toBeViewerRef.current?.fitViewport(), 150);
    }
    if (activeTab === 'blueprint' && blueprintRef.current) {
      setTimeout(() => blueprintRef.current?.fitViewport(), 150);
    }
  }, [activeTab, toBeXml, blueprintXml]);

  const [impLoading, setImpLoading] = useState(false);
  const [impError, setImpError]     = useState(null);

  async function handleGetImprovements() {
    setImpError(null);
    setImpLoading(true);
    try { await onGetImprovements(); }
    catch (err) { setImpError(err.message || 'Failed to get improvements.'); }
    finally { setImpLoading(false); }
  }

  // ── Step curtain ───────────────────────────────────────────────────
  const [curtainElement, setCurtainElement] = useState(null);

  // ── Comparison ────────────────────────────────────────────────────
  // comparisonResult itself lives in App.jsx (persisted on the flow) so it
  // survives reloads and flow switches instead of forcing a costly re-run.
  const [comparisonLoading, setComparisonLoading] = useState(false);
  const [comparisonError, setComparisonError]     = useState(null);
  const [showComparison, setShowComparison]       = useState(false);

  async function handleCompare() {
    if (!asIsXml || !blueprintXml || comparisonLoading) return;
    setComparisonError(null);
    setComparisonLoading(true);
    try {
      const result = await compareProcesses(asIsXml, blueprintXml, { apiKey, proxyAuth, lang });
      onComparisonResultChange?.(result);
      setShowComparison(true);
    } catch (err) {
      setComparisonError(err.message || 'Comparison failed');
    } finally {
      setComparisonLoading(false);
    }
  }

  // ── Blueprint upload ───────────────────────────────────────────────
  function handleBlueprintUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      const xml = ev.target.result;
      if (xml.includes('definitions') || xml.includes('process')) {
        onBlueprintXmlChange?.(xml);
      } else {
        alert('The uploaded file does not appear to be valid BPMN XML.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  }

  // ── XML preview modal ──────────────────────────────────────────────
  const [showXmlModal, setShowXmlModal] = useState(false);

  // ── SOP download ──────────────────────────────────────────────────
  const [sopLoading, setSopLoading] = useState(false);
  const [sopError, setSopError]     = useState(null);

  async function handleDownloadSop() {
    if (!parsed || sopLoading) return;
    setSopLoading(true);
    setSopError(null);
    try {
      const diagramSvg = await activeRef?.saveSVG() || null;
      const html = await generateSop({
        parsed, processDescription, processName,
        companyLogo, apiKey, proxyAuth, lang, diagramSvg,
        businessCaseLine: businessCaseSummary(businessCase, lang),
        raci: raciTable,
        docControl: docControl(signoffVersions, activeTab === 'tobe' ? 'to-be' : 'as-is'),
      });
      const blob = new Blob([html], { type: 'text/html' });
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement('a');
      a.href     = url;
      a.download = `${(processName || 'sop').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-sop.html`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error('[SOP]', err);
      setSopError(err.message || 'SOP generation failed');
    } finally {
      setSopLoading(false);
    }
  }

  // ── Amazon Quick Suite playbook (no AI call — built from the diagram) ──
  function handleDownloadQuick() {
    const variantParsed = activeTab === 'tobe' ? (toBeParsed || parsed) : parsed;
    const md = buildQuickPlaybook({
      parsed: variantParsed, processName, processDescription,
      metrics: activeTab === 'tobe' ? toBeMetrics : asIsMetrics,
      systemMap, variant: activeVariant, lang, businessCase, businessCaseInputs,
    });
    if (!md) return;
    const blob = new Blob([md], { type: 'text/markdown' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href     = url;
    a.download = quickPlaybookFilename(processName, activeVariant);
    a.click();
    URL.revokeObjectURL(url);
  }

  // ── n8n workflow (no AI call — built from the diagram) ───────────
  function handleDownloadN8n() {
    const tobe = activeTab === 'tobe';
    const wf = buildN8nWorkflow({
      parsed: tobe ? (toBeParsed || parsed) : parsed,
      metrics: tobe ? toBeMetrics : asIsMetrics,
      systemMap, processName, variant: activeVariant, lang,
    });
    if (!wf) return;
    const blob = new Blob([JSON.stringify(wf, null, 2)], { type: 'application/json' });
    const url  = URL.createObjectURL(blob);
    const el   = document.createElement('a');
    el.href     = url;
    el.download = n8nFilename(processName, activeVariant);
    el.click();
    URL.revokeObjectURL(url);
  }

  // ── Camunda 8 (no AI call — the current diagram made executable) ──
  async function handleDownloadCamunda() {
    if (!activeXml) return;
    try {
      const out = await buildCamundaXml({ xml: activeXml, systemMap });
      const blob = new Blob([out], { type: 'application/xml' });
      const url  = URL.createObjectURL(blob);
      const el   = document.createElement('a');
      el.href     = url;
      el.download = camundaFilename(processName, activeVariant);
      el.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      console.error('Camunda export failed', e);
      alert(t.exportCamundaFailed);
    }
  }

  const activeXml     = activeTab === 'tobe' ? toBeXml : activeTab === 'blueprint' ? blueprintXml : (asIsXml || xml);
  const activeRef     = activeTab === 'tobe' ? toBeViewerRef.current : activeTab === 'blueprint' ? blueprintRef.current : viewerRef.current;
  const activeVariant = activeTab === 'tobe' ? 'to-be' : activeTab === 'blueprint' ? 'blueprint' : 'as-is';

  function makeFilename() {
    const safeName = (processName || 'process').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return `${safeName}-${activeVariant}.xml`;
  }

  function handleDownload() {
    if (!activeXml) return;
    const blob = new Blob([activeXml], { type: 'application/xml' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href     = url;
    a.download = makeFilename();
    a.click();
    URL.revokeObjectURL(url);
  }

  if (bpmnLoading) {
    return (
      <div className="flex-1 flex items-center justify-center text-gray-400 text-sm gap-2">
        <span className="inline-block w-4 h-4 border-2 border-gray-300 border-t-teal-500 rounded-full animate-spin" />
        {t.generatingDiagram}
      </div>
    );
  }

  if (!xml) {
    return (
      <div className="flex-1 flex items-center justify-center text-gray-300 text-sm">
        {t.approveToGenerate}
      </div>
    );
  }

  const hasTabs = asIsXml || toBeXml || blueprintXml;

  return (
    <div className="flex flex-col h-full overflow-hidden">

      {/* ── Toolbar ─────────────────────────────────────────────────── */}
      <div className="bpmn-toolbar relative z-20 px-3 py-2 flex items-center gap-1.5 shrink-0">
        {/* Palette tools */}
        <button onMouseDown={e => { e.preventDefault(); activeRef?.activateTool('hand', e); }} className="bpmn-zoom-btn" title="Hand tool">☚</button>
        <button onMouseDown={e => { e.preventDefault(); activeRef?.activateTool('lasso', e); }} className="bpmn-zoom-btn" title="Lasso select">⬚</button>
        <button onMouseDown={e => { e.preventDefault(); activeRef?.activateTool('space', e); }} className="bpmn-zoom-btn" title="Space tool">⇔</button>
        <button onMouseDown={e => { e.preventDefault(); activeRef?.activateTool('connect', e); }} className="bpmn-zoom-btn" title="Connect">⤳</button>
        <button onMouseDown={e => { e.preventDefault(); activeRef?.activateTool('participant', e); }} className="bpmn-zoom-btn text-[10px] font-semibold" title="Add swimlane">+▭</button>
        <div className="bpmn-zoom-divider" />
        <button onMouseDown={e => { e.preventDefault(); activeRef?.activateTool('start-event', e); }} className="bpmn-zoom-btn" title="Start event">○</button>
        <button onMouseDown={e => { e.preventDefault(); activeRef?.activateTool('intermediate-event', e); }} className="bpmn-zoom-btn" title="Intermediate event">⊙</button>
        <button onMouseDown={e => { e.preventDefault(); activeRef?.activateTool('end-event', e); }} className="bpmn-zoom-btn" title="End event">●</button>
        <button onMouseDown={e => { e.preventDefault(); activeRef?.activateTool('gateway', e); }} className="bpmn-zoom-btn" title="Gateway">◇</button>
        <button onMouseDown={e => { e.preventDefault(); activeRef?.activateTool('task', e); }} className="bpmn-zoom-btn" title="Task">▭</button>
        <div className="bpmn-zoom-divider" />
        <ExportMenu
          handlers={{ bpmn: () => setShowXmlModal(true), sop: handleDownloadSop, quick: handleDownloadQuick, n8n: handleDownloadN8n, camunda: handleDownloadCamunda }}
          disabled={{ sop: !parsed || sopLoading, quick: !parsed, n8n: !parsed, camunda: !activeXml }}
          busy={sopLoading}
          error={sopError}
        />
        <div role="group" aria-label={t.valViewLabel} className="flex border border-ink rounded-full overflow-hidden text-xs font-medium shrink-0">
          <button type="button" aria-pressed={!valueMode} onClick={() => setValueMode(false)}
            className={`px-3 py-1.5 ${!valueMode ? 'bg-ink text-paper' : 'text-ink hover:bg-paper'}`}>{t.valViewFlow}</button>
          <button type="button" aria-pressed={valueMode} onClick={() => setValueMode(true)} disabled={activeTab === 'blueprint' || !valueParsed}
            className={`px-3 py-1.5 disabled:opacity-40 ${valueMode ? 'bg-signal text-ink' : 'text-ink hover:bg-paper'}`}>{t.valViewValue}</button>
        </div>
        <div className="bpmn-zoom-divider" />
        <button onClick={() => activeRef?.undo()} className="bpmn-zoom-btn" title="Undo (Ctrl+Z)">↩</button>
        <button onClick={() => activeRef?.redo()} className="bpmn-zoom-btn" title="Redo (Ctrl+Shift+Z)">↪</button>
        <div className="bpmn-zoom-divider" />
        <button onClick={() => activeRef?.zoomIn()} className="bpmn-zoom-btn">+</button>
        <button onClick={() => activeRef?.fitViewport()} className="bpmn-zoom-btn bpmn-zoom-fit">⊡</button>
        <button onClick={() => activeRef?.zoomOut()} className="bpmn-zoom-btn">−</button>
      </div>

      {/* ── Tab bar ──────────────────────────────────────────────────── */}
      {hasTabs && (
        <div className="shrink-0 flex border-b border-gray-200 bg-gray-50">
          {/* AS-IS tab */}
          {asIsXml && (
            <button
              onClick={() => setActiveTab('asis')}
              className={[
                'flex items-center gap-1.5 px-4 py-2 text-xs font-medium border-b-2 transition-colors',
                activeTab === 'asis'
                  ? 'border-gray-500 text-gray-700 bg-white'
                  : 'border-transparent text-gray-400 hover:text-gray-600',
              ].join(' ')}
            >
              <span className="text-[9px] font-bold uppercase tracking-widest bg-gray-200 text-gray-500 rounded px-1 py-0.5">AS-IS</span>
              <span className="truncate max-w-[100px]">{processName}</span>
            </button>
          )}

          {/* TO-BE tab */}
          {asIsXml && (
            <button
              onClick={() => toBeXml && setActiveTab('tobe')}
              className={[
                'flex items-center gap-1.5 px-4 py-2 text-xs font-medium border-b-2 transition-colors',
                activeTab === 'tobe'
                  ? 'border-green-500 text-green-700 bg-white'
                  : toBeXml
                    ? 'border-transparent text-gray-400 hover:text-green-600'
                    : 'border-transparent text-gray-300 cursor-default',
              ].join(' ')}
            >
              <span className="text-[9px] font-bold uppercase tracking-widest bg-green-100 text-green-600 rounded px-1 py-0.5">TO-BE</span>
              {toBeLoading ? (
                <span className="flex items-center gap-1 text-green-500">
                  <span className="inline-block w-2.5 h-2.5 border-2 border-green-300 border-t-green-600 rounded-full animate-spin" />
                  {t.generating}
                </span>
              ) : (
                <span className="truncate max-w-[100px]">{toBeXml ? `${processName} — TO-BE` : t.toBePending}</span>
              )}
            </button>
          )}

          {/* Blueprint tab */}
          <button
            onClick={() => setActiveTab('blueprint')}
            className={[
              'flex items-center gap-1.5 px-4 py-2 text-xs font-medium border-b-2 transition-colors',
              activeTab === 'blueprint'
                ? 'border-violet-500 text-violet-700 bg-white'
                : 'border-transparent text-gray-400 hover:text-violet-600',
            ].join(' ')}
          >
            <span className="text-[9px] font-bold uppercase tracking-widest bg-violet-100 text-violet-600 rounded px-1 py-0.5">BLUEPRINT</span>
            <span className="truncate max-w-[100px]">{blueprintXml ? processName : 'Add template'}</span>
          </button>

          {/* Compare buttons — whenever both AS-IS and blueprint exist */}
          {blueprintXml && asIsXml && (
            <div className="ml-auto flex items-center gap-1.5 px-3">
              {/* View results button — only when results exist */}
              {comparisonResult && !comparisonLoading && (
                <button
                  onClick={() => setShowComparison(true)}
                  className="flex items-center gap-1.5 text-xs font-semibold text-violet-700 border border-violet-300 bg-violet-50 hover:bg-violet-100 rounded-lg px-3 py-1.5 transition-colors"
                  title="View last comparison results"
                >
                  <span className="text-[10px]">📊</span>
                  {comparisonResult.compliance_score}% — View results
                </button>
              )}
              {/* Analyse / re-analyse button */}
              <button
                onClick={handleCompare}
                disabled={comparisonLoading}
                className="flex items-center gap-1.5 text-xs font-medium text-gray-600 border border-gray-200 bg-white hover:border-violet-400 hover:text-violet-700 disabled:opacity-40 disabled:cursor-not-allowed rounded-lg px-3 py-1.5 transition-colors"
                title={comparisonError || (comparisonResult ? 'Re-run the AI comparison' : 'Compare AS-IS with Blueprint using AI')}
              >
                {comparisonLoading
                  ? <><span className="inline-block w-3 h-3 border-2 border-violet-300 border-t-violet-600 rounded-full animate-spin" /> Analysing…</>
                  : comparisonError
                    ? '⚠ Retry analysis'
                    : comparisonResult
                      ? '↻ Re-analyse'
                      : '⇌ Compare with Blueprint'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* ── Diagram canvas ───────────────────────────────────────────── */}
      <div className="flex-1 overflow-hidden relative">

        {/* AS-IS viewer */}
        <div className={`absolute inset-0 ${hasTabs && activeTab !== 'asis' ? 'invisible' : ''}`}>
          <BpmnErrorBoundary>
            <BpmnViewer
              ref={viewerRef}
              xml={asIsXml || xml}
              onXmlChange={asIsXml ? undefined : onXmlChange}
              onElementDblClick={setCurtainElement}
              valueMap={valueTab === 'asis' ? valueMap : null}
              valueLabels={valueLabels}
            />
          </BpmnErrorBoundary>
        </div>

        {/* TO-BE viewer */}
        {toBeXml && (
          <div className={`absolute inset-0 ${activeTab !== 'tobe' ? 'invisible' : ''}`}>
            <BpmnErrorBoundary>
              <BpmnViewer
                ref={toBeViewerRef}
                xml={toBeXml}
                onXmlChange={onToBeXmlChange}
                onElementDblClick={setCurtainElement}
                valueMap={valueTab === 'tobe' ? valueMap : null}
                valueLabels={valueLabels}
              />
            </BpmnErrorBoundary>
          </div>
        )}

        {/* Blueprint viewer / editor */}
        {activeTab === 'blueprint' && (
          <div className="absolute inset-0">
            {blueprintXml ? (
              <BpmnErrorBoundary>
                <BpmnViewer
                  ref={blueprintRef}
                  xml={blueprintXml}
                  onXmlChange={onBlueprintXmlChange}
                  onElementDblClick={() => {}}
                />
              </BpmnErrorBoundary>
            ) : (
              <BlueprintEmpty
                onUpload={handleBlueprintUpload}
                onCreateBlank={() => onBlueprintXmlChange?.(BLANK_BPMN)}
                onPromoteAsIs={() => onBlueprintXmlChange?.(asIsXml)}
                hasAsIs={!!asIsXml}
              />
            )}
          </div>
        )}

        {/* Blueprint toolbar overlay — shown when in blueprint tab and a diagram exists */}
        {activeTab === 'blueprint' && blueprintXml && (
          <div className="absolute top-3 right-3 z-10 flex gap-2">
            {asIsXml && (
              <button
                onClick={() => { if (window.confirm('Replace the blueprint with a copy of the current AS-IS process?')) onBlueprintXmlChange?.(asIsXml); }}
                className="text-xs font-medium text-violet-700 border border-violet-300 bg-violet-50 hover:bg-violet-100 rounded-lg px-3 py-1.5 transition-colors shadow-sm"
              >
                ↑ Promote AS-IS
              </button>
            )}
            <label className="cursor-pointer text-xs font-medium text-gray-600 border border-gray-200 rounded-lg px-3 py-1.5 bg-white hover:border-violet-400 hover:text-violet-700 transition-colors shadow-sm">
              Upload XML
              <input type="file" accept=".xml,.bpmn" className="hidden" onChange={handleBlueprintUpload} />
            </label>
            <button
              onClick={() => { if (window.confirm('Clear the blueprint? This cannot be undone.')) onBlueprintXmlChange?.(null); }}
              className="text-xs font-medium text-gray-500 border border-gray-200 rounded-lg px-3 py-1.5 bg-white hover:border-red-400 hover:text-red-600 transition-colors shadow-sm"
            >
              Clear
            </button>
          </div>
        )}

        {/* Value view: shares, waste and legend */}
        {valueOn && (
          <div aria-live="polite" className="absolute bottom-3 left-3 z-10 max-w-[78%] bg-white/95 border border-line rounded-[10px] shadow-sm px-4 py-3 text-xs text-ink">
            {vSummary ? (
              <>
                <dl className="flex flex-wrap gap-x-6 gap-y-2">
                  {[
                    [vSummary.vaTouchShare != null ? `${Math.round(vSummary.vaTouchShare * 100)} %` : '—', t.valShareTouch],
                    [vSummary.vaLeadShare != null ? `${Math.round(vSummary.vaLeadShare * 100)} %` : '—', t.valShareLead],
                    [`${vSummary.wasteSteps} / ${vSummary.steps}`, t.valWasteSteps],
                    [vSummary.waitMin ? formatMinutes(vSummary.waitMin) : '—', t.valWaiting],
                  ].map(([n, label], i) => (
                    <div key={i}>
                      <dt className="text-[11px] text-mid">{label}</dt>
                      <dd className="text-xl font-medium tracking-[-0.02em] leading-tight tabular-nums">{n}</dd>
                    </div>
                  ))}
                </dl>
                {vSummary.byType.length > 0 && (
                  <p className="mt-2 text-[11px] text-mid">
                    {t.valByType} {vSummary.byType.map(r => `${t[`valWaste_${r.type}`]} ${formatMinutes(r.minutes)}`).join(' · ')}
                  </p>
                )}
              </>
            ) : (
              <p className="text-mid">{valueLoading[valueTab] ? t.valSuggesting : t.valNone}</p>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-mid">
              <span className="inline-flex items-center gap-1.5"><span className="value-band value-band--va" style={{ width: 22, height: 8 }} />{t.valLegend_va}</span>
              <span className="inline-flex items-center gap-1.5"><span className="value-band value-band--nnva" style={{ width: 22, height: 8 }} />{t.valLegend_nnva}</span>
              <span className="inline-flex items-center gap-1.5"><span className="value-band value-band--waste" style={{ width: 22, height: 8 }} />{t.valLegend_waste}</span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              {vSummary?.unconfirmed > 0 && <span className="text-[11px]">{t.valUnconfirmed.replace('{n}', vSummary.unconfirmed)}</span>}
              {vSummary?.basedOnEstimates && <span className="text-[11px] border border-dashed border-mid rounded-full px-1.5 text-mid">{t.dashEffEst}</span>}
              {canAskAilean && (
                <button type="button" onClick={() => handleSuggestValue(valueTab)} disabled={!!valueLoading[valueTab]}
                  className="text-[11px] font-medium border border-ink rounded-full px-2.5 py-1 hover:bg-ink hover:text-paper disabled:opacity-50">
                  {valueLoading[valueTab] ? t.valSuggesting : t.valSuggestAgain}
                </button>
              )}
              {valueError && <span className="text-[11px] text-red-700">{valueError}</span>}
            </div>
          </div>
        )}

        {/* Time per case for the visible diagram, with how much of it rests on estimates */}
        {times && !valueOn && (
          <div className="absolute bottom-3 left-3 z-10 max-w-[70%] bg-white/95 border border-gray-200 rounded-lg shadow-sm px-3 py-2 text-xs text-gray-600">
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <span className="text-[10px] uppercase tracking-wide font-medium text-gray-400">{t.metricsPerCase}</span>
              <span>{t.metricsTouch} <b className="text-gray-800">{formatMinutes(times.touchMin)}</b></span>
              {times.waitComplete && (
                <>
                  <span>{t.metricsWait} <b className="text-gray-800">{formatMinutes(times.waitMin)}</b></span>
                  <span>{t.metricsLead} <b className="text-gray-800">{formatMinutes(times.leadMin)}</b></span>
                  {times.flowEfficiency != null && (
                    <span>{t.metricsFlowEff} <b className="text-gray-800">{Math.round(times.flowEfficiency * 100)}%</b></span>
                  )}
                </>
              )}
            </div>
            <div className="mt-1 flex flex-wrap gap-x-3 text-[11px]">
              {times.total > 0 && (
                times.sources.estimated > 0
                  ? <span className="text-ink">{t.metricsEstimated.replace('{n}', times.sources.estimated).replace('{total}', times.total)}</span>
                  : <span className="text-green-600">{t.metricsNoEstimates.replace('{total}', times.total)}</span>
              )}
              {!times.waitComplete && <span className="text-gray-400">{t.metricsWaitMissing}</span>}
              {!times.weighted && <span className="text-gray-400">{t.metricsUnweighted}</span>}
            </div>
          </div>
        )}

        {/* AS-IS round: points the combined versions still disagree on */}
        {activeTab === 'asis' && openRoundPoints > 0 && (
          <button
            onClick={onShowReview}
            className="absolute top-3 left-3 z-10 text-xs font-medium bg-amber-50 text-ink border border-amber-300 rounded-lg px-3 py-1.5 shadow-sm hover:bg-amber-100"
          >
            ⚠ {t.roundDisChip.replace('{n}', openRoundPoints)}
          </button>
        )}

        {/* Step curtain — outside viewer containers so visibility:hidden doesn't clip it */}
        {curtainElement && (
          <StepCurtain
            element={curtainElement}
            parsed={activeTab === 'tobe' ? toBeParsed : parsed}
            processDescription={processDescription}
            metrics={activeTab === 'tobe' ? toBeMetrics : asIsMetrics}
            onUpdateMetric={handleUpdateMetric}
            onSetValue={handleSetValue}
            onUpdateGatewayBranch={handleUpdateGatewayBranch}
            onClose={() => setCurtainElement(null)}
            systemRepository={systemRepository}
            systemMap={systemMap}
            onUpdateSystemMap={onUpdateSystemMap}
            onAddSystem={onAddSystem}
            videoMap={videoMap}
            onUpdateVideoMap={onUpdateVideoMap}
          />
        )}

        {/* Comparison panel */}
        {showComparison && comparisonResult && (
          <ComparisonPanel
            result={comparisonResult}
            onClose={() => setShowComparison(false)}
            onUseAsPlanInput={() => { setShowComparison(false); onUseComparisonForPlan?.(); }}
          />
        )}
      </div>

      {/* ── XML preview modal ──────────────────────────────────────── */}
      {showXmlModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="bg-white rounded-2xl shadow-2xl w-[700px] max-h-[80vh] flex flex-col mx-4">
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-sm text-gray-800">{t.bpmnXml}</span>
                <span className={`text-[9px] font-bold uppercase tracking-widest rounded px-1.5 py-0.5 ${
                  activeVariant === 'to-be'     ? 'bg-green-100 text-green-600'   :
                  activeVariant === 'blueprint' ? 'bg-violet-100 text-violet-600' :
                  'bg-gray-200 text-gray-500'
                }`}>
                  {activeVariant}
                </span>
                <span className="text-xs text-gray-400 truncate max-w-[180px]">{processName}</span>
              </div>
              <div className="flex gap-2">
                <button onClick={handleDownload}
                  className="text-xs border border-gray-200 rounded-lg px-3 py-1.5 hover:bg-gray-50 transition-colors">
                  {t.download}
                </button>
                <button onClick={() => setShowXmlModal(false)}
                  className="text-gray-400 hover:text-gray-700 text-sm px-1">
                  ✕
                </button>
              </div>
            </div>
            <pre className="flex-1 overflow-auto p-5 text-xs text-gray-600 font-mono whitespace-pre-wrap break-all leading-relaxed bg-gray-50 rounded-b-2xl">
              {activeXml}
            </pre>
          </div>
        </div>
      )}

      {/* ── Sign-off by the process owner, AS-IS and TO-BE (B12) ───── */}
      {renderSignoff && (activeTab === 'asis' || activeTab === 'tobe') && (
        <div className="px-4 pt-3 shrink-0 max-h-[40%] overflow-y-auto border-t border-gray-100">
          {renderSignoff(activeTab === 'tobe' ? 'to-be' : 'as-is')}
        </div>
      )}

      {/* ── Get improvements footer — AS-IS only ──────────────────── */}
      {activeTab === 'asis' && (
        <div className="px-4 py-3 border-t border-gray-100 shrink-0">
          <button
            onClick={handleGetImprovements}
            disabled={!parsed || !apiKey || impLoading}
            className="w-full bg-ink text-paper text-sm font-medium py-2 rounded-full hover:bg-ink-hover disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2"
          >
            {impLoading ? (
              <>
                <span className="inline-block w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                {t.analysing}
              </>
            ) : t.getImprovements}
          </button>
          {impError && <p className="text-xs text-red-500 mt-1">{impError}</p>}
        </div>
      )}
    </div>
  );
}

function BlueprintEmpty({ onUpload, onCreateBlank, onPromoteAsIs, hasAsIs }) {
  return (
    <div className="flex flex-col items-center justify-center h-full gap-6 px-8 text-center">
      <div className="w-16 h-16 rounded-2xl bg-violet-50 border-2 border-dashed border-violet-200 flex items-center justify-center text-2xl">
        ◫
      </div>
      <div>
        <h3 className="text-base font-semibold text-gray-700 mb-1">Add a Blueprint</h3>
        <p className="text-sm text-gray-400 max-w-xs leading-relaxed">
          Upload an existing BPMN file, draw a blueprint from scratch, or promote
          the current AS-IS process as your starting template.
        </p>
      </div>
      <div className="flex flex-wrap justify-center gap-3">
        {hasAsIs && (
          <button
            onClick={onPromoteAsIs}
            className="text-sm font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-xl px-5 py-2.5 transition-colors shadow-sm"
          >
            ↑ Promote AS-IS as Blueprint
          </button>
        )}
        <label className="cursor-pointer text-sm font-medium text-violet-700 border border-violet-300 bg-violet-50 hover:bg-violet-100 rounded-xl px-5 py-2.5 transition-colors">
          Upload BPMN XML
          <input type="file" accept=".xml,.bpmn" className="hidden" onChange={onUpload} />
        </label>
        <button
          onClick={onCreateBlank}
          className="text-sm font-medium text-gray-500 border border-gray-200 bg-white hover:border-gray-400 hover:text-gray-700 rounded-xl px-5 py-2.5 transition-colors"
        >
          Draw from scratch
        </button>
      </div>
    </div>
  );
}
