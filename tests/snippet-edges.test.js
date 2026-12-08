// @ts-check

/**
 * The three branches in `snippet.js` that need an input the renderer never
 * produces on purpose.
 *
 * Each is a guard on a value the caller is supposed to have bounded already.
 * They are kept because a guard that never runs is cheaper than a crash, but
 * they still have to be exercised once or the report shows them forever.
 */

import test from 'ava';

import {
    expandThroughJsdoc,
    renderOneWindow,
    renderSnippet,
} from '../src/json-report/snippet.js';
import { fixtureFile } from './helpers/fixtures.js';

/**
 * @param {number} count
 * @returns {any}
 */
function fileOf(count) {
    return /** @type {any} */ (
        fixtureFile({
            displayPath: 'src/a.js',
            sourceLines: Array.from({ length: count }, (_, index) => 'line ' + (index + 1)),
            gaps: [],
        })
    );
}

test('expandThroughJsdoc survives a start line past the end of the file', t => {
    // `snippetWindow` clamps before it calls, so this never happens from the
    // renderer; the `?? ''` is for the caller that does not.
    t.is(expandThroughJsdoc(['a'], 5, 10), 5);
});

test('renderSnippet pads a line the source does not have', t => {
    // Same shape of guard, one level down: `to` past the array prints a blank
    // line rather than the string `undefined`.
    t.is(renderSnippet(['a'], 1, 2, new Map(), 'comment'), 'a // 1\n // 2');
});

test('renderOneWindow prints `omitted` when the window carries no `continues`', t => {
    // The optional chain covers the region that `markContinuations` never
    // touched — a window built by hand, or one whose file had a single section.
    const win = {
        from: 5,
        to: 10,
        before: { start: 1, end: 4 },
        after: { start: 11, end: 20 },
        fn: null,
        owner: null,
    };

    const lines = renderOneWindow(fileOf(20), win, 'comment', [{ start: 7, end: 8 }]);

    t.is(lines[0], '> Lines 1–4 omitted above.');
    t.is(lines[lines.length - 2], '> Lines 11–20 omitted below.');
});