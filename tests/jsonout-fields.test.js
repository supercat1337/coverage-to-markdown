// @ts-check

/**
 * The schema-2 fields that appear only when there is something to say.
 *
 * `jsonout.test.js` pins the schema-1 shape and the written file. This file
 * pins the four additions — `synthetic`, `known`, `ignores`, and the `diff`
 * and `annotations` blocks — because each is written by a branch that fires
 * only on a gap or a file that carries it, and a branch that never fires is a
 * branch nobody notices going wrong.
 *
 * The rule all of them follow is stated once, at the top of `jsonout.js`: a
 * field that would say `null` is left out, because `"hash": null` reads as
 * "this gap has no identity" rather than "the caller did not decorate".
 */

import test from 'ava';

import { assignLabels, sumTotals } from '../src/json-report/files.js';
import { buildModel } from '../src/json-report/jsonout.js';
import { blockGap, fixtureFile } from './helpers/fixtures.js';

/**
 * @param {any[]} files
 * @param {object} [overrides]
 * @returns {any}
 */
function modelOf(files, overrides = {}) {
    return buildModel({
        report: 'coverage/coverage-final.json',
        scope: 'all files',
        provenance: { revision: 'abc1234', dirty: [], generated: null },
        totals: sumTotals(files),
        files,
        labeled: assignLabels(files),
        ...overrides,
    });
}

// --- a gap that is only punctuation -------------------------------------

test('buildModel: a block gap that is closing punctuation only says so', t => {
    const file = fixtureFile({ gaps: [{ ...blockGap(7, 7, 1), synthetic: true }] });

    const gap = modelOf([file]).files[0].gaps[0];

    t.is(gap.kind, 'block');
    t.is(gap.startLine, 7);
    t.is(gap.synthetic, true);
});

test('buildModel: a plain block gap carries no `synthetic`', t => {
    const file = fixtureFile({ gaps: [blockGap(7, 7, 1)] });

    t.false(Object.hasOwn(modelOf([file]).files[0].gaps[0], 'synthetic'));
});

// --- a recorded decision ------------------------------------------------

test('buildModel: a decision travels as `known`, without its source', t => {
    const file = fixtureFile({ gaps: [blockGap(2, 2, 1)] });
    const labeled = assignLabels([file]);
    labeled[0] = {
        ...labeled[0],
        known: { reason: 'unreachable by contract', action: 'accept', source: '.coverage-gaps.json' },
    };

    const model = buildModel({
        report: 'r.json',
        scope: 'all files',
        provenance: { revision: null, dirty: [], generated: null },
        totals: sumTotals([file]),
        files: [file],
        labeled,
    });

    // `source` is dropped on purpose: it names a file the reader of the JSON
    // does not have, and it is already on the `annotations` block.
    t.deepEqual(model.files[0].gaps[0].known, {
        reason: 'unreachable by contract',
        action: 'accept',
    });
});

test('buildModel: `owed a test` keeps its own action word', t => {
    const file = fixtureFile({ gaps: [blockGap(2, 2, 1)] });
    const labeled = assignLabels([file]);
    labeled[0] = {
        ...labeled[0],
        known: { reason: 'not written yet', action: 'test', source: 's' },
    };

    const model = buildModel({
        report: 'r.json',
        scope: 'all files',
        provenance: { revision: null, dirty: [], generated: null },
        totals: sumTotals([file]),
        files: [file],
        labeled,
    });

    t.is(model.files[0].gaps[0].known.action, 'test');
});

// --- ignore directives ---------------------------------------------------

test('buildModel: a file with directives carries their verdicts', t => {
    const file = fixtureFile({ gaps: [] });
    file.ignoreStatuses = [
        {
            range: {
                tool: 'c8',
                kind: 'next',
                from: 4,
                to: 4,
                exact: true,
                startLine: 3,
                text: '/* c8 ignore next */',
            },
            status: 'applied',
            inside: [],
            near: ['G2'],
        },
    ];

    t.deepEqual(modelOf([file]).files[0].ignores, [
        {
            tool: 'c8',
            kind: 'next',
            from: 4,
            to: 4,
            exact: true,
            line: 3,
            text: '/* c8 ignore next */',
            status: 'applied',
            inside: [],
            near: ['G2'],
        },
    ]);
});

test('buildModel: a file without directives carries no `ignores`', t => {
    t.false(Object.hasOwn(modelOf([fixtureFile({ gaps: [] })]).files[0], 'ignores'));
});

// --- the two optional blocks --------------------------------------------

test('buildModel: a diff is copied in whole', t => {
    const diff = {
        mode: 'stable',
        baseline: { generated: null, revision: 'abc1234', schema: 2 },
        new: [],
        closed: [],
        open: 0,
        accepted: 0,
    };

    t.deepEqual(modelOf([fixtureFile({ gaps: [] })], { diff }).diff, diff);
});

test('buildModel: the annotation block names the file and the entries that matched nothing', t => {
    const model = modelOf([fixtureFile({ gaps: [] })], {
        annotationsPath: '.coverage-gaps.json',
        unusedAnnotations: [
            { source: 'hash deadbeef', reason: 'the gap closed' },
            { source: 'src/a.js#run#then', reason: 'the slug drifted' },
        ],
    });

    t.deepEqual(model.annotations, {
        path: '.coverage-gaps.json',
        unused: [
            { source: 'hash deadbeef', reason: 'the gap closed' },
            { source: 'src/a.js#run#then', reason: 'the slug drifted' },
        ],
    });
});

test('buildModel: neither block appears when the run did not ask for it', t => {
    const model = modelOf([fixtureFile({ gaps: [] })]);

    t.false(Object.hasOwn(model, 'diff'));
    t.false(Object.hasOwn(model, 'annotations'));
});