/**
 * Tests that URL-hosted script locations are not turned into file links, and for the explicit
 * link built from an API caller's source location.
 *
 * Runs standalone via `node --test out/test/modules/source/source-linker-url.test.js`.
 */

import { test } from 'node:test';
import * as assert from 'assert';
import { buildSourceLinkHtml, extractSourceReference, linkifyHtml } from '../../../modules/source/source-linker';

test('should not link a served script inside an http or https URL', () => {
    for (const url of ['http://localhost:3000/static/main.js:12:5', 'https://example.com/app.js:3']) {
        const line = `at handler (${url})`;
        assert.strictEqual(linkifyHtml(line), line);
        assert.strictEqual(extractSourceReference(url), undefined, url);
    }
});

test('should still link a real file reference on the same line as a URL', () => {
    const html = linkifyHtml('GET http://example.com/a.js:1 failed in src/foo.ts:10');
    assert.strictEqual(html.match(/class="source-link"/g)?.length, 1);
    assert.ok(html.includes('data-path="src/foo.ts"'), html);
    assert.ok(html.includes('data-line="10"'), html);
});

test('should keep linking file:// locations', () => {
    assert.ok(linkifyHtml('at file:///home/u/app/main.js:12:5').includes('class="source-link"'));
});

test('should build a short, escaped link for an explicit source location', () => {
    assert.strictEqual(
        buildSourceLinkHtml('d:\\src\\a<b\\main.ts', 4, 2),
        '<a class="source-link" data-path="d:\\src\\a&lt;b\\main.ts" data-line="4" data-col="2">main.ts:4:2</a>',
    );
    assert.strictEqual(
        buildSourceLinkHtml('/src/main.ts', 4),
        '<a class="source-link" data-path="/src/main.ts" data-line="4">main.ts:4</a>',
    );
});
