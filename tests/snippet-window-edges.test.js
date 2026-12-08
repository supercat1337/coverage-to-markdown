// @ts-check

/**
 * The edge notes of a window that was cut, and the invariant that keeps a fold
 * from inverting.
 *
 * `renderOneWindow` takes a window object rather than a file, so these cases are
 * reachable without building a region, a region group and a chunked window
 * first — which matters, because `continues` is set only by the chunker and the
 * absent case that the `?.` guards exist for has no path through a real region.
 */

import test from 'ava';

import {
    BLOCK_EDGE_LINES,
    LONG_BLOCK_LINES,
    foldSpan,
    renderOneWindow,
} from '../src/json-report/snippet.js';
import { fixtureFile, linesOf } from './helpers/fixtures.js';

/**
 * A window cut at both ends.
 * @param {object} [overrides]
 * @returns {any}
 */
function cutWindow(overrides = {}) {
    return {
        from: 10,
        to: 20,
        before: { start: 1, end: 9 },
        after: { start: 21, end: 30 },
        fn: null,
        owner: null,
        ...overrides,
    };
}

test('renderOneWindow: a window without continues calls both edges omitted', t => {
    const file = fixtureFile({ sourceLines: linesOf(30), path: 'src/a.js' });

    const lines = renderOneWindow(file, cutWindow(), 'comment', [{ start: 15, end: 16 }]);

    t.true(lines.includes('> Lines 1–9 omitted above.'));
    t.true(lines.includes('> Lines 21–30 omitted below.'));
    t.true(lines.includes('> Lines 15–16 omitted.'));
});

test('renderOneWindow: continues says the range is shown elsewhere', t => {
    // The other side of both `?.` checks, and the reason they exist: after
    // chunking, most cut ranges are the next heading down, and telling the
    // reader they were omitted sends them looking for code that is on the page.
    const file = fixtureFile({ sourceLines: linesOf(30), path: 'src/a.js' });
    const win = cutWindow({ continues: { above: true, below: true } });

    const lines = renderOneWindow(file, win, 'comment', [{ start: 15, end: 16 }]);

    t.true(lines.includes('> Lines 1–9 shown above.'));
    t.true(lines.includes('> Lines 21–30 shown below.'));
});

test('foldSpan: the thresholds cannot produce an inverted range', t => {
    // The assertion the `end < start` guard used to make, moved to where it can
    // actually be checked: at the constants, once. A gap that survives
    // `LONG_BLOCK_LINES` is at least sixteen lines long and loses
    // `BLOCK_EDGE_LINES` at each end.
    t.true(LONG_BLOCK_LINES > BLOCK_EDGE_LINES * 2);
});

test('foldSpan: the shortest foldable gap keeps a positive middle', t => {
    const fold = /** @type {any} */ (foldSpan(1, LONG_BLOCK_LINES + 1));

    t.not(fold, null);
    t.true(fold.end >= fold.start);
});