// Sign-off and version history of the AS-IS (B12). Pure helpers, no React, no network.
//
// The owner submits a frozen copy (snapshot) of the AS-IS to a named approver.
// The backend stores it with a checksum; this file builds the snapshot, compares
// the current AS-IS with the last approved one, and reads the history.

export const SIGNOFF_PARAM = 'signoff';
const STORAGE_KEY = 'ailean.pendingSignoff';

const norm = s => (s || '').trim().toLowerCase();

/** What gets signed off: the AS-IS description, diagram and RACI. */
export function buildSnapshot({ processName, description, parsed, xml, raci } = {}) {
  return {
    processName: (processName || '').trim(),
    description: description || null,
    parsed: parsed || null,
    xml: xml || '',
    raci: raci || {},
  };
}

/** The TO-BE has no written description; its steps are the diagram's tasks with their role. */
export function stepsFromParsed(parsed) {
  const roles = new Map((parsed?.roles || []).map(r => [r.id, r.name]));
  return (parsed?.activities || []).map(a => ({ name: a.name, performer: roles.get(a.performer) || '' }));
}

const stable = v => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().map(k => [k, x[k]])) : x));

/** What changed between the approved AS-IS and the current one, in words a reviewer reads. */
export function diffSnapshots(before, after) {
  const a = before?.description?.steps || [];
  const b = after?.description?.steps || [];
  const byName = list => new Map(list.map(s => [norm(s.name), s]));
  const A = byName(a);
  const B = byName(b);
  const added = b.filter(s => !A.has(norm(s.name))).map(s => s.name);
  const removed = a.filter(s => !B.has(norm(s.name))).map(s => s.name);
  const performerChanged = b
    .filter(s => A.has(norm(s.name)) && norm(A.get(norm(s.name)).performer) !== norm(s.performer))
    .map(s => ({ step: s.name, from: A.get(norm(s.name)).performer || '', to: s.performer || '' }));
  const strip = d => ({ ...(d || {}), steps: (d?.steps || []).map(s => ({ ...s })) });
  const textChanged = !added.length && !removed.length && !performerChanged.length
    && stable(strip(before?.description)) !== stable(strip(after?.description));
  return {
    added, removed, performerChanged, textChanged,
    diagramChanged: (before?.xml || '') !== (after?.xml || ''),
    raciChanged: stable(before?.raci || {}) !== stable(after?.raci || {}),
  };
}

export function hasChanges(d) {
  return !!d && (d.added.length > 0 || d.removed.length > 0 || d.performerChanged.length > 0
    || d.textChanged || d.diagramChanged || d.raciChanged);
}

const newest = list => [...list].sort((x, y) => new Date(y.submittedAt) - new Date(x.submittedAt))[0] || null;

const ofVariant = (versions, variant) => versions.filter(v => (v.variant || 'as-is') === variant);

/** Latest approved version, the open request, and the latest rejection, for AS-IS or TO-BE. */
export function signoffState(versions = [], variant = 'as-is') {
  const mine = ofVariant(versions, variant);
  const of = status => newest(mine.filter(v => v.status === status));
  return { approved: of('approved'), pending: of('pending'), lastRejected: of('rejected') };
}

/** The working copy after version 1.0 is 1.1; before any approval it is 0.1. */
export function draftLabel(approved) {
  const major = approved ? parseInt(approved.version, 10) || 0 : 0;
  return `${major}.1`;
}

/** Version, approver and effective date for the SOP's document control. */
export function docControl(versions = [], variant = 'as-is') {
  const { approved } = signoffState(versions, variant);
  if (!approved?.decidedAt) return null;
  return {
    version: `v${approved.version}`,
    approver: approved.decidedBy?.name || approved.decidedBy?.email || '',
    effectiveDate: String(approved.decidedAt).slice(0, 10),
  };
}

// The approver's link is /?signoff=<token>. Login redirects drop the query string,
// so the token is remembered before login and taken once after.
export function readSignoffFromSearch(search) {
  return new URLSearchParams(search || '').get(SIGNOFF_PARAM) || null;
}

export function rememberSignoff(storage, token) {
  try { storage.setItem(STORAGE_KEY, token); } catch { /* private mode */ }
}

export function takePendingSignoff(storage) {
  try {
    const t = storage.getItem(STORAGE_KEY);
    storage.removeItem(STORAGE_KEY);
    return t || null;
  } catch {
    return null;
  }
}
