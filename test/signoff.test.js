import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSnapshot, diffSnapshots, hasChanges, signoffState, draftLabel, docControl,
  readSignoffFromSearch, rememberSignoff, takePendingSignoff,
} from '../src/lib/signoff.js';

const desc = { overview: 'o', steps: [{ name: 'Check PO', performer: 'AP' }, { name: 'Approve', performer: 'Manager' }] };

test('snapshot keeps the AS-IS and drops UI-only fields', () => {
  const s = buildSnapshot({ processName: ' Invoice ', description: desc, parsed: { activities: [] }, xml: '<x/>', raci: { a: 'R' } });
  assert.deepEqual(s, { processName: 'Invoice', description: desc, parsed: { activities: [] }, xml: '<x/>', raci: { a: 'R' } });
  assert.deepEqual(buildSnapshot({}), { processName: '', description: null, parsed: null, xml: '', raci: {} });
});

test('diff lists added and removed steps and performer changes', () => {
  const next = { ...buildSnapshot({ description: desc }), description: { steps: [{ name: 'check po', performer: 'Clerk' }, { name: 'Pay', performer: 'AP' }] } };
  const d = diffSnapshots(buildSnapshot({ description: desc }), next);
  assert.deepEqual(d.added, ['Pay']);
  assert.deepEqual(d.removed, ['Approve']);
  assert.deepEqual(d.performerChanged, [{ step: 'check po', from: 'AP', to: 'Clerk' }]);
  assert.equal(hasChanges(d), true);
});

test('diff notices diagram and RACI changes, and nothing when equal', () => {
  const a = buildSnapshot({ description: desc, xml: '<a/>', raci: { x: 'R' } });
  assert.equal(hasChanges(diffSnapshots(a, structuredClone(a))), false);
  assert.equal(diffSnapshots(a, { ...a, xml: '<b/>' }).diagramChanged, true);
  assert.equal(diffSnapshots(a, { ...a, raci: { x: 'A' } }).raciChanged, true);
  assert.equal(diffSnapshots(a, { ...a, description: { ...desc, overview: 'changed' } }).textChanged, true);
});

test('state picks the latest approved and the open request', () => {
  const vs = [
    { id: '4', status: 'pending', version: '2.0', submittedAt: '2026-12-04' },
    { id: '3', status: 'rejected', version: '2.0', submittedAt: '2026-12-03' },
    { id: '2', status: 'approved', version: '1.0', submittedAt: '2026-12-02' },
    { id: '1', status: 'withdrawn', version: '1.0', submittedAt: '2026-12-01' },
  ];
  const s = signoffState(vs);
  assert.equal(s.approved.id, '2');
  assert.equal(s.pending.id, '4');
  assert.equal(s.lastRejected.id, '3');
  assert.deepEqual(signoffState([]), { approved: null, pending: null, lastRejected: null });
});

test('draft label follows the last approved version', () => {
  assert.equal(draftLabel(null), '0.1');
  assert.equal(draftLabel({ version: '1.0' }), '1.1');
  assert.equal(draftLabel({ version: '3.0' }), '3.1');
});

test('SOP document control comes from the latest approved version', () => {
  const vs = [{ status: 'approved', version: '2.0', decidedBy: { name: 'Mette Hansen', email: 'm@f.dk' }, decidedAt: '2026-12-08T09:30:00Z' }];
  assert.deepEqual(docControl(vs), { version: 'v2.0', approver: 'Mette Hansen', effectiveDate: '2026-12-08' });
  assert.deepEqual(docControl([{ status: 'approved', version: '1.0', decidedBy: { name: null, email: 'm@f.dk' }, decidedAt: '2026-12-01T00:00:00Z' }]).approver, 'm@f.dk');
  assert.equal(docControl([]), null);
  assert.equal(docControl([{ status: 'pending', version: '1.0' }]), null);
});

test('sign-off link survives the login redirect', () => {
  const store = new Map();
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
  assert.equal(readSignoffFromSearch('?signoff=abc&x=1'), 'abc');
  assert.equal(readSignoffFromSearch('?round=abc'), null);
  rememberSignoff(storage, 'abc');
  assert.equal(takePendingSignoff(storage), 'abc');
  assert.equal(takePendingSignoff(storage), null);
});

import { stepsFromParsed } from '../src/lib/signoff.js';

test('state and SOP document control are per variant', () => {
  const vs = [
    { id: 'a', variant: 'as-is', status: 'approved', version: '1.0', submittedAt: '2026-12-01', decidedAt: '2026-12-02T00:00:00Z', decidedBy: { name: 'A' } },
    { id: 'b', variant: 'to-be', status: 'pending', version: '1.0', submittedAt: '2026-12-03' },
    { id: 'c', status: 'approved', version: '2.0', submittedAt: '2026-12-04', decidedAt: '2026-12-05T00:00:00Z', decidedBy: { name: 'Old' } },
  ];
  assert.equal(signoffState(vs, 'as-is').approved.id, 'c', 'rows without a variant are AS-IS');
  assert.equal(signoffState(vs, 'to-be').approved, null);
  assert.equal(signoffState(vs, 'to-be').pending.id, 'b');
  assert.equal(docControl(vs, 'to-be'), null);
  assert.equal(docControl(vs, 'as-is').version, 'v2.0');
});

test('TO-BE steps come from the diagram, with the role name as performer', () => {
  const parsed = {
    roles: [{ id: 'role_1', name: 'AP clerk' }],
    activities: [{ id: 'act_1', name: 'Match invoice', performer: 'role_1' }, { id: 'act_2', name: 'Pay', performer: null }],
  };
  assert.deepEqual(stepsFromParsed(parsed), [{ name: 'Match invoice', performer: 'AP clerk' }, { name: 'Pay', performer: '' }]);
  assert.deepEqual(stepsFromParsed(null), []);
});
