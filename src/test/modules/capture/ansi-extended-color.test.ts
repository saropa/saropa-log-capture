/**
 * Tests for 256-color (`38;5;n` / `48;5;n`) and truecolor (`38;2;r;g;b` / `48;2;r;g;b`) SGR
 * groups: the whole group must be consumed so channel values are never read as style codes.
 *
 * Runs standalone via `node --test out/test/modules/capture/ansi-extended-color.test.js`.
 */

import { test } from 'node:test';
import * as assert from 'assert';
import { ansiToHtml } from '../../../modules/capture/ansi';

/** Render `x` under one SGR parameter list. */
const render = (params: string): string => ansiToHtml(`\x1b[${params}mx\x1b[0m`);

/** The span a background-only render produces. */
const bgSpan = (color: string): string => `<span style="background-color:${color}">x</span>`;

test('should map 256-color indexes 0-15 to the same colors as the 16-color codes', () => {
    assert.strictEqual(render('48;5;1'), render('41'));
    assert.strictEqual(render('48;5;9'), render('101'));
});

test('should map the 256-color cube and gray ramp to rgb', () => {
    assert.strictEqual(render('48;5;16'), bgSpan('rgb(0,0,0)'));
    assert.strictEqual(render('48;5;196'), bgSpan('rgb(255,0,0)'));
    assert.strictEqual(render('48;5;232'), bgSpan('rgb(8,8,8)'));
    assert.strictEqual(render('48;5;255'), bgSpan('rgb(238,238,238)'));
});

test('should render a truecolor background and clamp out-of-range channels', () => {
    assert.strictEqual(render('48;2;10;20;30'), bgSpan('rgb(10,20,30)'));
    assert.strictEqual(render('48;2;300;0;0'), bgSpan('rgb(255,0,0)'));
});

test('should drop extended foreground colors without turning on any style', () => {
    assert.strictEqual(render('38;5;4'), 'x');
    assert.strictEqual(render('38;2;1;2;3'), 'x');
});

test('should apply codes that follow an extended color group', () => {
    const html = render('38;5;200;1');
    assert.strictEqual(html, '<span style="font-weight:bold">x</span>');
    assert.strictEqual(render('48;2;1;2;3;4'), '<span style="background-color:rgb(1,2,3);text-decoration:underline">x</span>');
});

test('should ignore truncated or out-of-range groups', () => {
    assert.strictEqual(render('48;5'), 'x');
    assert.strictEqual(render('48;2;1;2'), 'x');
    assert.strictEqual(render('48;5;999'), 'x');
});
