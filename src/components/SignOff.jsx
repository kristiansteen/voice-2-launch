import { useEffect, useMemo, useState } from 'react';
import {
  listVersions, getVersion, submitSignoff, withdrawSignoff, remindSignoff,
} from '../services/signoffService.js';
import { signoffState, diffSnapshots, hasChanges, draftLabel } from '../lib/signoff.js';
import SnapshotView from './SnapshotView.jsx';

// Sign-off of the AS-IS or TO-BE in Map (B12): status, submit to the business process
// owner, what changed since the last approved version, and the history.

const fill = (s, vars) => Object.entries(vars).reduce((acc, [k, v]) => acc.replaceAll(`{${k}}`, v ?? ''), s);
const fmtDate = (d, lang) => (d ? new Date(d).toLocaleDateString(lang === 'da' ? 'da-DK' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const who = v => v?.decidedBy?.name || v?.decidedBy?.email || '';

const STATUS_STYLE = {
  pending: 'text-signal-700 border-signal-200 bg-signal-50',
  approved: 'text-white border-ink bg-ink',
  rejected: 'text-ink border-ink',
  withdrawn: 'text-mid border-line',
};

function errorText(err, t) {
  const code = err?.data?.error || '';
  if (code === 'self_approval') return t.soErrSelf;
  if (/approver email/.test(code)) return t.soErrEmail;
  if (/no steps or diagram/.test(code)) return t.soErrEmpty;
  return t.soErrGeneric;
}

export default function SignOff({ token, flowId, variant = 'as-is', snapshot, lang, t, onVersions, ownerName = '', ownerEmail = '', onOwnerEmail }) {
  const label = variant === 'to-be' ? 'TO-BE' : 'AS-IS';
  const [versions, setVersions] = useState(null);
  const [approvedSnap, setApprovedSnap] = useState(null);
  const [form, setForm] = useState(false);
  const [email, setEmail] = useState(ownerEmail || '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(null);
  const [message, setMessage] = useState(null);
  const [showHistory, setShowHistory] = useState(false);
  const [opened, setOpened] = useState(null); // a version with its snapshot

  async function load() {
    try {
      const list = await listVersions(token, flowId);
      setVersions(list);
      onVersions?.(list);
      const { approved } = signoffState(list, variant);
      setApprovedSnap(approved ? (await getVersion(token, approved.id)).snapshot : null);
    } catch {
      setVersions([]);
      onVersions?.([]);
    }
  }

  useEffect(() => {
    setVersions(null); setApprovedSnap(null); setForm(false); setMessage(null); setOpened(null);
    if (token && flowId) load();
  }, [token, flowId, variant]); // eslint-disable-line react-hooks/exhaustive-deps

  const state = useMemo(() => signoffState(versions || [], variant), [versions, variant]);
  const mine = useMemo(() => (versions || []).filter(v => (v.variant || 'as-is') === variant), [versions, variant]);
  const diff = useMemo(() => (approvedSnap ? diffSnapshots(approvedSnap, snapshot) : null), [approvedSnap, snapshot]);
  const changed = hasChanges(diff);

  if (!token || !flowId) return null;
  if (versions === null) return null;

  const { approved, pending, lastRejected } = state;
  const nextV = `${(approved ? parseInt(approved.version, 10) : 0) + 1}.0`;
  const rejectedIsLatest = lastRejected && !pending && (!approved || new Date(lastRejected.submittedAt) > new Date(approved.submittedAt));

  async function send() {
    setBusy('send'); setMessage(null);
    try {
      await submitSignoff(token, flowId, { approverEmail: email, note, snapshot, lang, variant });
      if (email.trim().toLowerCase() !== (ownerEmail || '').trim().toLowerCase()) onOwnerEmail?.(email.trim());
      setForm(false); setNote('');
      await load();
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err, t) });
    } finally { setBusy(null); }
  }

  async function act(kind) {
    setBusy(kind); setMessage(null);
    try {
      if (kind === 'withdraw') await withdrawSignoff(token, pending.id);
      if (kind === 'remind') { await remindSignoff(token, pending.id); setMessage({ kind: 'ok', text: t.soReminded }); }
      await load();
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err, t) });
    } finally { setBusy(null); }
  }

  async function open(v) {
    try { setOpened(await getVersion(token, v.id)); } catch { setMessage({ kind: 'error', text: t.soErrGeneric }); }
  }

  const btn = 'text-[13px] px-3 py-1 rounded-full border border-ink text-ink hover:bg-ink hover:text-paper disabled:opacity-40 transition-colors';
  const canSubmit = !pending && (!approved || changed);

  return (
    <div data-testid="signoff" className="border border-line rounded-lg p-3.5 bg-white">
      <div className="flex items-center justify-between gap-3">
        <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">{fill(t.soTitle, { variant: label })}</label>
        {mine.length > 0 && (
          <button onClick={() => setShowHistory(h => !h)} className="text-[12px] text-mid hover:text-ink underline underline-offset-2">
            {showHistory ? t.soHideHistory : `${t.soHistory} (${mine.length})`}
          </button>
        )}
      </div>

      <div className="mt-2 text-sm text-ink space-y-2">
        {!approved && !pending && !rejectedIsLatest && (
          <>
            <p>{t.soNone}</p>
            <p className="text-[13px] text-mid">{fill(t.soNoneHint, { variant: label })}</p>
            {ownerName && <p className="text-[13px] text-mid">{fill(t.soOwnerIs, { name: ownerName })}</p>}
          </>
        )}

        {approved && !changed && !pending && (
          <p className="flex items-center gap-2">
            <span aria-hidden="true" className="w-2.5 h-2.5 rounded-full bg-ink" />
            {fill(t.soApproved, { v: approved.version, who: who(approved), date: fmtDate(approved.decidedAt, lang) })}
          </p>
        )}

        {approved && changed && (
          <div>
            <p>{fill(t.soChanged, { v: approved.version, draft: draftLabel(approved) })}</p>
            <ul className="mt-1 text-[13px] text-mid list-disc pl-5 space-y-0.5">
              {diff.added.length > 0 && <li>{t.soAdded}: {diff.added.join(', ')}</li>}
              {diff.removed.length > 0 && <li>{t.soRemoved}: {diff.removed.join(', ')}</li>}
              {diff.performerChanged.map((p, i) => <li key={i}>{t.soPerformer}: {p.step} ({p.from || '—'} → {p.to || '—'})</li>)}
              {diff.textChanged && <li>{t.soText}</li>}
              {diff.diagramChanged && <li>{t.soDiagram}</li>}
              {diff.raciChanged && <li>{t.soRaci}</li>}
            </ul>
          </div>
        )}

        {rejectedIsLatest && (
          <div>
            <p>{fill(t.soRejected, { who: who(lastRejected), v: lastRejected.version, date: fmtDate(lastRejected.decidedAt, lang) })}</p>
            <p className="mt-1 px-3 py-2 border-l-2 border-signal bg-paper text-[13px] whitespace-pre-line">{lastRejected.decisionComment}</p>
          </div>
        )}

        {pending && (
          <div>
            <p className="flex items-center gap-2">
              <span aria-hidden="true" className="w-2.5 h-2.5 rounded-full bg-signal" />
              {fill(t.soPending, { email: pending.approverEmail, v: pending.version, date: fmtDate(pending.lastSentAt, lang) })}
            </p>
            <div className="mt-2 flex gap-2">
              <button className={btn} disabled={!pending.canRemind || !!busy} onClick={() => act('remind')}>{t.soRemind}</button>
              <button className="text-[13px] px-3 py-1 text-mid hover:text-ink disabled:opacity-40" disabled={!!busy} onClick={() => act('withdraw')}>{t.soWithdraw}</button>
            </div>
          </div>
        )}

        {canSubmit && !form && (
          <button className={btn} onClick={() => { setEmail(ownerEmail || ''); setForm(true); }}>
            {approved ? fill(t.soSubmitNew, { v: nextV }) : t.soSubmit}
          </button>
        )}

        {form && (
          <div className="space-y-2 pt-1">
            <label className="block text-[13px] text-mid">{t.soApprover}
              <input type="email" value={email} onChange={e => setEmail(e.target.value)} autoFocus
                className="mt-1 w-full text-sm border border-line rounded px-3 py-1.5 focus:outline-none focus:border-ink bg-white" />
              <span className="block text-[12px] mt-0.5">{t.soApproverHint}</span>
            </label>
            <label className="block text-[13px] text-mid">{t.soNote}
              <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} maxLength={500}
                className="mt-1 w-full text-sm border border-line rounded px-3 py-1.5 focus:outline-none focus:border-ink bg-white resize-none" />
            </label>
            <div className="flex gap-2">
              <button className="text-[13px] px-4 py-1.5 rounded-full bg-ink text-paper hover:bg-ink-hover disabled:opacity-40"
                disabled={!email.trim() || !!busy} onClick={send}>{busy === 'send' ? t.soSending : t.soSend}</button>
              <button className="text-[13px] px-3 py-1.5 text-mid hover:text-ink" onClick={() => { setForm(false); setMessage(null); }}>{t.soCancel}</button>
            </div>
          </div>
        )}

        {message && <p className={`text-[13px] ${message.kind === 'error' ? 'text-signal-700' : 'text-mid'}`}>{message.text}</p>}
      </div>

      {showHistory && (
        <ol className="mt-3 border-t border-line">
          {mine.map(v => (
            <li key={v.id} className="py-2 border-b border-line text-[13px] flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
              <span className="font-medium tabular-nums w-10">v{v.version}</span>
              <span className={`px-2 rounded-full border text-[11px] ${STATUS_STYLE[v.status] || ''}`}>{t.soStatus[v.status] || v.status}</span>
              <span className="text-mid flex-1 min-w-[12rem]">
                {v.decidedAt ? `${who(v)} · ${fmtDate(v.decidedAt, lang)}` : `${v.approverEmail} · ${fmtDate(v.submittedAt, lang)}`}
                {v.decisionComment && <span className="block text-ink">“{v.decisionComment}”</span>}
              </span>
              <button className="text-mid hover:text-ink underline underline-offset-2" onClick={() => open(v)}>{t.soOpen}</button>
            </li>
          ))}
        </ol>
      )}

      {opened && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-ink/40 flex items-center justify-center p-4" onClick={() => setOpened(null)}>
          <div className="bg-paper rounded-lg max-w-3xl w-full max-h-[85vh] overflow-y-auto p-5" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-4 mb-3">
              <div>
                <h3 className="text-lg font-medium">{opened.processName} · v{opened.version}</h3>
                <p className="text-[12px] text-mid">{fill(t.soReadOnly, { v: opened.version })} {t.soChecksum}: <span className="font-mono">{opened.checksum.slice(0, 12)}</span></p>
              </div>
              <button className="text-[13px] text-mid hover:text-ink" onClick={() => setOpened(null)}>{t.soClose}</button>
            </div>
            <SnapshotView snapshot={opened.snapshot} t={t} />
          </div>
        </div>
      )}
    </div>
  );
}
