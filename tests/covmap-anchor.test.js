// @ts-check

/**
 * The anchor is the one field of the index a reader can check without trusting
 * the tool, so its edges are the format's edges: a line that repeats, a line
 * that is only a brace, a file that is not on disk.
 *
 * The span matters more than the file. Every uniqueness claim here is made
 * inside `[from, to]`, and the fixture that repeats a line in two different
 * functions is the reason: by file it is ambiguous, by span it is exact, and
 * the span is what the index names.
 */

import test from 'ava';

import { anchorNote, uniqueAnchor } from '../src/covmap/anchor.js';

const WIDTH = 48;

test('uniqueAnchor: a line that occurs once in the span', t => {
    const lines = ['function a() {', '  if (x) return 1;', '  return 2;', '}'];

    t.deepEqual(uniqueAnchor(lines, 1, 4, 2, WIDTH), {
        kind: 'line',
        text: 'if (x) return 1;',
        line: 2,
    });
});

test('uniqueAnchor: a repeated line is paired with the line above it', t => {
    const lines = [
        'function a() {', // 1
        '  if (x) {', // 2
        '    go();', // 3
        '  } else {', // 4
        '    stop();', // 5
        '  }', // 6
        '  if (y) {', // 7
        '    retry();', // 8
        '  } else {', // 9
        '    stop();', // 10
        '  }', // 11
        '}', // 12
    ];

    // `} else {` twice; `retry();` above the second one once. One extra
    // fragment is cheaper than a line number the reader has to trust.
    t.deepEqual(uniqueAnchor(lines, 1, 12, 9, WIDTH), {
        kind: 'pair',
        text: '} else {',
        line: 9,
        neighbour: 'retry();',
    });
});

test('uniqueAnchor: when the pair repeats too, it says so instead of guessing', t => {
    const lines = [
        'function a() {', // 1
        '  if (x) {', // 2
        '    go();', // 3
        '  } else {', // 4
        '    stop();', // 5
        '  }', // 6
        '  if (y) {', // 7
        '    go();', // 8
        '  } else {', // 9
        '    stop();', // 10
        '  }', // 11
        '}', // 12
    ];

    // Both `} else {` lines are preceded by `go();`, so the pair is no better
    // than the line. An anchor matching two places and printed without a word
    // would look authoritative and send the reader to the wrong half.
    const anchor = uniqueAnchor(lines, 1, 12, 9, WIDTH);

    t.is(anchor.kind, 'ambiguous');
    t.is(/** @type {any} */ (anchor).line, 9);
    t.is(/** @type {any} */ (anchor).sites.length, 2);
    t.true(/** @type {any} */ (anchor).sites.includes(9));
});

test('uniqueAnchor: a blank gap line borrows the first statement below it', t => {
    const lines = ['function a() {', '', '', '  work();', '}'];

    // `code` reports the range of the block, which often opens on a blank line
    // or on the brace above its first statement — and the two lines between the
    // address and the fragment are the whole reason `moved` exists. Without it
    // the index printed an address of 2 beside text that lives on 4, and the
    // one thing an anchor is for — confirming the line — read as a stale report.
    t.deepEqual(uniqueAnchor(lines, 1, 5, 2, WIDTH), {
        kind: 'line',
        text: 'work();',
        line: 4,
        moved: 2,
    });
});

test('uniqueAnchor: a brace is not an anchor', t => {
    const lines = ['function a() {', '}', '  work();', '}'];

    // One line down, not zero: a brace is not quoted, but the address still
    // points at it, so the note has to say which line the fragment came from.
    t.deepEqual(uniqueAnchor(lines, 2, 4, 2, WIDTH), {
        kind: 'line',
        text: 'work();',
        line: 3,
        moved: 1,
    });
});

test('uniqueAnchor: uniqueness is checked inside the span, not the file', t => {
    const lines = [
        'function a() {', // 1
        '  go();', // 2
        '}', // 3
        'function b() {', // 4
        '  go();', // 5
        '}', // 6
    ];

    // In the second function the text is unique; across the file it is not.
    t.deepEqual(uniqueAnchor(lines, 4, 6, 5, WIDTH), {
        kind: 'line',
        text: 'go();',
        line: 5,
    });

    // Across the whole file it repeats, so the bare line is refused: by itself
    // it no longer says which of the two ran. The line above differs, so the
    // ladder stops at a pair. This is the point the previous version of this
    // test got wrong — a duplicate text is not yet `ambiguous`; that verdict
    // needs the neighbour to repeat as well, which the test below covers.
    t.deepEqual(uniqueAnchor(lines, 1, 6, 5, WIDTH), {
        kind: 'pair',
        text: 'go();',
        line: 5,
        neighbour: 'function b() {',
    });
});

test('uniqueAnchor: no source is said out loud, and only when there is none', t => {
    // The distinction that keeps the index honest: the anchor is read out of
    // this source, so it cannot be missing from it. What can be missing is the
    // file, and then the column says so rather than printing nothing.
    t.deepEqual(uniqueAnchor(null, 1, 10, 4, WIDTH), { kind: 'missing' });
    t.deepEqual(uniqueAnchor([], 1, 10, 4, WIDTH), { kind: 'missing' });

    // The comment that stood here gave the reason the assertion could not hold:
    // "the file was read and does not reach as far as the report says". A read
    // file is not a missing one, and `missing` reaches the page as `(no source)`
    // — the claim about the disk that the test below exists to prevent.
    // `outside` is the narrower true statement: the span names no line of this
    // source. The reader's action is unchanged, which is why one kind covers a
    // shrunken file and a span that is wrong on its own terms.
    t.deepEqual(uniqueAnchor(['a();'], 5, 9, 6, WIDTH), { kind: 'outside' });
});

test('uniqueAnchor: a source with nothing to quote says that instead', t => {
    // The case the old single verdict got wrong. The file is here and was read:
    // `{`, `}` and a blank line are its actual content, so `(no source)` was a
    // claim about the disk made from a fact about a comment. `(no text)` is the
    // true statement, and it sends the reader to the line rather than to a
    // checkout they already have.
    t.deepEqual(uniqueAnchor(['{', '}', ''], 1, 3, 1, WIDTH), { kind: 'notext' });

    const note = anchorNote(uniqueAnchor(['{', '}', ''], 1, 3, 1, WIDTH));
    t.is(note, 'anchor ? (no text)');
});

test('uniqueAnchor: a long line is cut to the requested width', t => {
    const lines = ['  const value = computeSomething(alpha, beta, gamma, delta);'];

    const anchor = /** @type {any} */ (uniqueAnchor(lines, 1, 1, 1, 20));

    t.is(anchor.kind, 'line');
    t.true(anchor.text.length < lines[0].trim().length);
});

test('anchorNote: every shape on the wire', t => {
    t.is(anchorNote({ kind: 'line', text: 'go();', line: 5 }), 'anchor `go();`');

    t.is(
        anchorNote({ kind: 'pair', text: 'go();', line: 5, neighbour: 'if (x) {' }),
        'anchor `go();` ⟵ after `if (x) {`'
    );

    t.is(
        anchorNote({ kind: 'ambiguous', text: 'go();', line: 7, sites: [5, 7] }),
        'anchor `go();` · ambiguous (2 in span) · also 5'
    );

    t.is(anchorNote({ kind: 'missing' }), 'anchor ? (no source)');
    t.is(anchorNote({ kind: 'notext' }), 'anchor ? (no text)');

    // Three absences, three strings. `(no source)` sends the reader to the
    // filesystem; in this case the file is open in front of them.
    t.is(anchorNote({ kind: 'outside' }), 'anchor ? (span outside source)');

    // A moved fragment carries its own line, in the one place the reader can
    // act on it. An unmoved one is byte-identical to schema 1, so a consumer
    // that never met a moved anchor sees no change at all.
    t.is(anchorNote({ kind: 'line', text: 'go();', line: 5, moved: 2 }), 'anchor (5) `go();`');
    t.is(
        anchorNote({ kind: 'ambiguous', text: 'go();', line: 7, sites: [5, 7], moved: 1 }),
        'anchor (7) `go();` · ambiguous (2 in span) · also 5'
    );
});

test('anchorNote: a line containing a backtick does not break the bullet', t => {
    const note = anchorNote({ kind: 'line', text: "write('`')", line: 7 });

    // One delimiter longer than the run inside, or the code span ends early and
    // eats the rest of the index line.
    t.true(note.startsWith('anchor ``'));
    t.true(note.endsWith('``'));
});

test('uniqueAnchor: a collision made by cutting is retried on the whole line', t => {
    const lines = [
        'if (writeBaselinePath !== null && resolve(writeBaselinePath) === resolve(outputPath)) {', // 1
        '  throw new Error("one");', // 2
        'if (writeBaselinePath !== null && resolve(writeBaselinePath) === resolve(reportPath)) {', // 3
        '}', // 4
    ];

    // The two guards diverge at column 74. At width 20 they are one string, and
    // so are they at 40 — which is why the retry is the whole line rather than
    // twice the width. The verdict must be `line`, not `ambiguous`: the
    // ambiguity was an artefact of the cut, not a fact about the code.
    const anchor = uniqueAnchor(lines, 1, 4, 1, 20);

    t.is(anchor.kind, 'line');
    t.is(anchor.line, 1);
    t.true(anchor.kind === 'line' && anchor.text.includes('outputPath'));
});

test('uniqueAnchor: identical whole lines stay ambiguous', t => {
    const lines = ['if (a) {', 'go();', '}', 'if (a) {', 'go();', '}'];

    // Narrow: `go();` twice, then the pair fails too — the line above is also
    // the same. Whole line: identical again. Nothing distinguishes 5 from 2 in
    // this span, and the answer says so instead of printing one of them.
    const anchor = uniqueAnchor(lines, 1, 6, 5, 20);

    t.is(anchor.kind, 'ambiguous');
    t.true(anchor.kind === 'ambiguous' && anchor.line === 5);
    t.deepEqual(anchor.kind === 'ambiguous' && anchor.sites, [2, 5]);
});

test('uniqueAnchor names the line its fragment came from', t => {
    // The `ids.js` shape: the gap is on a blank line, the fragment is one below.
    const sourceLines = ['a();', '', '/* why */', 'b();'];
    const anchor = uniqueAnchor(sourceLines, 1, 4, 2, 40);

    t.is(anchor.kind, 'line');
    t.is(anchor.line, 3);
    t.is(anchor.moved, 1);
    t.is(anchorNote(anchor), 'anchor (3) `/* why */`');
});

test('uniqueAnchor leaves the schema-1 shape alone when nothing moved', t => {
    // No `moved` key at all: an existing deepEqual on this object must not have
    // to learn a new field.
    t.deepEqual(uniqueAnchor(['a();', 'b();'], 1, 2, 2, 40), {
        kind: 'line',
        text: 'b();',
        line: 2,
    });
});

test('uniqueAnchor separates "no source" from "nothing to quote"', t => {
    t.deepEqual(uniqueAnchor(null, 1, 3, 2, 40), { kind: 'missing' });

    const blank = uniqueAnchor(['', '   ', '', ''], 1, 4, 1, 40);
    t.is(blank.kind, 'notext');
    t.is(anchorNote(blank), 'anchor ? (no text)');
});

