// @ts-check

/**
 * The three summaries `buildReport` writes between the header and the table:
 * `Since last:`, `Accepted:`, `Ignore directives:` — plus the two blockquotes
 * and the `Dirty:` line that changes shape on a large list.
 *
 * All five are built from data the document already carries, so every test here
 * varies one input and reads one line. That is deliberate: the failure mode
 * these branches have in common is not a crash but a sentence that quietly says
 * the wrong thing, and a test that asserted the whole document would not tell
 * which sentence moved.
 */

import test from 'ava';

import { buildReport } from '../src/json-report/report.js';
import { sumTotals } from '../src/json-report/files.js';
import { blockGap, fixtureFile } from './helpers/fixtures.js';

/**
 * A recorded decision, in the shape `applyAnnotations` leaves on a gap.
 * @param {'accept' | 'test'} action
 * @returns {any}
 */
function knownOf(action) {
    return { reason: 'defensive, unreachable by contract', action, source: 'hash abcd1234' };
}

/**
 * A `DiffSummary`, because `diffLine` reads four fields off it and a partial
 * object would throw inside the renderer rather than in the test.
 * @param {object} [overrides]
 * @returns {any}
 */
function diffOf(overrides = {}) {
    return {
        mode: 'stable',
        baseline: { generated: null, revision: 'abc1234', schema: 2 },
        new: [],
        closed: [{}, {}],
        open: 3,
        accepted: 0,
        ...overrides,
    };
}

/**
 * One file, rendered with the given overrides.
 * @param {object} [options]
 * @param {any[]} [options.gaps]
 * @param {object} [options.file] extra fields for `fixtureFile`
 * @param {Array<any | undefined>} [options.known] per-gap decisions
 * @param {object} [options.report] extra fields for `buildReport`
 * @returns {string}
 */
function build(options = {}) {
    const file = /** @type {any} */ (
        fixtureFile({
            displayPath: 'src/a.js',
            sourceLines: ['a', 'b', 'c', 'd', 'e'],
            gaps: options.gaps ?? [blockGap(2, 2)],
            ...options.file,
        })
    );

    const known = options.known ?? [];
    const labeled = file.gaps.map((gap, index) => {
        const item = { file, gap, label: 'G' + (index + 1) };
        return known[index] === undefined ? item : { ...item, known: known[index] };
    });

    return buildReport({
        title: 'Coverage gaps',
        reportDisplay: 'coverage/coverage-final.json',
        scopeText: 'all files · 1 file',
        files: [file],
        labeled,
        totals: sumTotals([file]),
        contextLines: 1,
        maxLines: 80,
        highlight: 'comment',
        provenance: { revision: null, dirty: [], generated: null },
        freshness: { reportTime: null, stale: [], checked: 0 },
        ...options.report,
    });
}

// --- Since last: ---------------------------------------------------------

test('buildReport prints the diff when a baseline was read', t => {
    const md = build({ report: { diff: diffOf() } });

    t.true(md.includes('Since last: 2 closed · 0 new · 3 open'));
    // No warning: this baseline carried hashes, so the comparison is exact.
    t.false(md.includes('approximate'));
});

test('buildReport warns that a hashless baseline is approximate', t => {
    // The one case where the delta is confidently wrong: an inserted line above
    // a gap reads as one closed and one new. The sentence tells the reader what
    // to do about it, not merely that something is off.
    const md = build({ report: { diff: diffOf({ mode: 'line' }) } });

    t.true(md.includes('(approximate: the baseline has no stable ids'));
    t.true(md.includes('regenerate the baseline to fix this)'));
});

test('buildReport prints the accepted count of the diff', t => {
    const md = build({ report: { diff: diffOf({ accepted: 4 }) } });

    t.true(md.includes('2 closed · 0 new · 3 open · 4 accepted'));
});

// --- Accepted: and the annotation legend ---------------------------------

test('buildReport counts a recorded decision as known-intentional', t => {
    const md = build({
        gaps: [blockGap(2, 2), blockGap(4, 4)],
        known: [knownOf('accept')],
    });

    // One of two gaps decided, so one remains actionable.
    t.true(md.includes('Accepted: 1 known-intentional · 1 actionable'));
    t.false(md.includes('owed a test ·'));
});

test('buildReport adds the owed count only when something is owed', t => {
    const md = build({
        gaps: [blockGap(2, 2), blockGap(4, 4)],
        known: [knownOf('test')],
    });

    // `owed a test` is not the same state as accepted: the reason is understood
    // and the test is still missing, so it stays in `actionable`.
    t.true(md.includes('Accepted: 0 known-intentional · 2 actionable · 1 owed a test'));
});

test('buildReport explains the decision markers when a gap carries one', t => {
    const md = build({ known: [knownOf('accept')] });

    t.true(md.includes('records a decision from the annotation file'));
    t.true(md.includes('records the other half of that decision'));
});

test('buildReport leaves the decision markers out when none is recorded', t => {
    // `hasAnnotations` is `accepted > 0`, not `labeled.length > 0`: an owed gap
    // gets the `Accepted:` line above but not this bullet, because the bullet
    // explains `known:` — a word the document does not print in that case.
    t.false(build().includes('records a decision from the annotation file'));
    t.false(build({ known: [knownOf('test')] }).includes('records a decision from the annotation file'));
});

// --- Ignore directives: --------------------------------------------------
//
// Every test below renders a file with no gaps on purpose. The line under test
// lives in the header, which `buildReport` writes before it enters the
// per-file loop; a file with gaps drags `renderRegion` and `ignoreNote` into
// the call, and those read more of an `IgnoreStatus` than the summary does.
// The summary itself needs one field, `status` — the same decision
// `summarizeIgnores` makes. Testing the header through the snippet renderer
// proved nothing about the header and broke on a field it never reads.

test('buildReport counts every verdict of an ignore directive', t => {
    const md = build({
        gaps: [],
        file: {
            ignoreStatuses: /** @type {any} */ ([
                { status: 'applied' },
                { status: 'adjacent' },
                { status: 'ineffective' },
                { status: 'undetermined' },
            ]),
        },
    });

    t.true(
        md.includes(
            'Ignore directives: 4 directives · 1 applied · 1 adjacent · 1 ineffective · ' +
                '1 without a line extent'
        )
    );
});

test('buildReport drops the verdicts that did not occur', t => {
    // One directive, applied: the singular is used and every optional clause
    // is absent. A stray `· 0 adjacent` would read as a finding.
    const md = build({ gaps: [], file: { ignoreStatuses: /** @type {any} */ ([{ status: 'applied' }]) } });

    t.true(md.includes('Ignore directives: 1 directive · 1 applied'));
    t.false(md.includes('adjacent'));
    t.false(md.includes('without a line extent'));
});

test('buildReport calls out an ineffective directive in its own paragraph', t => {
    const md = build({
        gaps: [],
        file: { ignoreStatuses: /** @type {any} */ ([{ status: 'ineffective' }]) },
    });

    t.true(md.includes('> **Broken ignore directive:**'));
    t.true(md.includes('a gap is reported inside lines a directive'));
});

test('buildReport stays silent about broken directives when all worked', t => {
    const md = build({ gaps: [], file: { ignoreStatuses: /** @type {any} */ ([{ status: 'applied' }]) } });

    t.false(md.includes('Broken ignore directive'));
});

// --- Unused annotations --------------------------------------------------

test('buildReport warns about an annotation that claims nothing', t => {
    // Either the gap closed or the slug drifted; in both cases a decision in
    // the file has silently stopped applying, and the reader is the only one
    // who can tell which.
    const md = build({
        report: { unusedAnnotations: [{ source: 'hash abcd1234', reason: 'closed' }] },
    });

    t.true(md.includes('> **Unused annotations:** 1 entry matches no gap'));
    t.true(md.includes('`hash abcd1234`'));
    t.true(md.includes('the decision silently stopped applying'));
});

test('buildReport pluralises several unused annotations', t => {
    const md = build({
        report: {
            unusedAnnotations: [
                { source: 'hash abcd', reason: 'closed' },
                { source: 'src/*#gone', reason: 'drifted' },
            ],
        },
    });

    t.true(md.includes('2 entries match no gap'));
    t.true(md.includes('`hash abcd`, `src/*#gone`'));
});

// --- the blank line after the summaries ---------------------------------

test('buildReport separates the summaries from the table with one blank line', t => {
    // The blank belongs to the summary block, not to each sentence: pushing it
    // per branch glued the timestamp to `Dirty` and doubled the gap elsewhere.
    const md = build({ report: { diff: diffOf() } });

    t.true(md.includes('3 open\n\n| Metric | Covered | Total | Percent |'));
});

// --- Dirty: on a large list ---------------------------------------------

test('buildReport names up to five changed files', t => {
    const md = build({
        report: {
            provenance: {
                revision: 'abc1234',
                dirty: ['a.js', 'b.js', 'c.js', 'd.js', 'e.js'],
                generated: null,
            },
        },
    });

    t.true(md.includes('Dirty: 5 file(s) — `a.js`, `b.js`, `c.js`, `d.js`, `e.js`'));
});

test('buildReport counts directories instead of naming six files', t => {
    // Past the threshold the list is scrollback: the useful fact is where the
    // work is, and the line has to stay one line so that everything downstream
    // — including a person scrolling — reads it as one.
    //
    // Asserted on the line itself, not on the document. `src/a.js` is the file
    // under test, so it appears again as its own `##` heading; a
    // whole-document `includes` asks "is this name anywhere" and answers yes
    // for a reason that has nothing to do with the branch.
    const md = build({
        report: {
            provenance: {
                revision: 'abc1234',
                dirty: [
                    'src/a.js',
                    'src/b.js',
                    'src/c.js',
                    'tests/d.js',
                    'tests/e.js',
                    'root.js',
                ],
                generated: null,
            },
        },
    });

    const dirty = md.split('\n').find(line => line.startsWith('Dirty:'));

    t.is(dirty, 'Dirty: 6 file(s) — src/ 3 · tests/ 2 · ./ 1');
});

test('buildReport normalises Windows separators in the dirty list', t => {
    const md = build({
        report: {
            provenance: {
                revision: 'abc1234',
                dirty: ['src\\a.js', 'src\\b.js', 'src\\c.js', 'src\\d.js', 'src\\e.js', 'src\\f.js'],
                generated: null,
            },
        },
    });

    t.true(md.includes('src/ 6'));
    t.false(md.includes('src\\'));
});

test('buildReport breaks a tie in the dirty counts alphabetically', t => {
    // Three directories with two files each: the count comparator answers 0 for
    // every pair, so the alphabetical fallback is the only thing ordering the
    // line. Without it two reports of the same tree could print `src/` and
    // `lib/` in either order.
    const md = build({
        report: {
            provenance: {
                revision: 'abc1234',
                dirty: ['src/a.js', 'src/b.js', 'lib/c.js', 'lib/d.js', 'x/e.js', 'x/f.js'],
                generated: null,
            },
        },
    });

    const dirty = md.split('\n').find(line => line.startsWith('Dirty:'));

    t.is(dirty, 'Dirty: 6 file(s) — lib/ 2 · src/ 2 · x/ 2');
});

test('buildReport tells a stray stop from a directive with no extent', t => {
    // `stop` names an extent, so calling it "without a line extent" described
    // the tool's reading instead of the source's mistake. `if`/`else`/`file`
    // really have none.
    const md = build({
        gaps: [],
        file: {
            ignoreStatuses: /** @type {any} */ ([
                { status: 'undetermined', range: { kind: 'if' } },
                { status: 'undetermined', range: { kind: 'stop' } },
            ]),
        },
    });

    t.true(md.includes('1 without a line extent · 1 stray stop'));
});

test('buildReport counts a status with no range as having no extent', t => {
    // The degradation `summarizeIgnores` already made: one field, `status`.
    // A missing `range` must not crash the header and must not be called a
    // stray stop, because nothing identified it as one.
    const md = build({ gaps: [], file: { ignoreStatuses: /** @type {any} */ ([{ status: 'undetermined' }]) } });

    t.true(md.includes('1 without a line extent'));
    t.false(md.includes('stray stop'));
});

test('buildReport keeps its blank line when only `owed` was printed', t => {
    // The sentence is printed for `accepted > 0 || owed > 0`, so the blank line
    // must key on the same pair. A gap that is owed but not accepted is the one
    // state where the two conditions disagreed, and the table lost its gap.
    const md = build({ known: [knownOf('test')] });

    t.true(md.includes('1 owed a test\n\n| Metric | Covered | Total | Percent |'));
});

test('buildReport does not stack two blank lines under a note', t => {
    // The unused-annotation note ends the summary block by itself, so the
    // block-level blank is the only other one allowed.
    const md = build({
        report: {
            diff: diffOf(),
            unusedAnnotations: [{ source: 'hash abcd1234', reason: 'closed' }],
        },
    });

    t.false(md.includes('\n\n\n'));
});

test('buildReport says when the branch metric outruns the bullets', t => {
    // `Branches 42/45` counts arms. A branch absorbed by an uncovered block
    // gets no bullet of its own, so one arm appears in the metric and in no
    // list — the only place where the arithmetic of this document does not
    // close, and the reason the note exists.
    const md = build({
        gaps: [blockGap(2, 2)],
        // The two arms the metric counts and the bullets do not name: without
        // this field the fixture describes a totals table that disagrees with
        // its own files, and the note correctly calls that a tool defect. The
        // point of the test is the normal case — an arm absorbed by a block —
        // so the counter that proves it has to be there.
        file: { droppedArms: 2, orphanArms: 0 },
        report: {
            totals: {
                statements: { covered: 4, total: 5 },
                branches: { covered: 41, total: 43 },
                functions: { covered: 1, total: 1 },
            },
        },
    });

    t.true(md.includes('> **2 uncovered branches have no bullet:**'));
});

test('buildReport says a mismatch is a defect, not a cause', t => {
    // Totals that no file in the list can explain. The note must not pick a
    // cause it cannot support: a document that names the wrong reason is worse
    // than one that says "this does not add up".
    const md = build({
        gaps: [blockGap(2, 2)],
        report: {
            totals: {
                statements: { covered: 4, total: 5 },
                branches: { covered: 41, total: 43 },
                functions: { covered: 1, total: 1 },
            },
        },
    });

    t.true(md.includes('that is a defect in this tool, not in the code'));
});

test('buildReport stays quiet when every arm has a bullet', t => {
    // Two missing arms, one bullet, and the metric agrees: a reconciliation
    // done in bullets would report one silent arm that the bullet names.
    const md = build({
        gaps: [
            {
                kind: 'branch',
                type: 'switch',
                line: 2,
                column: 0,
                arms: [
                    { arm: 1, line: 2, column: 0, endLine: 2, endColumn: 5, hits: 1 },
                    { arm: 2, line: 2, column: 6, endLine: 2, endColumn: 11, hits: 0 },
                    { arm: 3, line: 2, column: 12, endLine: 2, endColumn: 17, hits: 0 },
                ],
                missingArms: [2, 3],
            },
        ],
        report: {
            totals: {
                statements: { covered: 5, total: 5 },
                branches: { covered: 41, total: 43 },
                functions: { covered: 1, total: 1 },
            },
        },
    });

    t.false(md.includes('without a bullet'));
});