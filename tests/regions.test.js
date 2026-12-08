// @ts-check

/**
 * Choosing the section a gap belongs to.
 *
 * A function longer than `maxLines` is cut into chunks that tile it: no line in
 * two sections, no line in none. The two properties this file pins are the
 * tiling itself and the note it makes possible — a chunk's neighbours decide
 * whether the range above it is `shown` or `omitted`.
 */

import test from 'ava';

import { assignLabels } from '../src/json-report/files.js';
import { chunkWindow, groupRegions, regionHash } from '../src/json-report/regions.js';
import { blockGap, fixtureFile } from './helpers/fixtures.js';

/**
 * A file with one function spanning `startLine`–`endLine`.
 * @param {object} options
 * @param {number} options.lines
 * @param {number} options.startLine
 * @param {number} options.endLine
 * @param {object[]} [options.gaps]
 * @param {string} [options.displayPath]
 * @returns {any}
 */
function fileWithFunction({ lines, startLine, endLine, gaps = [], displayPath = 'src/a.js' }) {
    return /** @type {any} */ (
        fixtureFile({
            displayPath,
            sourceLines: Array.from({ length: lines }, (_, index) => 'line ' + (index + 1)),
            functions: [{ name: 'run', startLine, endLine, declLine: startLine }],
            gaps,
        })
    );
}

/**
 * A region over one gap, with the window `chunkWindow` would give it.
 * @param {any} file
 * @param {number} line
 * @param {number} [maxLines]
 * @returns {any}
 */
function regionOf(file, line, maxLines = 80) {
    return { file, win: chunkWindow(file, line, line, 0, maxLines), gaps: [], holes: [] };
}

// --- chunkWindow --------------------------------------------------------

test('chunkWindow leaves a function that fits in one chunk whole', t => {
    // Forty lines into a cap of forty: no cut, so no note at either edge.
    const file = fileWithFunction({ lines: 200, startLine: 1, endLine: 40 });
    const win = chunkWindow(file, 20, 20, 0, 40);

    t.is(win.from, 1);
    t.is(win.to, 40);
    t.is(win.before, null);
    t.is(win.after, null);
});

test('chunkWindow cuts a long function into consecutive chunks', t => {
    const file = fileWithFunction({ lines: 200, startLine: 1, endLine: 120 });

    t.deepEqual(pick(chunkWindow(file, 20, 20, 0, 40)), [1, 40]);
    t.deepEqual(pick(chunkWindow(file, 60, 60, 0, 40)), [41, 80]);
    t.deepEqual(pick(chunkWindow(file, 100, 100, 0, 40)), [81, 120]);
});

test('chunkWindow reports the chunks around it without a gap or an overlap', t => {
    const file = fileWithFunction({ lines: 200, startLine: 1, endLine: 120 });
    const second = chunkWindow(file, 60, 60, 0, 40);

    t.deepEqual(second.before, { start: 1, end: 40 });
    t.deepEqual(second.after, { start: 81, end: 120 });
});

test('chunkWindow has nothing below the last chunk', t => {
    // The final chunk reaches `fn.endLine`, so `after` is null — and the note
    // at the bottom of that section must not be printed at all.
    const file = fileWithFunction({ lines: 200, startLine: 1, endLine: 120 });
    const last = chunkWindow(file, 100, 100, 0, 40);

    t.is(last.after, null);
    t.deepEqual(last.before, { start: 1, end: 80 });
});

test('chunkWindow leaves a gap outside any function to snippetWindow', t => {
    const file = /** @type {any} */ (
        fixtureFile({
            displayPath: 'src/a.js',
            sourceLines: Array.from({ length: 20 }, (_, index) => 'line ' + (index + 1)),
            gaps: [],
        })
    );
    const win = chunkWindow(file, 10, 10, 2, 40);

    t.is(win.fn, null);
    t.is(win.from, 8);
    t.is(win.to, 12);
});

/**
 * @param {{ from: number, to: number }} win
 * @returns {[number, number]}
 */
function pick(win) {
    return [win.from, win.to];
}

// --- groupRegions and its edge notes ------------------------------------

test('groupRegions marks the second chunk as shown above', t => {
    const file = fileWithFunction({
        lines: 200,
        startLine: 1,
        endLine: 120,
        gaps: [blockGap(20, 20), blockGap(60, 60), blockGap(100, 100)],
    });

    const regions = groupRegions(assignLabels([file]), 0, 40);

    t.is(regions.length, 3);
    t.deepEqual(regions[0].win.continues, { above: false, below: true });
    t.deepEqual(regions[1].win.continues, { above: true, below: true });
    t.deepEqual(regions[2].win.continues, { above: true, below: false });
});

test('groupRegions calls the range above the last chunk `shown` when two chunks print it', t => {
    // `covers` has to add the siblings up: 1–80 is printed by two sections,
    // and asking either one alone answered "no" — which is how `omitted above`
    // ended up over code that was on the page.
    const file = fileWithFunction({
        lines: 200,
        startLine: 1,
        endLine: 120,
        gaps: [blockGap(20, 20), blockGap(60, 60), blockGap(100, 100)],
    });

    const regions = groupRegions(assignLabels([file]), 0, 40);

    t.true(regions[2].win.continues.above);
    t.deepEqual(regions[2].win.before, { start: 1, end: 80 });
});

test('groupRegions prints one section when a long gap reaches into the next chunk', t => {
    // A gap longer than one chunk keeps its own extent, so chunk 1 starts
    // inside chunk 0's window. Printing both would show lines 81–100 twice.
    const file = fileWithFunction({
        lines: 200,
        startLine: 1,
        endLine: 120,
        gaps: [blockGap(1, 100), blockGap(110, 110)],
    });

    const regions = groupRegions(assignLabels([file]), 0, 40);

    t.is(regions.length, 1);
    t.is(regions[0].win.from, 1);
    t.is(regions[0].win.to, 110);
    t.is(regions[0].gaps.length, 2);
});

// --- regionHash ---------------------------------------------------------

test('regionHash matches one function copied into two files', t => {
    const sourceLines = Array.from({ length: 12 }, (_, index) => '  step' + index + '();');
    const make = displayPath =>
        /** @type {any} */ (
            fixtureFile({
                displayPath,
                sourceLines,
                functions: [{ name: 'copy', startLine: 1, endLine: 12, declLine: 1 }],
                gaps: [],
            })
        );

    const a = make('src/a.js');
    const b = make('src/b.js');

    t.is(regionHash(regionOf(a, 3)), regionHash(regionOf(b, 3)));
});

test('regionHash separates two functions that differ', t => {
    const make = body =>
        /** @type {any} */ (
            fixtureFile({
                displayPath: 'src/a.js',
                sourceLines: body,
                functions: [{ name: 'f', startLine: 1, endLine: 3, declLine: 1 }],
                gaps: [],
            })
        );

    const one = make(['function f() {', '  return 1;', '}']);
    const two = make(['function f() {', '  return 2;', '}']);

    t.not(regionHash(regionOf(one, 2)), regionHash(regionOf(two, 2)));
});

test('regionHash starts at the function body, not at its JSDoc', t => {
    // The JSDoc climb belongs to the excerpt; two copies of one helper almost
    // always word their comments differently, and the hash must not care.
    const body = ['function f() {', '  return 1;', '}'];
    const make = comment =>
        /** @type {any} */ (
            fixtureFile({
                displayPath: 'src/a.js',
                sourceLines: [comment, ...body, ''],
                functions: [{ name: 'f', startLine: 2, endLine: 4, declLine: 2 }],
                gaps: [],
            })
        );

    t.is(regionHash(regionOf(make('/** first wording */'), 3)), regionHash(regionOf(make('/** other wording */'), 3)));
});

test('regionHash is null without source lines', t => {
    const file = /** @type {any} */ (
        fixtureFile({ displayPath: 'src/a.js', sourceLines: null, gaps: [] })
    );
    const region = { file, win: { from: 1, to: 5, before: null, after: null, fn: null, owner: null }, gaps: [], holes: [] };

    t.is(regionHash(region), null);
});

test('regionHash hashes the bare window when no function encloses it', t => {
    // `fn === null` is not an error: module-level code has a window but no
    // function, and the window is the whole of what was printed.
    const make = () =>
        /** @type {any} */ (
            fixtureFile({ displayPath: 'src/a.js', sourceLines: ['a', 'b', 'c', 'd'], gaps: [] })
        );
    const win = { from: 2, to: 3, before: null, after: null, fn: null, owner: null };

    const first = regionHash({ file: make(), win, gaps: [], holes: [] });

    t.is(typeof first, 'string');
    t.is(first.length, 64);
    t.is(first, regionHash({ file: make(), win, gaps: [], holes: [] }));
});