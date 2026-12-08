import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSopHtml } from '../src/services/sopGenerator.js';

const parsed = { roles: [], events: [], activities: [], gateways: [], sequence_flows: [] };

test('SOP document control shows the approved version, approver and date', () => {
  const html = buildSopHtml({ parsed, processName: 'P', lang: 'en', docControl: { version: 'v2.0', approver: 'Mette <H>', effectiveDate: '2026-12-08' } });
  assert.match(html, /<td class="editable">v2\.0<\/td>/);
  assert.match(html, /<td class="editable">Mette &lt;H&gt;<\/td>/);
  assert.match(html, /<td class="editable">2026-12-08<\/td>/);
});

test('without an approval the SOP says draft and leaves the approver open', () => {
  const html = buildSopHtml({ parsed, processName: 'P', lang: 'en' });
  assert.match(html, /<td class="editable">Draft — not approved<\/td>/);
  assert.doesNotMatch(html, /<td class="editable">v1\.0<\/td>/);
});

test('Danish draft wording', () => {
  assert.match(buildSopHtml({ parsed, processName: 'P', lang: 'da' }), /Udkast — ikke godkendt/);
});
