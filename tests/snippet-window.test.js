// @ts-check

/**
 * Choosing the window and drawing the body.
 *
 * `renderOneWindow` was covered by the note tests; this file covers the half
 * that picks the lines — the JSDoc climb, the cap, the clamp to the file — and
 * the two low-level predicates the window is built from.
 *
 * The JSDoc climb and the backtick scan were covered by an older test that is
 * no longer in the run; both went from 24/24 and 6/6 to zero without the source
 * changing. Pinned here so a missing fixture cannot take them silently again.
 */

import test from 'ava';

import { assignLabels } from '../src/json-report/files.js';
import { groupRegions } from '../src/json-report/regions.js';
import {
    enclosingFunction,
    expandThroughJsdoc,
    fenceLength,
    owningFunction,
    renderOneWindow,
    renderSnippet,
    snippetWindow,
} from '../src/json-report/snippet.js';
import { blockGap, fixtureFile } from './helpers/fixtures.js';

/**
 * Recognisable source lines, so a body assertion names the line it found.
 * @param {number} count
 * @returns {string[]}
 */
function sourceOf(count) {
    return Array.from({ length: count }, (_, index) => 'code ' + (index + 1) + ';');
}

/**
 * A file with `count` source lines and whatever spans the test needs.
 * @param {number} count
 * @param {object} [options]
 * @returns {any}
 */
function fileOf(count, options = {}) {
    return /** @type {any} */ (
        fixtureFile({
            displayPath: 'src/a.js',
            sourceLines: sourceOf(count),
            gaps: [],
            ...options,
        })
    );
}

// --- enclosingFunction and owningFunction -------------------------------

test('enclosingFunction picks the narrowest span that is long enough', t => {
    const spans = [
        { name: 'outer', startLine: 1, endLine: 20, declLine: 1 },
        { name: 'inner', startLine: 5, endLine: 8, declLine: 5 },
    ];

    t.is(enclosingFunction(spans, 6, 1).name, 'inner');
});

test('enclosingFunction drops a span shorter than the minimum', t => {
    // A four-line `if` body says nothing about the function around it.
    const spans = [
        { name: 'outer', startLine: 1, endLine: 20, declLine: 1 },
        { name: 'inner', startLine: 5, endLine: 8, declLine: 5 },
    ];

    t.is(enclosingFunction(spans, 6, 8).name, 'outer');
});

test('enclosingFunction answers null outside every span', t => {
    t.is(enclosingFunction([{ name: 'f', startLine: 1, endLine: 5, declLine: 1 }], 9, 1), null);
});

test('owningFunction keeps a span that is too short to be a window', t => {
    const spans = [
        { name: 'outer', startLine: 1, endLine: 20, declLine: 1 },
        { name: 'inner', startLine: 5, endLine: 8, declLine: 5 },
    ];

    t.is(owningFunction(spans, 6).name, 'inner');
});

// --- expandThroughJsdoc -------------------------------------------------

test('expandThroughJsdoc does nothing on the first line of the file', t => {
    t.is(expandThroughJsdoc(sourceOf(10), 1, 60), 1);
});

test('expandThroughJsdoc does nothing when the line above is not a comment end', t => {
    const lines = ['const x = 1;', 'function f() {'];

    t.is(expandThroughJsdoc(lines, 2, 60), 2);
});

test('expandThroughJsdoc climbs from the body to the opening `/**`', t => {
    const lines = ['/**', ' * Contract.', ' */', 'function f() {'];

    t.is(expandThroughJsdoc(lines, 4, 60), 1);
});

test('expandThroughJsdoc stops at the first line that is neither blank nor `*`', t => {
    // Otherwise a stray line above the block would be printed as code.
    const lines = ['const x = 1;', ' * stray', ' */', 'function f() {'];

    t.is(expandThroughJsdoc(lines, 4, 60), 2);
});

test('expandThroughJsdoc respects the climb limit', t => {
    const lines = ['/**', ' * a', ' * b', ' */', 'function f() {'];

    t.is(expandThroughJsdoc(lines, 5, 2), 3);
});

test('snippetWindow starts at the JSDoc, not at the function keyword', t => {
    const file = fileOf(40, {
        functions: [{ name: 'f', startLine: 4, endLine: 20, declLine: 4 }],
    });
    file.sourceLines[0] = '/**';
    file.sourceLines[1] = ' * Contract.';
    file.sourceLines[2] = ' */';

    const win = snippetWindow(file, 10, 10, 0, 80);

    t.is(win.from, 1);
    t.is(win.to, 20);
});

// --- snippetWindow: the arms -------------------------------------------

test('snippetWindow answers an empty window when the source is gone', t => {
    const win = snippetWindow(fileOf(10, { sourceLines: [] }), 5, 5, 2, 80);

    t.deepEqual(win, { from: 1, to: 0, before: null, after: null, fn: null, owner: null });
});

test('snippetWindow falls back to a context window with no function', t => {
    const win = snippetWindow(fileOf(20), 10, 10, 2, 80);

    t.is(win.from, 8);
    t.is(win.to, 12);
    t.is(win.before, null);
    t.is(win.after, null);
});

test('snippetWindow clamps the context window to the start of the file', t => {
    const win = snippetWindow(fileOf(20), 1, 1, 3, 80);

    t.is(win.from, 1);
    t.is(win.to, 4);
});

test('snippetWindow clamps the context window to the end of the file', t => {
    const win = snippetWindow(fileOf(10), 10, 10, 3, 80);

    t.is(win.from, 7);
    t.is(win.to, 10);
});

test('snippetWindow keeps a function that fits under the cap whole', t => {
    const file = fileOf(60, { functions: [{ name: 'f', startLine: 1, endLine: 40, declLine: 1 }] });
    const win = snippetWindow(file, 20, 20, 0, 80);

    t.is(win.from, 1);
    t.is(win.to, 40);
    t.is(win.before, null);
    t.is(win.after, null);
});

test('snippetWindow centres a tall function a third of the way above the gap', t => {
    // `lead = floor(cap / 3)` — six lines of the twenty go above the gap, the
    // rest below. Pinned because the number is the whole point of the window:
    // it decides how much of the function a reader sees before the gap.
    const file = fileOf(200, {
        functions: [{ name: 'run', startLine: 1, endLine: 100, declLine: 1 }],
    });
    const win = snippetWindow(file, 50, 50, 0, 20);

    t.is(win.from, 44);
    t.is(win.to, 63);
    t.deepEqual(win.before, { start: 1, end: 43 });
    t.deepEqual(win.after, { start: 64, end: 100 });
});

test('snippetWindow keeps the owner of a function too short to cut to', t => {
    // Ownership and window selection are different questions: a three-line
    // arrow still owns its gap, so the heading must name it.
    const file = fileOf(20, { functions: [{ name: 'tiny', startLine: 5, endLine: 7, declLine: 5 }] });
    const win = snippetWindow(file, 6, 6, 2, 80);

    t.is(win.fn, null);
    t.is(win.owner.name, 'tiny');
    t.is(win.from, 4);
    t.is(win.to, 8);
});

// --- fenceLength -------------------------------------------------------

test('fenceLength never goes below three', t => {
    t.is(fenceLength(['plain'], 1, 1), 3);
    t.is(fenceLength(['two ``'], 1, 1), 3);
});

test('fenceLength is one longer than the longest run inside the range', t => {
    t.is(fenceLength(['```', 'b', '````'], 1, 3), 5);
});

test('fenceLength ignores a run outside the range', t => {
    // A fence five backticks long above the snippet must not widen this one.
    t.is(fenceLength(['`````', 'a', 'b'], 2, 3), 3);
});

// --- renderSnippet ------------------------------------------------------

test('renderSnippet appends the line number in the comment mode', t => {
    const body = renderSnippet(['a', 'b', 'c'], 1, 3, new Map(), 'comment');

    t.deepEqual(body.split('\n'), ['a // 1', 'b // 2', 'c // 3']);
});

test('renderSnippet joins several reasons on one line', t => {
    const reasons = new Map([[2, ['UNCOVERED', 'BRANCH']]]);
    const body = renderSnippet(['a', 'b', 'c'], 1, 3, reasons, 'comment');

    t.deepEqual(body.split('\n'), ['a // 1', 'b // 2 ← UNCOVERED · BRANCH', 'c // 3']);
});

test('renderSnippet drops the reasons in the no-highlight mode', t => {
    const reasons = new Map([[2, ['UNCOVERED']]]);
    const body = renderSnippet(['a', 'b'], 1, 2, reasons, 'none');

    t.deepEqual(body.split('\n'), ['a // 1', 'b // 2']);
});

test('renderSnippet pads the gutter to the width of the last line number', t => {
    const reasons = new Map([[10, ['UNCOVERED']]]);
    const body = renderSnippet(sourceOf(10), 9, 10, reasons, 'gutter');

    t.deepEqual(body.split('\n'), ['   9 │ code 9;', '> 10 │ code 10; ← UNCOVERED']);
});

// --- the two modules together ------------------------------------------

test('a middle chunk of a long function renders `shown` at both edges', t => {
    // The end-to-end version of the bug this pair of flags exists for: 1–40 is
    // printed by the first section, 81–120 by the third, and saying `omitted`
    // over either would send the reader looking for code that is on the page.
    const file = fileOf(200, {
        functions: [{ name: 'run', startLine: 1, endLine: 120, declLine: 1 }],
        gaps: [blockGap(20, 20), blockGap(60, 60), blockGap(100, 100)],
    });

    const regions = groupRegions(assignLabels([file]), 0, 40);
    const lines = renderOneWindow(file, regions[1].win, 'comment', []);

    t.is(lines[0], '> Lines 1–40 shown above.');
    t.is(lines[lines.length - 2], '> Lines 81–120 shown below.');
});