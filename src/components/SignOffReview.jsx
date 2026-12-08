import { useEffect, useState } from 'react';
import { openReview, decideSignoff } from '../services/signoffService.js';
import SnapshotView from './SnapshotView.jsx';

// The approver's screen (B12), opened from the email link /?signoff=<token>.
// Shows the frozen AS-IS; approve, or send back with a comment.

const fill = (s, vars) => Object.entries(vars).reduce((acc, [k, v]) => acc.replaceAll(`{${k}}`, v ?? ''), s);

export default function SignOffReview({ token, reviewToken, t, onDone }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null); // { code, email }
  const [rejecting, setRejecting] = useState(false);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null); // 'approved' | 'rejected'
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    openReview(token, reviewToken)
      .then(d => { if (!cancelled) setData(d); })
      .catch(err => { if (!cancelled) setError({ code: err.data?.error || (err.status === 404 ? 'not_found' : 'generic'), email: err.data?.approverEmail }); });
    return () => { cancelled = true; };
  }, [token, reviewToken]);

  async function decide(decision) {
    setBusy(true); setFailed(false);
    try {
      await decideSignoff(token, reviewToken, { decision, comment });
      setDone(decision === 'approve' ? 'approved' : 'rejected');
    } catch {
      setFailed(true);
    } finally { setBusy(false); }
  }

  const submitter = data ? (data.submittedBy?.name || data.submittedBy?.email) : '';
  const variantLabel = data?.variant === 'to-be' ? 'TO-BE' : 'AS-IS';
  const shell = children => (
    <div className="min-h-screen bg-paper">
      <header className="border-b border-line px-6 py-4 flex items-center justify-between">
        <span className="text-sm font-semibold tracking-[0.3em]">AILEAN</span>
        <button onClick={onDone} className="text-[13px] text-mid hover:text-ink">{t.soBack}</button>
      </header>
      <main className="max-w-3xl mx-auto px-6 py-8">{children}</main>
    </div>
  );

  if (error) {
    const text = error.code === 'wrong_account' ? fill(t.soWrongAccount, { email: error.email || '' })
      : error.code === 'self_approval' ? t.soSelf
      : error.code === 'not_found' ? t.soNotFound : t.soErrGeneric;
    return shell(<><h1 className="text-2xl font-medium mb-3">{t.soReviewTitle}</h1><p className="text-ink">{text}</p></>);
  }
  if (!data) return shell(<p className="text-mid">…</p>);

  return shell(
    <>
      <p className="text-xs font-semibold text-mid uppercase tracking-wide">{t.soReviewTitle}</p>
      <h1 className="text-3xl font-medium tracking-tight mt-1">{data.processName} <span className="text-mid">{variantLabel} v{data.version}</span></h1>
      <p className="mt-3 text-ink">{fill(t.soReviewAsk, { who: submitter, name: data.processName, v: data.version, variant: variantLabel })}</p>
      {data.note && <p className="mt-3 px-3 py-2 border-l-2 border-signal bg-white text-[14px] whitespace-pre-line">{data.note}</p>}

      <div className="mt-6"><SnapshotView snapshot={data.snapshot} t={t} /></div>
      <p className="mt-3 text-[12px] text-mid">{t.soChecksum}: <span className="font-mono">{data.checksum.slice(0, 12)}</span></p>

      <div className="mt-8 border-t border-ink pt-5">
        {done ? (
          <p className="text-ink">{fill(done === 'approved' ? t.soDoneApproved : t.soDoneRejected, { v: data.version, who: submitter })}</p>
        ) : data.status !== 'pending' ? (
          <p className="text-ink">{fill(t.soAlready, { status: t.soStatus[data.status] || data.status })}</p>
        ) : (
          <div className="space-y-3">
            <p className="text-[13px] text-mid">{data.variant === 'to-be' ? t.soAttestToBe : t.soAttest}</p>
            {rejecting ? (
              <label className="block text-[13px] text-mid">{t.soRejectHint}
                <textarea value={comment} onChange={e => setComment(e.target.value)} rows={3} maxLength={1000} autoFocus
                  className="mt-1 w-full text-sm border border-line rounded px-3 py-2 focus:outline-none focus:border-ink bg-white resize-none" />
              </label>
            ) : null}
            <div className="flex flex-wrap gap-2">
              {!rejecting && (
                <button disabled={busy} onClick={() => decide('approve')}
                  className="px-5 py-2 rounded-full bg-ink text-paper text-sm font-medium hover:bg-ink-hover disabled:opacity-40">
                  {fill(t.soApprove, { v: data.version })}
                </button>
              )}
              {rejecting ? (
                <>
                  <button disabled={busy || !comment.trim()} onClick={() => decide('reject')}
                    className="px-5 py-2 rounded-full border border-ink text-ink text-sm font-medium hover:bg-ink hover:text-paper disabled:opacity-40">
                    {t.soConfirmReject}
                  </button>
                  <button onClick={() => setRejecting(false)} className="px-3 py-2 text-sm text-mid hover:text-ink">{t.soCancel}</button>
                </>
              ) : (
                <button disabled={busy} onClick={() => setRejecting(true)}
                  className="px-5 py-2 rounded-full border border-ink text-ink text-sm font-medium hover:bg-ink hover:text-paper disabled:opacity-40">
                  {t.soReject}
                </button>
              )}
            </div>
            {failed && <p className="text-[13px] text-signal-700">{t.soErrGeneric}</p>}
          </div>
        )}
      </div>
    </>,
  );
}
