// @ts-check

/**
 * Comparing this run with the last one.
 *
 * The baseline is a plain object here, not a file: `readBaseline` has its own
 * tests at the top, and everything below is about the keying — which is the
 * part that decides whether a delta is true.
 *
 * The asymmetry is the thing to hold on to while reading. `closed` is computed
 * by walking the *baseline*, `new` and `open` by walking this run. A gap that
 * moves from line 9 to line 91 is therefore none of the three, as long as it
 * carries a hash — and all three, wrongly, when it does not.
 */

import test from 'ava';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';

import { diffAgainst, diffLine, readBaseline } from '../src/json-report/diff.js';
import { blockGap, branchArm, fixtureFile, fixtureItem } from './helpers/fixtures.js';
import { tmpDir } from './_helpers.js';

/**
 * Write a baseline file and read it back through the real reader.
 * @param {import('ava').ExecutionContext} t
 * @param {unknown} content
 * @returns {import('../src/json-report/types.js').Baseline}
 */
function readFrom(t, content) {
    const path = join(tmpDir(t), 'base.json');
    writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content), 'utf8');
    return readBaseline(path);
}

/**
 * A baseline object, for the tests that do not need the file reader.
 * @param {any[]} files
 * @param {object} [extra]
 * @returns {import('../src/json-report/types.js').Baseline}
 */
function baselineRecord(files, extra = {}) {
    return /** @type {any} */ ({ schema: 2, generated: null, revision: null, files, ...extra });
}

/**
 * One `files` element of a baseline.
 * @param {object} [overrides]
 * @returns {any}
 */
function fileRecord(overrides = {}) {
    return { file: 'src/a.js', gaps: [], uncalledFunctions: [], ...overrides };
}

/**
 * The current side of a comparison: one file plus the gaps labelled the way
 * `labelGaps` would have left them.
 * @param {Array<{ gap: any, hash?: string | null, slug?: string | null, label?: string, known?: any }>} specs
 * @param {any[]} [uncoveredFunctions]
 * @returns {{ file: any, labeled: any[] }}
 */
function currentOf(specs, uncoveredFunctions = []) {
    const file = /** @type {any} */ (
        fixtureFile({
            displayPath: 'src/a.js',
            sourceLines: null,
            gaps: specs.map(spec => spec.gap),
            uncoveredFunctions,
        })
    );

    const labeled = specs.map((spec, index) => ({
        file,
        gap: spec.gap,
        label: spec.label ?? 'G' + (index + 1),
        slug: spec.slug ?? null,
        hash: spec.hash ?? null,
        known: spec.known,
    }));

    return { file, labeled };
}

// --- readBaseline -------------------------------------------------------

test('readBaseline: a missing file names the path', t => {
    t.throws(() => readBaseline(join(tmpDir(t), 'absent.json')), {
        message: /Cannot read the baseline: /,
    });
});

test('readBaseline: invalid JSON names the path', t => {
    t.throws(() => readFrom(t, '{ not json'), { message: /Baseline is not valid JSON: / });
});

test('readBaseline: an array is not a baseline', t => {
    // `isObject` rejects it, which is the only place the `!Array.isArray` arm
    // is reached from here.
    t.throws(() => readFrom(t, '[]'), { message: /Baseline must be a JSON object/ });
});

test('readBaseline: a scalar is not a baseline', t => {
    t.throws(() => readFrom(t, '42'), { message: /Baseline must be a JSON object/ });
});

test('readBaseline: a coverage report is refused by name', t => {
    // The message says what to pass instead, because pointing `--baseline` at
    // `coverage-final.json` is the mistake everyone makes once.
    t.throws(() => readFrom(t, { 'src/a.js': {} }), {
        message: /Baseline has no "files" array: .*coverage report/,
    });
});

test('readBaseline: defaults the three header fields', t => {
    t.deepEqual(readFrom(t, { files: [] }), {
        schema: 0,
        generated: null,
        revision: null,
        files: [],
    });
});

test('readBaseline: keeps the header it finds', t => {
    const baseline = readFrom(t, {
        schema: 2,
        generated: '2026-01-01T00:00:00.000Z',
        revision: 'abc1234',
        files: [],
    });

    t.is(baseline.schema, 2);
    t.is(baseline.generated, '2026-01-01T00:00:00.000Z');
    t.is(baseline.revision, 'abc1234');
});

// --- what counts as new, open or closed --------------------------------

test('diffAgainst: a gap the baseline never had is new', t => {
    const { file, labeled } = currentOf([{ gap: blockGap(9, 9, 1), hash: 'aaaa', slug: 'a.js#run#block' }]);

    const summary = diffAgainst(labeled, [file], baselineRecord([fileRecord()]));

    t.is(summary.new.length, 1);
    t.is(summary.new[0].label, 'G1');
    t.is(summary.new[0].hash, 'aaaa');
    t.is(summary.new[0].line, 9);
    t.is(summary.new[0].known, false);
    t.is(summary.open, 0);
    t.is(summary.accepted, 0);
    t.is(summary.closed.length, 0);
});

test('diffAgainst: a gap the baseline already had is open, not new', t => {
    const { file, labeled } = currentOf([{ gap: blockGap(9, 9, 1), hash: 'aaaa' }]);
    const baseline = baselineRecord([
        fileRecord({ gaps: [{ hash: 'aaaa', kind: 'block', startLine: 9, label: 'G4' }] }),
    ]);

    const summary = diffAgainst(labeled, [file], baseline);

    t.is(summary.new.length, 0);
    t.is(summary.open, 1);
    t.is(summary.closed.length, 0);
});

test('diffAgainst: a gap that moved keeps its identity through the hash', t => {
    // Line 9 became line 91. Nothing closed, nothing appeared.
    const { file, labeled } = currentOf([{ gap: blockGap(91, 91, 1), hash: 'aaaa' }]);
    const baseline = baselineRecord([
        fileRecord({ gaps: [{ hash: 'aaaa', kind: 'block', startLine: 9, label: 'G4' }] }),
    ]);

    const summary = diffAgainst(labeled, [file], baseline);

    t.is(summary.open, 1);
    t.is(summary.new.length, 0);
    t.is(summary.closed.length, 0);
});

test('diffAgainst: a gap this run no longer reports is closed', t => {
    const { file, labeled } = currentOf([]);
    const baseline = baselineRecord([
        fileRecord({
            gaps: [{ hash: 'gone', kind: 'block', startLine: 12, label: 'G7', slug: 's' }],
        }),
    ]);

    const summary = diffAgainst(labeled, [file], baseline);

    t.is(summary.closed.length, 1);
    t.is(summary.closed[0].label, 'G7');
    t.is(summary.closed[0].hash, 'gone');
    t.is(summary.closed[0].slug, 's');
    t.is(summary.closed[0].line, 12);
});

test('diffAgainst: `accept` is counted whatever the gap is', t => {
    // One gap the baseline knows, one it does not; both recorded as accepted.
    const known = { reason: 'unreachable by contract', action: 'accept', source: '.coverage-gaps.json' };
    const { file, labeled } = currentOf([
        { gap: blockGap(2, 2, 1), hash: 'aaaa', known },
        { gap: blockGap(20, 20, 1), hash: 'bbbb', known },
    ]);
    const baseline = baselineRecord([
        fileRecord({ gaps: [{ hash: 'aaaa', kind: 'block', startLine: 2 }] }),
    ]);

    const summary = diffAgainst(labeled, [file], baseline);

    t.is(summary.open, 1);
    t.is(summary.new.length, 1);
    t.is(summary.accepted, 2);
});

test('diffAgainst: `owed a test` is work, not an accepted decision', t => {
    const owed = { reason: 'not written yet', action: 'test', source: '.coverage-gaps.json' };
    const { file, labeled } = currentOf([{ gap: blockGap(2, 2, 1), hash: 'aaaa', known: owed }]);
    const baseline = baselineRecord([
        fileRecord({ gaps: [{ hash: 'aaaa', kind: 'block', startLine: 2 }] }),
    ]);

    const summary = diffAgainst(labeled, [file], baseline);

    t.is(summary.open, 1);
    t.is(summary.accepted, 0);
});

// --- never-called functions --------------------------------------------

test('diffAgainst: a function dead last run and dead now is open', t => {
    const { file } = currentOf([], [{ name: 'orphan', line: 5 }]);
    const baseline = baselineRecord([fileRecord({ uncalledFunctions: [{ name: 'orphan', line: 5 }] })]);

    const summary = diffAgainst([], [file], baseline);

    t.is(summary.open, 1);
    t.is(summary.new.length, 0);
    t.is(summary.closed.length, 0);
});

test('diffAgainst: a function that stopped being called is new', t => {
    const { file } = currentOf([], [{ name: 'orphan', line: 5 }]);

    const summary = diffAgainst([], [file], baselineRecord([fileRecord()]));

    t.is(summary.new.length, 1);
    t.is(summary.new[0].label, 'orphan');
    t.is(summary.new[0].slug, 'src/a.js#function:orphan');
    t.is(summary.new[0].line, 5);
});

test('diffAgainst: a function that came back is closed', t => {
    const { file } = currentOf([]);
    const baseline = baselineRecord([
        fileRecord({ uncalledFunctions: [{ name: 'revived', line: 5 }] }),
    ]);

    const summary = diffAgainst([], [file], baseline);

    t.is(summary.closed.length, 1);
    t.is(summary.closed[0].label, 'revived');
    t.is(summary.closed[0].file, 'src/a.js');
    t.is(summary.closed[0].line, 5);
    // A function is keyed by its name, so there is no hash to report here —
    // and `slug` is what carries its identity instead.
    t.is(summary.closed[0].hash, null);
    t.is(summary.closed[0].slug, 'src/a.js#function:revived');
});

// --- the mode ------------------------------------------------------------

test('diffAgainst: every gap carrying a hash keeps the mode stable', t => {
    const { file, labeled } = currentOf([{ gap: blockGap(9, 9, 1), hash: 'aaaa' }]);
    const baseline = baselineRecord([
        fileRecord({ gaps: [{ hash: 'aaaa', kind: 'block', startLine: 9 }] }),
    ]);

    t.is(diffAgainst(labeled, [file], baseline).mode, 'stable');
});

test('diffAgainst: one hashless gap downgrades the whole comparison', t => {
    // Which is the point of the mode: the caller then prints the warning, and
    // the warning is that this exact pair of numbers means nothing.
    const { file, labeled } = currentOf([{ gap: blockGap(9, 9, 1), hash: 'aaaa' }]);
    const baseline = baselineRecord([
        fileRecord({ gaps: [{ kind: 'block', startLine: 9, label: 'G4' }] }),
    ]);

    const summary = diffAgainst(labeled, [file], baseline);

    t.is(summary.mode, 'line');
    t.is(summary.new.length, 1);
    t.is(summary.closed.length, 1);
});

// --- the header ---------------------------------------------------------

test('diffAgainst: the baseline header travels with the summary', t => {
    const { file } = currentOf([]);
    const baseline = baselineRecord([], {
        schema: 2,
        generated: '2026-01-01T00:00:00.000Z',
        revision: 'abc1234',
    });

    t.deepEqual(diffAgainst([], [file], baseline).baseline, {
        generated: '2026-01-01T00:00:00.000Z',
        revision: 'abc1234',
        schema: 2,
    });
});

// --- malformed baselines -------------------------------------------------

test('diffAgainst: anything that is not an object is skipped', t => {
    // A hand-edited baseline, a `null` in a list somebody built in code. The
    // comparison loses the entry and keeps going; it does not throw, because
    // a baseline is an input file, not a contract.
    const { file } = currentOf([]);
    const baseline = baselineRecord([
        null,
        'text',
        fileRecord({ gaps: [null, 'text'], uncalledFunctions: [null, { line: 4 }] }),
    ]);

    const summary = diffAgainst([], [file], baseline);

    t.is(summary.open, 0);
    t.is(summary.closed.length, 0);
    t.is(summary.new.length, 0);
});

test('diffAgainst: a gap without a line number still compares', t => {
    // `line` is `null` when neither `startLine` nor `line` is a number; the key
    // becomes `l:src/a.js|block|null`, which is at least stable across runs.
    const { file } = currentOf([]);
    const baseline = baselineRecord([fileRecord({ gaps: [{ kind: 'block' }] })]);

    t.is(diffAgainst([], [file], baseline).closed.length, 1);
});

// --- diffLine ------------------------------------------------------------

test('diffLine prints the three numbers a reader can act on', t => {
    const summary = /** @type {any} */ ({ closed: [{}, {}], new: [], open: 5, accepted: 0 });

    t.is(diffLine(summary), '2 closed · 0 new · 5 open');
});

test('diffLine adds the accepted count only when there is one', t => {
    const summary = /** @type {any} */ ({ closed: [], new: [{}, {}, {}], open: 1, accepted: 4 });

    t.is(diffLine(summary), '0 closed · 3 new · 1 open · 4 accepted');
});

// --- a malformed baseline -----------------------------------------------
//
// The baseline is a file on disk: a person edits it, an older version wrote
// it, a merge left half of it. Every field is therefore read as `unknown` and
// every read has a fallback, and those fallbacks are the only code in this
// module a normal run never reaches — which is why they get tests rather than
// a comment claiming they are fine.

test('diffAgainst: an undecorated gap reports a null hash', t => {
    // `fixtureItem` carries no `hash`, unlike a gap that went through
    // `decorateLabels`. The baseline side had this case covered by accident —
    // `slug` reached `?? null` in some existing test — and the hash has to
    // behave the same way, or the two sides of one entry disagree about what
    // "no identity" looks like.
    const item = fixtureItem(blockGap(2, 2));
    const summary = diffAgainst([item], [item.file], { files: [] });

    t.is(summary.new.length, 1);
    t.is(summary.new[0].hash, null);
});

// --- a malformed baseline ------------------------------------------------
//
// The baseline is a file on disk: a person edits it, an older version wrote it,
// a merge left half of it. Every field is read as `unknown` and every read has
// a fallback, which makes those fallbacks the only code here a normal run never
// reaches — so they get tests rather than a comment claiming they are fine.

test('diffAgainst: a baseline file whose path is not a string', t => {
    const summary = diffAgainst([], [], {
        files: [{ file: 42, gaps: [{ hash: 'aaaa0001', kind: 'block', startLine: 4 }] }],
    });

    // The entry was built and closed, carrying the empty path the fallback
    // produced rather than the number it was handed.
    t.is(summary.closed.length, 1);
    t.is(summary.closed[0].file, '');
});

test('diffAgainst: a baseline whose gaps field is not an array', t => {
    // The file stays usable: only its gaps are unreadable, so the never-called
    // functions beside them must survive.
    const summary = diffAgainst([], [], {
        files: [{ file: 'src/a.js', gaps: 'nope', uncalledFunctions: [{ name: 'dead' }] }],
    });

    t.deepEqual(summary.closed.map(entry => entry.label), ['dead']);
});

test('diffAgainst: a baseline gap without a kind still matches by hash', t => {
    const item = /** @type {any} */ (fixtureItem(blockGap(2, 2)));
    item.hash = 'bbbb0002';

    const summary = diffAgainst([item], [item.file], {
        files: [{ file: 'src/a.js', gaps: [{ hash: 'bbbb0002', startLine: 7, line: 7 }] }],
    });

    // Matched, so not new: the entry was keyed by its hash despite the missing
    // kind, and the fallback string never reached the key.
    t.is(summary.open, 1);
    t.is(summary.new.length, 0);
});

test('diffAgainst: a baseline whose uncalledFunctions is not an array', t => {
    const summary = diffAgainst([], [], {
        files: [{ file: 'src/a.js', gaps: [], uncalledFunctions: { nope: true } }],
    });

    t.is(summary.closed.length, 0);
    t.is(summary.open, 0);
});

test('diffAgainst: a baseline function without a line', t => {
    const summary = diffAgainst([], [], {
        files: [{ file: 'src/a.js', gaps: [], uncalledFunctions: [{ name: 'ghost' }] }],
    });

    t.is(summary.closed[0].label, 'ghost');
    t.is(summary.closed[0].line, null);
});

test('diffAgainst: an undecorated gap reports a null hash and a null slug', t => {
    // `fixtureItem` carries no `hash` and no `slug`, unlike a gap that went
    // through `decorateLabels`. Both sides of the summary have to agree about
    // what "no identity" looks like.
    const item = fixtureItem(blockGap(2, 2));
    const summary = diffAgainst([item], [item.file], { files: [] });

    t.is(summary.new.length, 1);
    t.is(summary.new[0].hash, null);
    t.is(summary.new[0].slug, null);
});

test('diffAgainst: a new branch gap reports its line', t => {
    // `added` picks `start` for a block and `line` for anything else; every diff
    // test until now used blocks, so the second half never ran.
    const file = fixtureFile({ sourceLines: ['a', 'b', 'c', 'd', 'if (x) y;'] });
    const item = /** @type {any} */ ({
        label: 'G1',
        hash: 'cccc0003',
        file,
        gap: {
            kind: 'branch',
            type: 'if',
            line: 5,
            column: 4,
            arms: [branchArm(1, 5, 4, 5, 0)],
            missingArms: [1],
        },
    });

    const summary = diffAgainst([item], [file], { files: [] });

    t.is(summary.new.length, 1);
    t.is(summary.new[0].line, 5);
});