import test from 'node:test';
import assert from 'node:assert/strict';
import { translations } from '../src/i18n/translations.js';
import { FTE_HOURS_PER_YEAR } from '../src/lib/businessCase.js';

const KEYS = ['ovInfoNet', 'ovInfoHours', 'ovInfoOneOff', 'ovInfoPayback'];

for (const lang of ['en', 'da']) {
  test(`${lang}: every portfolio figure has an explanation`, () => {
    for (const k of KEYS) {
      const v = translations[lang][k];
      assert.ok(v && v.calc && v.assume && v.needs, `${lang}.${k} needs calc, assume and needs`);
    }
    assert.ok(translations[lang].ovInfoLabel);
  });

  test(`${lang}: the FTE explanation uses the same hours per FTE as the calculation`, () => {
    const s = Object.values(translations[lang].ovInfoHours).join(' ');
    assert.match(s, new RegExp(FTE_HOURS_PER_YEAR.toLocaleString(lang === 'da' ? 'da-DK' : 'en-GB').replace('.', '\\.')));
  });
}
