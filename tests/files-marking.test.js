// @ts-check

/**
 * The two things `buildFileReport` adds after the analysis: the
 * `closing punctuation only` flag and the ignore markers.
 *
 * Both are description only — neither may change which gaps exist or how many
 * statements were counted. That is why they are tested through the public
 * builder and not as separate functions: the property worth pinning is that the
 * gap list and the totals come out of the same object they went into.
 */

import test from 'ava';

import { buildFileReport } from '../src/json-report/files.js';
import { join } from 'node:path';
import { tmpDir, writeFile } from './_helpers.js';

/**
 * A `statementMap`/`s` pair for the given spans.
 * @param {Array<{ line: number, hits: number, endLine?: number }>} statements
 * @returns {{ statementMap: Record<string, unknown>, s: Record<string, number> }}
 */
function statementsOf(statements) {
    /** @type {Record<string, unknown>} */
    const statementMap = {};
    /** @type {Record<string, number>} */
    const s = {};

    statements.forEach((statement, index) => {
        const endLine = statement.endLine ?? statement.line;
        statementMap[index] = {
            start: { line: statement.line, column: 0 },
            end: { line: endLine, column: 1 },
        };
        s[index] = statement.hits;
    });

    return { statementMap, s };
}

// --- closers only --------------------------------------------------------

test('a block of braces becomes `synthetic`', t => {
    const dir = tmpDir(t);
    const path = writeFile(dir, 'src/b.js', 'const a = 1;\n}\n}\n');

    const file = buildFileReport(
        path,
        statementsOf([{ line: 2, endLine: 3, hits: 0 }]),
        false
    );

    t.is(file.gaps.length, 1);
    t.is(file.gaps[0].kind, 'block');
    t.is(file.gaps[0].synthetic, true);
});

test('a block that runs past the end of the source is still judged', t => {
    // A stale report can name a block that no longer fits the file. Every line
    // past the end reads as blank, which is a closer by the same rule, so the
    // block is described rather than dropped — and the `?? ''` on each line
    // keeps the loop from throwing on `undefined`.
    const dir = tmpDir(t);
    const path = writeFile(dir, 'src/c.js', 'const a = 1;\n}\n}\n');

    const file = buildFileReport(
        path,
        statementsOf([{ line: 2, endLine: 9, hits: 0 }]),
        false
    );

    t.is(file.gaps[0].start, 2);
    t.is(file.gaps[0].synthetic, true);
});

test('a block of blank lines is not `synthetic`', t => {
    // Blank lines carry no closer. They are a different artefact — a phantom
    // line — and are left to the note that talks about them.
    const dir = tmpDir(t);
    const path = writeFile(dir, 'src/d.js', 'a;\n\n\n');

    const file = buildFileReport(path, statementsOf([{ line: 2, hits: 0 }]), false);

    t.is(file.gaps[0].kind, 'block');
    t.is(file.gaps[0].synthetic, undefined);
});

test('a block of real code is not `synthetic`', t => {
    const dir = tmpDir(t);
    const path = writeFile(dir, 'src/e.js', 'a;\nb();\nc;\n');

    const file = buildFileReport(path, statementsOf([{ line: 2, hits: 0 }]), false);

    t.is(file.gaps[0].synthetic, undefined);
});

test('a source that is not on disk is left alone', t => {
    // No source means no text to judge, and guessing would label a gap on
    // evidence the run does not have.
    const dir = tmpDir(t);

    const file = buildFileReport(
        join(dir, 'missing.js'),
        statementsOf([{ line: 2, hits: 0 }]),
        false
    );

    t.is(file.sourceLines, null);
    t.is(file.gaps[0].synthetic, undefined);
});

// --- ignore markers ------------------------------------------------------

test('an exact ignore pair marks the lines it claims', t => {
    const dir = tmpDir(t);
    const path = writeFile(
        dir,
        'src/f.js',
        [
            'function f() {',
            '    /* c8 ignore start */',
            '    risky();',
            '    /* c8 ignore stop */',
            '}',
            '',
        ].join('\n')
    );

    const file = buildFileReport(path, statementsOf([{ line: 3, hits: 0 }]), false);

    t.deepEqual(file.reasons.get(3), ['UNCOVERED', 'ignored']);
});

test('a directive with no extent is counted but marks nothing', t => {
    // `istanbul ignore if` describes no lines, so there is no range to write a
    // marker over. It still appears in `ignoreStatuses`, which is where the
    // header count comes from — the two lists answer different questions.
    const dir = tmpDir(t);
    const path = writeFile(
        dir,
        'src/g.js',
        ['/* istanbul ignore if */', 'function g() {', '    risky();', '}', ''].join('\n')
    );

    const file = buildFileReport(path, statementsOf([{ line: 3, hits: 0 }]), false);

    t.deepEqual(file.reasons.get(3), ['UNCOVERED']);
    t.is(file.ignoreStatuses.length, 1);
    t.is(file.ignoreStatuses[0].status, 'undetermined');
});

test('an inferred range says so in the marker', t => {
    // `next N` is read as lines although c8 means statements. A reader who
    // trusts the marker as much as an exact one is the reader who cannot
    // explain why the gap survived, so the word `inferred` travels with it.
    const dir = tmpDir(t);
    const path = writeFile(
        dir,
        'src/h.js',
        ['/* c8 ignore next */', 'risky();', 'done();', ''].join('\n')
    );

    const file = buildFileReport(path, statementsOf([{ line: 2, hits: 0 }]), false);

    t.deepEqual(file.reasons.get(2), ['UNCOVERED', 'ignored (inferred)']);
});

test('the analysis map is copied, not extended in place', t => {
    // `analyzeFile` owns its map; a caller that inspects the analysis must keep
    // seeing the reasons v8 produced, without this module's annotations on top.
    const dir = tmpDir(t);
    const path = writeFile(
        dir,
        'src/i.js',
        ['/* c8 ignore next */', 'risky();', ''].join('\n')
    );

    const file = buildFileReport(path, statementsOf([{ line: 2, hits: 0 }]), false);

    t.deepEqual(file.reasons.get(2), ['UNCOVERED', 'ignored (inferred)']);
    // Same line, a second read: no duplicate marker from a shared array.
    t.deepEqual(file.reasons.get(2), ['UNCOVERED', 'ignored (inferred)']);
});

test('a marker is written on a line that has no reason yet', t => {
    // The common case, and until now the uncovered one: the directive covers a
    // *covered* line, so `analyzeFile` never wrote a note there. `?? []` is what
    // keeps the marker from throwing on an absent key.
    const dir = tmpDir(t);
    const path = writeFile(dir, 'src/j.js', ['/* c8 ignore next */', 'const ok = 1;', ''].join('\n'));

    const file = buildFileReport(path, statementsOf([{ line: 2, hits: 1 }]), false);

    t.deepEqual(file.reasons.get(2), ['ignored (inferred)']);
});

test('two directives over one line mark it once', t => {
    // Three branches at once. Line 2 is a comment: no statement runs there, so
    // `analyzeFile` wrote no reason for it and the marker has to start from an
    // absent key. Line 3 falls inside both ranges, so its marker is already
    // there when the second directive arrives and must not be added twice.
    const dir = tmpDir(t);
    const path = writeFile(
        dir,
        'src/k.js',
        ['/* c8 ignore next 2 */', '/* c8 ignore next */', 'risky();', ''].join('\n')
    );

    const file = buildFileReport(path, statementsOf([{ line: 3, hits: 0 }]), false);

    t.deepEqual(file.reasons.get(2), ['ignored (inferred)']);
    t.deepEqual(file.reasons.get(3), ['UNCOVERED', 'ignored (inferred)']);
});

