/**
 * Tests for claimUniqueBaseFileName: two sessions started in the same second in the same folder
 * must get two files. They used to share one (append mode), interleaving both logs.
 */

import * as assert from 'assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { claimUniqueBaseFileName } from '../../../modules/capture/log-session-split';

suite('claimUniqueBaseFileName', () => {
    let dir: string;

    setup(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'saropa-unique-name-')); });
    teardown(() => { fs.rmSync(dir, { recursive: true, force: true }); });

    test('should keep the plain name and create its file when nothing collides', async () => {
        const base = await claimUniqueBaseFileName(dir, '20261210_101010_app');
        assert.strictEqual(base, '20261210_101010_app');
        assert.ok(fs.existsSync(path.join(dir, '20261210_101010_app.log')), 'the claim creates the file');
    });

    test('should suffix a same-second collision after the project name', async () => {
        const first = await claimUniqueBaseFileName(dir, '20261210_101010_app');
        const second = await claimUniqueBaseFileName(dir, '20261210_101010_app');
        const third = await claimUniqueBaseFileName(dir, '20261210_101010_app');
        assert.deepStrictEqual([first, second, third], ['20261210_101010_app', '20261210_101010_app-2', '20261210_101010_app-3']);
    });

    test('should give concurrent claims distinct names', async () => {
        const names = await Promise.all([1, 2, 3, 4].map(() => claimUniqueBaseFileName(dir, '20261210_101010_app')));
        assert.strictEqual(new Set(names).size, 4);
    });

    test('should surface a failure that is not a collision', async () => {
        await assert.rejects(claimUniqueBaseFileName(path.join(dir, 'missing-subdir'), 'x'));
    });
});
