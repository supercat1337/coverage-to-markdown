// @ts-check

/**
 * The decorative tail of a gap bullet — `known`, `owed a test`, `id` — and the
 * ignore paragraph under the bullets.
 *
 * These are the parts that fail quietly: a missing `id` still renders, a
 * `known: null` still renders, and an ignore note about the wrong directive
 * renders perfectly well about the wrong directive. So each test asserts the
 * presence or the absence of one fragment, never the whole bullet.
 */

import test from 'ava';

import { groupRegions } from '../src/json-report/regions.js';
import { renderRegion } from '../src/json-report/render.js';
import { blockGap, branchArm, fixtureItem, linesOf } from './helpers/fixtures.js';

/**
 * Render one item the way `buildReport` would.
 * @param {import('../src/json-report/types.js').LabeledGap} item
 * @param {number} [contextLines]
 * @returns {string}
 */
function textOf(item, contextLines = 0) {
    const [region] = groupRegions([item], contextLines, 80);
    return renderRegion(region, 'comment').join('\n');
}

/**
 * One thing a gap bullet is decorated with.
 * @param {object} overrides
 * @returns {import('../src/json-report/types.js').LabeledGap}
 */
function itemOf(overrides) {
    return /** @type {any} */ (Object.assign(fixtureItem(blockGap(2, 2)), overrides));
}

/**
 * A judged directive, complete in the fields `ignoreNote` reads.
 *
 * `inside` and `near` are not optional in practice: `ineffective` means the
 * report lists a gap inside the claimed range, and `adjacent` means one sits
 * just outside, so both lists are non-empty by construction.
 * @param {object} overrides
 * @returns {any}
 */
function statusOf(overrides) {
    return {
        status: 'applied',
        range: { kind: 'start-stop', from: 2, to: 2, text: 'c8 ignore start', startLine: 1 },
        inside: [],
        near: [],
        ...overrides,
    };
}

// --- known: / owed a test: ----------------------------------------------

test('renderGapLine: a recorded decision is printed as known', t => {
    const item = itemOf({ known: { action: 'accept', reason: 'defensive, unreachable by contract' } });

    t.true(textOf(item).includes(' · known: defensive, unreachable by contract'));
});

test('renderGapLine: a decision to test is printed as owed', t => {
    const item = itemOf({ known: { action: 'test', reason: 'branches on a frozen object' } });

    // The two states lead to different actions: `known` means stop looking,
    // `owed a test` means the reason is understood and the test is missing.
    t.true(textOf(item).includes(' · owed a test: branches on a frozen object'));
    t.false(textOf(item).includes(' · known: '));
});

test('renderGapLine: a null decision prints nothing', t => {
    // A recorded decision can be cleared to `null` by the annotation file, and
    // the bullet must fall back to its undecorated form rather than print
    // `known: null` or throw on `known.reason`.
    const text = textOf(itemOf({ known: null }));

    t.false(text.includes(' · known: '));
    t.false(text.includes(' · owed a test: '));
});

test('renderGapLine: a decision without a string reason prints nothing', t => {
    // A hand-edited annotation file is the realistic source of this: `reason`
    // is read from JSON and nothing validates it at that boundary.
    const text = textOf(itemOf({ known: { action: 'accept', reason: 42 } }));

    t.false(text.includes(' · known: '));
    t.false(text.includes(' · owed a test: '));
    t.true(text.includes('**G1**'), 'the bullet itself still renders');
});

// --- id ------------------------------------------------------------------

test('renderGapLine: the id closes the bullet', t => {
    t.true(textOf(itemOf({ hash: 'a1b2c3d4' })).includes(' · id `a1b2c3d4`'));
});

test('renderGapLine: an empty id is not printed', t => {
    // `hash` is `''` for a gap built without `decorateLabels`. Printing
    // `` · id `` with nothing inside would look like a truncation.
    const text = textOf(itemOf({ hash: '' }));

    t.false(text.includes(' · id '));
    t.true(text.includes('**G1**'));
});

test('renderGapLine: the id comes after the decision', t => {
    // Order is the reading order: what the gap is, what was decided, then the
    // name to copy. Reversing them would put the citation before the reason.
    const text = textOf(
        itemOf({ hash: 'a1b2c3d4', known: { action: 'accept', reason: 'by contract' } })
    );

    t.true(text.includes(' · known: by contract · id `a1b2c3d4`'));
});

// --- ignoreNote: what is silent -----------------------------------------

test('renderRegion: a directive that worked gets no paragraph', t => {
    // `applied` is the common case. A paragraph for each of them would bury the
    // two statuses that matter.
    const text = textOf(fixtureItem(blockGap(2, 2), { ignoreStatuses: [statusOf({})] }));

    t.false(text.includes('claims'));
    t.false(text.includes('sits just outside'));
});

test('renderRegion: no directives at all gets no paragraph', t => {
    t.false(textOf(fixtureItem(blockGap(2, 2), { ignoreStatuses: [] })).includes('claims'));
});

test('renderRegion: a file without an ignoreStatuses field is tolerated', t => {
    // A caller that predates the ignore scan, or a hand-built file, must not
    // crash the renderer on a property the type says is required.
    const file = /** @type {any} */ (fixtureItem(blockGap(2, 2)).file);
    file.ignoreStatuses = undefined;

    const [region] = groupRegions([{ label: 'G1', file, gap: blockGap(2, 2) }], 0, 80);
    t.notThrows(() => renderRegion(region, 'comment'));
});

// --- ignoreNote: ineffective --------------------------------------------

test('renderRegion: an ineffective directive says where the gap survived', t => {
    // Not a suspicion: the report contradicts the comment, and the paragraph
    // has to name the line the contradiction is on.
    const text = textOf(
        fixtureItem(blockGap(2, 2), {
            ignoreStatuses: [statusOf({ status: 'ineffective', inside: [4] })],
        })
    );

    t.true(text.includes('`c8 ignore start` on line 1 claims line 2'));
    t.true(text.includes('still lists a gap on line 4 inside it'));
    t.true(text.includes('The directive is not taking effect'));
    t.true(text.includes('widening it will not help'));
});

test('renderRegion: an ineffective directive lists several surviving gaps', t => {
    const text = textOf(
        fixtureItem(blockGap(2, 2), {
            ignoreStatuses: [statusOf({ status: 'ineffective', inside: [4, 5] })],
        })
    );

    t.true(text.includes('a gap on lines 4 and 5 inside it'));
});

// --- ignoreNote: adjacent -----------------------------------------------

test('renderRegion: an adjacent directive says the range is one line short', t => {
    // The opposite verdict: the directive worked, and the fix is to widen it,
    // not to doubt it. The two paragraphs must not read the same.
    const text = textOf(
        fixtureItem(blockGap(2, 2), {
            ignoreStatuses: [statusOf({ status: 'adjacent', near: [4] })],
        })
    );

    t.true(text.includes('`c8 ignore start` on line 1 covers line 2'));
    t.true(text.includes('a gap on line 4 sits just outside it'));
    t.true(text.includes('The directive works and is one line short'));
    t.false(text.includes('not taking effect'));
});

// --- ignoreNote: which directives are worth a word ----------------------

test('renderRegion: a directive far above the printed lines is not noted', t => {
    // A note about a comment forty lines up names something that is not on
    // screen. The reader would have to scroll to check it, and the paragraph
    // would read as if the snippet below had failed.
    const text = textOf(
        fixtureItem(blockGap(20, 20), {
            sourceLines: linesOf(30),
            ignoreStatuses: [statusOf({ status: 'ineffective', inside: [20] })],
        })
    );

    t.false(text.includes('claims'));
});

test('renderRegion: a directive far below the printed lines is not noted', t => {
    const text = textOf(
        fixtureItem(blockGap(2, 2), {
            ignoreStatuses: [
                statusOf({
                    status: 'adjacent',
                    range: { kind: 'start-stop', from: 30, to: 31, text: 'c8 ignore start', startLine: 29 },
                    near: [2],
                }),
            ],
        })
    );

    t.false(text.includes('sits just outside'));
});

// --- the block decorations render.test.js does not pin ------------------

test('renderGapLine: a brace-only block is called out', t => {
    const item = fixtureItem({ ...blockGap(2, 2), synthetic: true });

    t.true(textOf(item).includes(' · closing punctuation only'));
});

test('renderGapLine: a block quotes its first string literal', t => {
    const item = fixtureItem(blockGap(1, 1), {
        sourceLines: ["throw new Error('cache.init failed');"],
    });

    t.true(textOf(item).includes(' · says `cache.init failed`'));
});

test('renderGapLine: a gap with nothing missing is not called dead code', t => {
    // Both lists empty. The old summary compared `missing.length` with
    // `arms.length`, both zero, and printed "no arm ever executed" — the one
    // input for which that sentence is exactly backwards.
    const item = fixtureItem(
        {
            kind: 'branch',
            type: 'if',
            line: 2,
            column: 4,
            arms: [branchArm(1, 2, 4, 20, 1)],
            missingArms: [],
        },
        { sourceLines: ['x', ''], functions: [], gaps: [] }
    );

    const text = textOf(item);
    t.true(text.includes('no arm is missing'));
    t.false(text.includes('no arm ever executed'));
});