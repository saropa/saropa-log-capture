import * as assert from 'node:assert';
import test from 'node:test';
import { ENVELOPE_FILENAMES } from '../../../modules/diagnostics/saropa-diagnostic-envelope';

test('ENVELOPE_FILENAMES names one mirror file per suite producer', () => {
  assert.deepStrictEqual({ ...ENVELOPE_FILENAMES }, {
    'lints': 'lints.json',
    'advisor': 'advisor.json',
    'log-capture': 'log-capture.json',
    'translate': 'translate.json',
  });
});
