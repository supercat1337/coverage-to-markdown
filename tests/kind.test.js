// @ts-check

/**
 * The shared judgement, tested once instead of twice.
 *
 * The renderers' own tests still pin their wording — that is what a document
 * test is for. These pin the decision, so a third renderer inherits it instead
 * of re-deriving `arm 1 of 1`.
 */

import test from 'ava';

import { describeBranch, describeGap, kindClause } from '../src/json-report/kind.js';

/**
 * @param {object} [extra]
 * @returns {any}
 */
function file(extra = {}) {
    return {
        path: '/repo/src/a.js',
        displayPath: 'a.js',
        sourceLines: [],
        functions: [],
        gaps: [],
        ...extra,
    };
}

/**
 * @param {object} gap
 * @param {object} [extra]
 * @returns {string}
 */
function clause(gap, extra = {}) {
    return kindClause(describeGap(file(extra), /** @type {any} */ (gap)));
}

// --- blocks -------------------------------------------------------------

test('describeGap: a block is sized, and a synthetic one is named', t => {
    // No source is not an empty line: a fixture with `sourceLines: []` proves
    // nothing about the block, so the neutral form is the honest one.
    t.is(clause({ kind: 'block', start: 3, end: 3, statements: 1 }), 'block 1 stmt');
    t.is(clause({ kind: 'block', start: 3, end: 9, statements: 2 }), 'block 2 stmts');

    // "You forgot a path" and "v8 counts this brace as a statement" are
    // different jobs, and only one of them can move a number.
    t.is(
        clause({ kind: 'block', start: 3, end: 3, statements: 1, synthetic: true }),
        'block 1 stmt · punctuation only'
    );

    // And with a real source, a blank block says so.
    t.is(
        clause({ kind: 'block', start: 3, end: 3, statements: 1 }, { sourceLines: ['a', 'b', ''] }),
        'block 1 stmt · blank line, no code'
    );
});

// --- the two producers --------------------------------------------------

test('describeGap: a one-armed istanbul branch keeps its role', t => {
    // The regression a count-based marker caused: `arms.length < 2` erased
    // `then side` from every single-armed istanbul gap. The type distinguishes
    // the two producers; the count does not.
    const gap = {
        kind: 'branch',
        type: 'if',
        line: 4,
        column: 4,
        arms: [{ arm: 1, line: 4, column: 4, endLine: 4, endColumn: 9, hits: 0 }],
        missingArms: [1],
    };

    t.is(describeBranch(file(), /** @type {any} */ (gap)).kind, 'one-arm');
    t.true(clause(gap).includes('then side'));
});

test('describeGap: a branch with every arm dead says so', t => {
    const gap = {
        kind: 'branch',
        type: 'if',
        line: 6,
        column: 4,
        arms: [
            { arm: 1, line: 6, column: 4, endLine: 6, endColumn: 9, hits: 0 },
            { arm: 2, line: 6, column: 12, endLine: 6, endColumn: 17, hits: 0 },
        ],
        missingArms: [1, 2],
    };

    // A different fix from a half-tested branch, and the reason this is a tag of
    // its own rather than `several-arms` with two entries in a list.
    t.is(clause(gap), 'no arm ever executed');
});

test('describeGap: several missing arms are listed by index', t => {
    const gap = {
        kind: 'branch',
        type: 'switch',
        line: 8,
        column: 4,
        arms: [
            { arm: 1, line: 8, column: 4, endLine: 8, endColumn: 9, hits: 1 },
            { arm: 2, line: 9, column: 4, endLine: 9, endColumn: 9, hits: 0 },
            { arm: 3, line: 10, column: 4, endLine: 10, endColumn: 9, hits: 0 },
        ],
        missingArms: [2, 3],
    };

    t.is(clause(gap), 'arms 2, 3 of 3');

    const kind = describeBranch(file(), /** @type {any} */ (gap));
    // The indices come from the arms themselves, not from a parallel list.
    t.deepEqual(
        kind.kind === 'several-arms' && kind.arms.map(arm => arm.index),
        [2, 3]
    );
});

test('describeGap: a gap with nothing missing is refused before numbering', t => {
    // `missing[0] - 1` would be `-1` and reach `armDescriptors(...)[-1]`. The
    // order of the tests inside `describeBranch` is what prevents that, so this
    // covers the order and not merely the phrase.
    const gap = {
        kind: 'branch',
        type: 'if',
        line: 4,
        column: 4,
        arms: [{ arm: 1, line: 4, column: 4, endLine: 4, endColumn: 9, hits: 1 }],
        missingArms: [],
    };

    t.is(clause(gap), 'no missing arm');
});

test('describeGap: a single missing arm is named from the source', t => {
    // The operator is not in the JSON; it is the text between two arm positions.
    const gap = {
        kind: 'branch',
        type: 'binary-expr',
        line: 1,
        column: 15,
        arms: [
            { arm: 1, line: 1, column: 10, endLine: 1, endColumn: 11, hits: 3 },
            { arm: 2, line: 1, column: 15, endLine: 1, endColumn: 16, hits: 0 },
        ],
        missingArms: [2],
    };

    t.is(
        clause(gap, { sourceLines: ['const x = a && b;'] }),
        'right operand of `&&` (b)'
    );
});

test('describeGap: an arm the report names but cannot describe keeps a true fallback', t => {
    // A hand-written model: three arms, and arm 5 named as missing. This is the
    // branch the index used to leave uncovered, and the reason `role` is
    // nullable rather than cast away.
    const gap = {
        kind: 'branch',
        type: 'switch',
        line: 8,
        column: 4,
        arms: [
            { arm: 1, line: 8, column: 4, endLine: 8, endColumn: 9, hits: 1 },
            { arm: 2, line: 9, column: 4, endLine: 9, endColumn: 9, hits: 0 },
            { arm: 3, line: 10, column: 4, endLine: 10, endColumn: 9, hits: 0 },
        ],
        missingArms: [5],
    };

    const kind = describeBranch(file(), /** @type {any} */ (gap));

    t.is(kind.kind === 'one-arm' && kind.arm.role, null);
    t.is(clause(gap), 'arm 5 of 3');
});

test('describeGap: one arm keeps its operand and drops the count', t => {
    // The c8 shape, and the fixture the report test uses: one arm, a generic
    // role, and a recovered operand. `arm 1 of 1` is true and worthless — the
    // record has one entry by construction — while `: String(error)` is the
    // only part a reader can act on.
    const gap = {
        kind: 'branch',
        type: 'branch',
        line: 2,
        column: 4,
        arms: [{ arm: 1, line: 2, column: 4, endLine: 2, endColumn: 20, hits: 0 }],
        missingArms: [1],
    };

    t.is(
        clause(gap, { sourceLines: ['x', 'foo : String(error)'] }),
        '(: String(error))'
    );
});

test('describeGap: one arm with no source says it once', t => {
    // No operand to lead with. `arm never executed` is shorter than
    // `arm 1 of 1` and says the same thing without counting to one.
    const gap = {
        kind: 'branch',
        type: 'branch',
        line: 2,
        column: 4,
        arms: [{ arm: 1, line: 2, column: 4, endLine: 2, endColumn: 20, hits: 0 }],
        missingArms: [1],
    };

    t.is(clause(gap), 'arm never executed');
});

test('describeGap: a named role without an operand keeps its name alone', t => {
    // Covers the empty-operand side of the named-role case. It was reachable
    // before only through the whole-document test.
    const gap = {
        kind: 'branch',
        type: 'if',
        line: 4,
        column: 4,
        arms: [{ arm: 1, line: 4, column: 4, endLine: 4, endColumn: 9, hits: 0 }],
        missingArms: [1],
    };

    t.is(clause(gap), 'then side');
});