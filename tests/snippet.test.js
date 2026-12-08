// @ts-check

/**
 * One window of a snippet: the two edge notes, the holes cut out of the
 * middle, and the fold that replaces a long stretch with a single row.
 *
 * The edge notes are the part that went wrong twice. A window split by holes
 * dropped both, so a section whose heading said `(excerpt)` explained nothing
 * inside. When they came back, the leading one pointed at the trailing range
 * and the trailing one vanished — `renderSpan` printed `win.before` twice,
 * once per piece. Then, once chunking made every long function a run of
 * sections, both said `omitted` over ranges printed by the next heading down.
 */

import test from 'ava';

import {
    BLOCK_EDGE_LINES,
    LONG_BLOCK_LINES,
    foldSpan,
    renderOneWindow,
    renderWindowBlock,
} from '../src/json-report/snippet.js';
import { fixtureFile } from './helpers/fixtures.js';

/**
 * A file whose source lines are recognisable in the rendered body.
 * @param {number} count
 * @param {string} [displayPath]
 * @returns {any}
 */
function fileOf(count, displayPath = 'src/a.js') {
    return /** @type {any} */ (
        fixtureFile({
            displayPath,
            sourceLines: Array.from({ length: count }, (_, index) => 'line ' + (index + 1)),
            gaps: [],
        })
    );
}

/**
 * A window over lines `from`–`to` with no enclosing function.
 * @param {number} from
 * @param {number} to
 * @param {object} [extra]
 * @returns {any}
 */
function windowOf(from, to, extra = {}) {
    return { from, to, before: null, after: null, fn: null, owner: null, ...extra };
}

// --- foldSpan -----------------------------------------------------------

test('foldSpan keeps a gap of exactly the threshold whole', t => {
    // `LONG_BLOCK_LINES` is inclusive: fifteen lines are still one screenful.
    t.is(foldSpan(10, 10 + LONG_BLOCK_LINES - 1), null);
});

test('foldSpan folds one line more than the threshold', t => {
    const start = 10;
    const end = start + LONG_BLOCK_LINES;

    t.deepEqual(foldSpan(start, end), {
        start: start + BLOCK_EDGE_LINES,
        end: end - BLOCK_EDGE_LINES,
    });
});

test('foldSpan keeps five lines at each end of a block that starts at line 1', t => {
    t.deepEqual(foldSpan(1, 16), { start: 6, end: 11 });
});

// --- the edge notes -----------------------------------------------------

test('renderOneWindow says `omitted above` when no neighbour prints the range', t => {
    const lines = renderOneWindow(fileOf(20), windowOf(10, 20, { before: { start: 1, end: 9 } }), 'comment');

    t.is(lines[0], '> Lines 1–9 omitted above.');
    t.is(lines[1], '');
});

test('renderOneWindow says `shown above` when a neighbour prints the range', t => {
    const win = windowOf(10, 20, {
        before: { start: 1, end: 9 },
        continues: { above: true, below: false },
    });

    t.is(renderOneWindow(fileOf(20), win, 'comment')[0], '> Lines 1–9 shown above.');
});

test('renderOneWindow says `omitted below` without a neighbour', t => {
    const lines = renderOneWindow(fileOf(20), windowOf(1, 10, { after: { start: 11, end: 20 } }), 'comment');

    t.is(lines[lines.length - 2], '> Lines 11–20 omitted below.');
});

test('renderOneWindow says `shown below` with one', t => {
    const win = windowOf(1, 10, {
        after: { start: 11, end: 20 },
        continues: { above: false, below: true },
    });

    const lines = renderOneWindow(fileOf(20), win, 'comment');

    t.is(lines[lines.length - 2], '> Lines 11–20 shown below.');
});

// --- holes --------------------------------------------------------------

test('renderOneWindow keeps both edge notes when a hole splits the window', t => {
    const file = fileOf(40);
    const win = windowOf(5, 35, {
        before: { start: 1, end: 4 },
        after: { start: 36, end: 40 },
    });

    const lines = renderOneWindow(file, win, 'comment', [{ start: 15, end: 25 }]);

    t.is(lines[0], '> Lines 1–4 omitted above.');
    t.is(lines[lines.length - 2], '> Lines 36–40 omitted below.');
    t.true(lines.includes('> Lines 15–25 omitted.'));
});

test('renderOneWindow prints each edge note once, not once per piece', t => {
    const file = fileOf(40);
    const win = windowOf(5, 35, {
        before: { start: 1, end: 4 },
        after: { start: 36, end: 40 },
    });

    const lines = renderOneWindow(file, win, 'comment', [{ start: 15, end: 25 }]);

    t.is(lines.filter(line => line.startsWith('> Lines 1–4')).length, 1);
    t.is(lines.filter(line => line.startsWith('> Lines 36–40')).length, 1);
});

test('renderOneWindow prints the code on both sides of a hole', t => {
    const file = fileOf(40);
    const md = renderOneWindow(file, windowOf(5, 35), 'comment', [{ start: 15, end: 25 }]).join('\n');

    t.true(md.includes('line 14 // 14'));
    t.false(md.includes('line 15 // 15'));
    t.false(md.includes('line 25 // 25'));
    t.true(md.includes('line 26 // 26'));
});

// --- folds --------------------------------------------------------------

test('renderOneWindow collapses a fold that lies inside the window', t => {
    const file = fileOf(30);
    const md = renderOneWindow(file, windowOf(1, 30), 'comment', [], [{ start: 10, end: 20 }]).join('\n');

    t.true(md.includes('… 11 lines …'));
    t.true(md.includes('line 9 // 9'));
    t.false(md.includes('line 10 // 10'));
    t.false(md.includes('line 20 // 20'));
    t.true(md.includes('line 21 // 21'));
});

test('renderOneWindow ignores a fold that starts at the first printed line', t => {
    // A row here would claim lines below it that the piece does not contain.
    const file = fileOf(20);
    const md = renderOneWindow(file, windowOf(5, 20), 'comment', [], [{ start: 5, end: 12 }]).join('\n');

    t.false(md.includes('…'));
    t.true(md.includes('line 5 // 5'));
});

test('renderOneWindow ignores a fold that ends at the last printed line', t => {
    const file = fileOf(20);
    const md = renderOneWindow(file, windowOf(1, 20), 'comment', [], [{ start: 8, end: 20 }]).join('\n');

    t.false(md.includes('…'));
    t.true(md.includes('line 20 // 20'));
});

// --- the alias the renderer calls --------------------------------------

test('renderWindowBlock and renderOneWindow agree', t => {
    const file = fileOf(20);
    const win = windowOf(1, 10);

    t.deepEqual(renderWindowBlock(file, win, 'comment'), renderOneWindow(file, win, 'comment'));
});