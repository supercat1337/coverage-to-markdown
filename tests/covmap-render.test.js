// @ts-check

/**
 * The index format: one gap, one line, no snippet.
 *
 * Two things are checked here and they are not the same size. Most tests pin a
 * single field, because a whole-document assertion tells you a line changed but
 * not which clause did. The last test pins the opposite — that the set of ids
 * here equals the set of ids in `covgaps` on the same fixtures — because the
 * one real risk of two renderers over one dataset is that they slowly stop
 * agreeing about what exists, and that is invisible in any per-field test.
 */

import test from 'ava';

import { buildReport } from '../src/json-report/report.js';
import { buildIndex } from '../src/covmap/render.js';
import { fixtureFile } from './helpers/fixtures.js';

// --- scaffolding --------------------------------------------------------

const ZERO_TOTALS = {
    statements: { covered: 0, total: 0 },
    branches: { covered: 0, total: 0 },
    functions: { covered: 0, total: 0 },
};

const CLEAN = { revision: null, dirty: [], generated: null };

/**
 * `buildIndex` with everything that has an obvious default filled in.
 * @param {object} [options]
 * @returns {string}
 */
function index(options = {}) {
    return buildIndex(
        /** @type {any} */ ({
            files: [],
            labeled: [],
            totals: ZERO_TOTALS,
            provenance: CLEAN,
            ...options,
        })
    );
}

/**
 * @param {import('../src/json-report/types.js').FileReport} file
 * @param {any} gap
 * @param {string} label
 * @param {object} [extra]
 * @returns {any}
 */
function gapItem(file, gap, label, extra = {}) {
    return { label, file, gap, ...extra };
}

/**
 * The one line that starts with this id.
 * @param {string} markdown
 * @param {string} id
 * @returns {string}
 */
function lineOf(markdown, id) {
    const line = markdown.split('\n').find(text => text.startsWith('- ' + id + ' · '));
    return line ?? '';
}

// --- header -------------------------------------------------------------

test('buildIndex: the first line declares the schema and the anchor rule', t => {
    const first = index().split('\n')[0];

    t.true(first.startsWith('# covmap schema 1'));
    t.true(first.includes('`⟵ after` disambiguates a repeated line'));
});

test('buildIndex: without anchors the declaration says nothing about them', t => {
    // The line describes the document that follows it. Mentioning a marker that
    // no line carries would send the reader looking for the fourth column.
    const first = index({ anchor: false }).split('\n')[0];

    t.is(first, '# covmap schema 1 · one gap per line');
});

test('buildIndex: the totals line counts gaps and says how many files hold them', t => {
    const file = fixtureFile({ displayPath: 'a.js', gaps: [] });
    const gap = { kind: 'block', start: 3, end: 3, statements: 2 };
    file.gaps.push(/** @type {any} */ (gap));

    const md = index({
        files: [file],
        labeled: [gapItem(file, gap, 'G1', { hash: 'aabbccdd' })],
        totals: {
            statements: { covered: 4, total: 5 },
            branches: { covered: 2, total: 3 },
            functions: { covered: 1, total: 1 },
        },
        anchor: false,
    });

    // `1 file`, not `2`: a file in scope with nothing wrong is not part of the
    // map. The `1 gap` / `1 file` nouns are singular here on purpose.
    t.true(
        md.includes('1 gap · 1 file · stmts 4/5 (80%) · br 2/3 (66.7%) · fn 1/1 (100%)')
    );
});

test('buildIndex: a metric with no total prints 0/0 instead of a division', t => {
    // A file with no executable code is legitimate, and `NaN%` in a header is
    // the kind of thing a reader reports as a bug in the tool.
    const md = index();

    t.true(md.includes('stmts 0/0'));
    t.false(md.includes('NaN'));
});

// --- state --------------------------------------------------------------

test('buildIndex: the state line reports the tree, not the revision', t => {
    const file = fixtureFile({ gaps: [] });

    const md = index({
        files: [file],
        provenance: { revision: 'a1b2c3d', dirty: ['src/a.js', 'src/b.js'], generated: null },
        freshness: { reportTime: null, stale: [], checked: 2 },
        anchor: false,
    });

    // `Revision` and `Generated` are deliberately absent: in a conversation the
    // reader has just run the command. `dirty` and `fresh` stay, because they
    // decide whether a line number still points at the code in hand.
    t.true(md.includes('dirty 2 · fresh'));
    t.false(md.includes('a1b2c3d'));
});

test('buildIndex: a stale tree is named as such', t => {
    const file = fixtureFile({ gaps: [] });

    const md = index({
        files: [file],
        freshness: { reportTime: null, stale: ['a.js'], checked: 2 },
        anchor: false,
    });

    t.true(md.includes('clean · stale 1'));
});

test('buildIndex: a comparison and the recorded decisions share the line', t => {
    const file = fixtureFile({ gaps: [] });

    const md = index({
        files: [file],
        diff: /** @type {any} */ ({
            mode: 'stable',
            baseline: { generated: null, revision: null, schema: 2 },
            new: [],
            closed: [{ file: 'a.js', label: 'G1', slug: 's', hash: 'deadbeef', line: 3 }],
            open: 7,
            accepted: 1,
        }),
        summary: { accepted: 2, actionable: 3, owed: 1 },
        anchor: false,
    });

    t.true(md.includes('since 1 closed · 0 new · 7 open · known 2 · owed 1'));
});

test('buildIndex: a decisions file that matches nothing is a warning line', t => {
    const file = fixtureFile({ gaps: [] });

    const md = index({
        files: [file],
        unused: [{ source: 'hash abcd', reason: 'gone' }],
        anchor: false,
    });

    t.true(
        md.includes('! 1 annotation matches no gap — a recorded decision stopped applying')
    );
});

// --- one gap, one line --------------------------------------------------

test('buildIndex: a block gap line, clause by clause', t => {
    const gap = { kind: 'block', start: 3, end: 3, statements: 2 };
    const file = fixtureFile({ gaps: [], functions: [] });
    file.gaps.push(/** @type {any} */ (gap));

    const md = index({
        files: [file],
        labeled: [gapItem(file, gap, 'G1', { hash: 'aabbccdd' })],
        anchor: false,
    });

    // id · address · owner · kind. The id comes first because it is the only
    // field that can be quoted back at the tool across runs; `G1` moves.
    t.is(lineOf(md, 'aabbccdd'), '- aabbccdd · 3 · in module scope · block 2 stmts');
});

test('buildIndex: a block range prints both ends, a one-line block does not', t => {
    const range = { kind: 'block', start: 3, end: 9, statements: 4 };
    const single = { kind: 'block', start: 3, end: 3, statements: 1 };
    const file = fixtureFile({ gaps: [], functions: [] });
    file.gaps.push(/** @type {any} */ (range), /** @type {any} */ (single));

    const md = index({
        files: [file],
        labeled: [
            gapItem(file, range, 'G1', { hash: 'aaaaaaaa' }),
            gapItem(file, single, 'G2', { hash: 'bbbbbbbb' }),
        ],
        anchor: false,
    });

    t.true(lineOf(md, 'aaaaaaaa').includes(' · 3–9 · '));
    t.true(lineOf(md, 'bbbbbbbb').includes(' · 3 · '));
});

test('buildIndex: a column appears only when two branches share the line', t => {
    const first = {
        kind: 'branch',
        type: 'if',
        line: 5,
        column: 4,
        arms: [{ arm: 1, line: 5, column: 4, endLine: 5, endColumn: 9, hits: 0 }],
        missingArms: [1],
    };
    const second = {
        kind: 'branch',
        type: 'if',
        line: 5,
        column: 24,
        arms: [{ arm: 1, line: 5, column: 24, endLine: 5, endColumn: 29, hits: 0 }],
        missingArms: [1],
    };
    const alone = {
        kind: 'branch',
        type: 'if',
        line: 8,
        column: 4,
        arms: [{ arm: 1, line: 8, column: 4, endLine: 8, endColumn: 9, hits: 0 }],
        missingArms: [1],
    };

    const file = fixtureFile({ gaps: [], functions: [], sourceLines: Array(10).fill('x();') });
    file.gaps.push(
        /** @type {any} */ (first),
        /** @type {any} */ (second),
        /** @type {any} */ (alone)
    );

    const md = index({
        files: [file],
        labeled: [
            gapItem(file, first, 'G1', { hash: '11111111' }),
            gapItem(file, second, 'G2', { hash: '22222222' }),
            gapItem(file, alone, 'G3', { hash: '33333333' }),
        ],
        anchor: false,
    });

    // The same rule the report uses: a redundant column on every line trains
    // the reader to skip the number, and then the one that matters is skipped.
    t.true(lineOf(md, '11111111').includes(' · 5,4 · '));
    t.true(lineOf(md, '22222222').includes(' · 5,24 · '));
    t.true(lineOf(md, '33333333').includes(' · 8 · '));
});

test('buildIndex: an owned gap is named, and so is its span', t => {
    const gap = { kind: 'block', start: 4, end: 4, statements: 1 };
    const file = fixtureFile({
        gaps: [],
        functions: [{ name: 'renderGapLine', startLine: 2, endLine: 9, declLine: 2 }],
    });
    file.gaps.push(/** @type {any} */ (gap));

    const md = index({
        files: [file],
        labeled: [gapItem(file, gap, 'G1', { hash: 'aabbccdd' })],
        anchor: false,
    });

    // The span is not decoration: it is the range the anchor is searched in.
    t.true(lineOf(md, 'aabbccdd').includes(' · in `renderGapLine` 2–9 · '));
});

test('buildIndex: a short function is still the owner', t => {
    // Ownership and snippet-cutting answer different questions. The report cut
    // to functions of eight lines or more; an index has nothing to cut, so a
    // three-line function is named rather than declared absent.
    const gap = { kind: 'block', start: 2, end: 2, statements: 1 };
    const file = fixtureFile({
        gaps: [],
        functions: [{ name: 'off', startLine: 1, endLine: 3, declLine: 1 }],
    });
    file.gaps.push(/** @type {any} */ (gap));

    const md = index({
        files: [file],
        labeled: [gapItem(file, gap, 'G1', { hash: 'aabbccdd' })],
        anchor: false,
    });

    t.true(lineOf(md, 'aabbccdd').includes('in `off` 1–3'));
});

test('buildIndex: branch roles are named, not counted', t => {
    const thenSide = {
        kind: 'branch',
        type: 'if',
        line: 4,
        column: 4,
        arms: [{ arm: 1, line: 4, column: 4, endLine: 4, endColumn: 9, hits: 0 }],
        missingArms: [1],
    };
    const deadBoth = {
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
    const twoOfThree = {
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

    const file = fixtureFile({ gaps: [], functions: [], sourceLines: Array(12).fill('x();') });
    file.gaps.push(
        /** @type {any} */ (thenSide),
        /** @type {any} */ (deadBoth),
        /** @type {any} */ (twoOfThree)
    );

    const md = index({
        files: [file],
        labeled: [
            gapItem(file, thenSide, 'G1', { hash: '11111111' }),
            gapItem(file, deadBoth, 'G2', { hash: '22222222' }),
            gapItem(file, twoOfThree, 'G3', { hash: '33333333' }),
        ],
        anchor: false,
    });

    t.true(lineOf(md, '11111111').includes('then side'));
    // The whole branch is dead code, which is a different fix from a half-tested
    // one — so it is said, not counted.
    t.true(lineOf(md, '22222222').includes('no arm ever executed'));
    t.true(lineOf(md, '33333333').includes('arms 2, 3 of 3'));
});

test('buildIndex: an operand is recovered together with its source text', t => {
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
    const file = fixtureFile({ gaps: [], functions: [], sourceLines: ['const x = a && b;'] });
    file.gaps.push(/** @type {any} */ (gap));

    const md = index({
        files: [file],
        labeled: [gapItem(file, gap, 'G1', { hash: 'aabbccdd' })],
        anchor: false,
    });

    // The operator is not in the JSON; it is the text between two arm
    // positions. This is the fact the index exists for — no source shows it.
    t.true(lineOf(md, 'aabbccdd').includes('right operand of `&&` (b)'));
});

test('buildIndex: a phantom line says so, because it is noise', t => {
    const gap = {
        kind: 'branch',
        type: 'if',
        line: 2,
        column: 0,
        arms: [{ arm: 1, line: 2, column: 0, endLine: 2, endColumn: 1, hits: 0 }],
        missingArms: [1],
    };
    const file = fixtureFile({ gaps: [], functions: [], sourceLines: ['a();', '', 'b();'] });
    file.gaps.push(/** @type {any} */ (gap));

    const md = index({
        files: [file],
        labeled: [gapItem(file, gap, 'G1', { hash: 'aabbccdd' })],
        anchor: false,
    });

    t.true(lineOf(md, 'aabbccdd').includes('· phantom'));
});

test('buildIndex: a punctuation-only block is distinguished from a dead path', t => {
    const gap = { kind: 'block', start: 4, end: 4, statements: 1, synthetic: true };
    const file = fixtureFile({ gaps: [], functions: [] });
    file.gaps.push(/** @type {any} */ (gap));

    const md = index({
        files: [file],
        labeled: [gapItem(file, gap, 'G1', { hash: 'aabbccdd' })],
        anchor: false,
    });

    // "You forgot a path" and "v8 counts this brace as a statement" are
    // different jobs, and only one of them can move a number.
    t.true(lineOf(md, 'aabbccdd').includes('block 1 stmt · punctuation only'));
});

test('buildIndex: a recorded decision is marked without repeating its reason', t => {
    const accepted = { kind: 'block', start: 3, end: 3, statements: 1 };
    const owed = { kind: 'block', start: 5, end: 5, statements: 1 };
    const file = fixtureFile({ gaps: [], functions: [] });
    file.gaps.push(/** @type {any} */ (accepted), /** @type {any} */ (owed));

    const md = index({
        files: [file],
        labeled: [
            gapItem(file, accepted, 'G1', {
                hash: '11111111',
                known: { reason: 'validated a frame up', action: 'accept', source: 'hash 1111' },
            }),
            gapItem(file, owed, 'G2', {
                hash: '22222222',
                known: { reason: 'needs a negative test', action: 'test', source: 'hash 2222' },
            }),
        ],
        anchor: false,
    });

    t.true(lineOf(md, '11111111').endsWith('· known'));
    // `owed a test` is the only one of the two that means "do it", so it is
    // spelled out while the other is compressed to a word.
    t.true(lineOf(md, '22222222').endsWith('· owed a test'));
    t.false(md.includes('validated a frame up'));
});

// --- anchor -------------------------------------------------------------

test('buildIndex: the anchor is printed by default and dropped on request', t => {
    const gap = { kind: 'block', start: 2, end: 2, statements: 1 };
    const file = fixtureFile({
        gaps: [],
        functions: [{ name: 'run', startLine: 1, endLine: 4, declLine: 1 }],
        sourceLines: ['function run() {', '  start();', '  finish();', '}'],
    });
    file.gaps.push(/** @type {any} */ (gap));

    const labeled = [gapItem(file, gap, 'G1', { hash: 'aabbccdd' })];

    t.true(index({ files: [file], labeled }).includes('anchor `start();`'));
    t.false(
        lineOf(index({ files: [file], labeled, anchor: false }), 'aabbccdd').includes('anchor')
    );
});

test('buildIndex: --max-anchor reaches the fragment', t => {
    const gap = { kind: 'block', start: 1, end: 1, statements: 1 };
    const file = fixtureFile({
        gaps: [],
        functions: [],
        sourceLines: ['  const value = computeSomething(alpha, beta, gamma, delta);'],
    });
    file.gaps.push(/** @type {any} */ (gap));

    const md = index({
        files: [file],
        labeled: [gapItem(file, gap, 'G1', { hash: 'aabbccdd' })],
        maxAnchor: 20,
    });

    const line = lineOf(md, 'aabbccdd');
    const quoted = /anchor `([^`]+)`/.exec(line);

    t.not(quoted, null);
    t.true(/** @type {RegExpExecArray} */ (quoted)[1].length <= 20);
});

// --- section shape ------------------------------------------------------

test('buildIndex: a file heading says how many gaps it holds', t => {
    const gap = { kind: 'block', start: 3, end: 3, statements: 1 };
    const file = fixtureFile({ displayPath: 'src/a.js', gaps: [] });
    file.gaps.push(/** @type {any} */ (gap));

    const md = index({
        files: [file],
        labeled: [gapItem(file, gap, 'G1', { hash: 'aabbccdd' })],
        anchor: false,
    });

    t.true(md.includes('## src/a.js · 1 gap'));
});

test('buildIndex: a file with no gaps gets no section at all', t => {
    // An empty heading reads as "this file has nothing to do", which is true,
    // and costs a line to say nothing — the header already counted the files.
    const clean = fixtureFile({ displayPath: 'src/clean.js', gaps: [] });

    const md = index({ files: [clean], anchor: false });

    t.false(md.includes('## src/clean.js'));
});

test('buildIndex: never-called functions follow the gap sections', t => {
    const file = fixtureFile({ displayPath: 'src/a.js', gaps: [] });
    file.uncoveredFunctions.push({ name: 'off', line: 48 }, { name: 'ghost', line: null });

    const md = index({ files: [file], anchor: false });

    // No arm, no block, no stable id: a function with a zero counter has no
    // identity to key a line on, so it is listed rather than folded in.
    t.true(md.includes('## never called'));
    t.true(md.includes('- src/a.js:48 · `off`'));
    t.true(md.includes('- src/a.js · `ghost` · line unknown'));
});

test('buildIndex: a labelled gap whose file is absent is an error, not a silence', t => {
    // The invariant the format rests on. Losing a gap to a key mismatch would
    // make the index quietly disagree with the report, and only a reader who
    // counted the header would notice.
    const listed = fixtureFile({ displayPath: 'src/listed.js', gaps: [] });
    const orphan = fixtureFile({ displayPath: 'src/orphan.js', gaps: [] });

    t.throws(
        () =>
            index({
                files: [listed],
                labeled: [gapItem(orphan, { kind: 'block', start: 3, end: 3, statements: 1 }, 'G1')],
            }),
        { message: /1 gap\(s\) labelled but 0 rendered/ }
    );
});

// --- the two renderers agree --------------------------------------------

test('buildIndex and buildReport name the same gaps', t => {
    // The one real risk of two renderers over one dataset is slow divergence:
    // the index mentions a gap the report never prints, or drops one it does.
    // Per-field tests cannot see that, because each side is self-consistent.
    const first = { kind: 'block', start: 2, end: 2, statements: 1 };
    const second = {
        kind: 'branch',
        type: 'if',
        line: 4,
        column: 4,
        arms: [{ arm: 1, line: 4, column: 4, endLine: 4, endColumn: 9, hits: 0 }],
        missingArms: [1],
    };

    const file = fixtureFile({
        path: '/repo/src/a.js',
        displayPath: 'a.js',
        gaps: [],
        functions: [{ name: 'run', startLine: 1, endLine: 9, declLine: 1 }],
        sourceLines: ['function run() {', '  a();', '  b();', '  if (x) c();', '  d();', '}'],
    });
    file.gaps.push(/** @type {any} */ (first), /** @type {any} */ (second));

    const labeled = /** @type {any} */ ([
        gapItem(file, first, 'G1', { hash: '11111111', slug: 'a.js#run:block' }),
        gapItem(file, second, 'G2', { hash: '22222222', slug: 'a.js#run:then' }),
    ]);

    const totals = {
        statements: { covered: 4, total: 5 },
        branches: { covered: 1, total: 2 },
        functions: { covered: 1, total: 1 },
    };

    const indexed = index({ files: [file], labeled, totals, anchor: false });
    const reported = buildReport({
        title: 'Coverage gaps',
        reportDisplay: 'coverage/coverage-final.json',
        scopeText: 'all files · 1 file',
        files: [file],
        labeled,
        totals,
        contextLines: 2,
        maxLines: 80,
        highlight: 'comment',
        provenance: CLEAN,
    });

    const fromIndex = [...indexed.matchAll(/^- ([0-9a-f]{8}) · /gm)].map(match => match[1]);
    const fromReport = [...reported.matchAll(/· id `([0-9a-f]{8})`/g)].map(match => match[1]);

    t.deepEqual(fromIndex.sort(), fromReport.sort());
    t.deepEqual(fromIndex.sort(), ['11111111', '22222222']);
});

// --- fields with no value to show --------------------------------------

test('buildIndex: a gap with no id prints its label instead', t => {
    // `--source` on a baseline-less run still has `G1`; the id column must not
    // print `undefined` when `decorateLabels` did not run.
    const gap = { kind: 'block', start: 3, end: 3, statements: 1 };
    const file = fixtureFile({ gaps: [], functions: [] });
    file.gaps.push(/** @type {any} */ (gap));

    const md = index({
        files: [file],
        labeled: [gapItem(file, gap, 'G1')],
        anchor: false,
    });

    t.true(md.includes('- G1 · '));
    t.false(md.includes('undefined'));
});

test('buildIndex: an owner with an empty name is anonymous', t => {
    const gap = { kind: 'block', start: 2, end: 2, statements: 1 };
    const file = fixtureFile({
        gaps: [],
        functions: [{ name: '', startLine: 1, endLine: 3, declLine: 1 }],
    });
    file.gaps.push(/** @type {any} */ (gap));

    const md = index({
        files: [file],
        labeled: [gapItem(file, gap, 'G1', { hash: 'aabbccdd' })],
        anchor: false,
    });

    t.true(lineOf(md, 'aabbccdd').includes('anonymous'));
});

test('buildIndex: a file with no source says the anchor is unavailable', t => {
    const gap = { kind: 'block', start: 2, end: 2, statements: 1 };
    const file = fixtureFile({ gaps: [], functions: [], sourceLines: [] });
    file.gaps.push(/** @type {any} */ (gap));

    const md = index({
        files: [file],
        labeled: [gapItem(file, gap, 'G1', { hash: 'aabbccdd' })],
    });

    // Not `anchor \`\`` and not a silent omission: the reader must be able to
    // tell "no fragment was needed" from "no source was read".
    t.true(lineOf(md, 'aabbccdd').includes('anchor ? (no source)'));
});

test('buildIndex: two unused annotations are plural', t => {
    const file = fixtureFile({ gaps: [] });

    const md = index({
        files: [file],
        unused: [
            { source: 'hash aaaa', reason: 'gone' },
            { source: 'hash bbbb', reason: 'gone' },
        ],
        anchor: false,
    });

    t.true(md.includes('2 annotations match no gap'));
});

test('buildIndex: a provenance without a dirty list is clean', t => {
    const file = fixtureFile({ gaps: [] });

    const md = index({
        files: [file],
        provenance: { revision: null, generated: null },
        anchor: false,
    });

    t.true(md.includes('clean'));
});

test('buildIndex: a single arm is rendered as the report renders it', t => {
    // The same fixture as `render › renderGapLine: a generic role with an
    // operand drops the role`, deliberately. The index and the report now share
    // the judgement in `kind.js`, and this is the test that would notice if they
    // stopped agreeing about a one-armed c8 entry — the case that produced
    // `arm 1 of 1` in one document and `(`: String(error)`)` in the other.
    const gap = {
        kind: 'branch',
        type: 'branch',
        line: 2,
        column: 4,
        arms: [{ arm: 1, line: 2, column: 4, endLine: 2, endColumn: 20, hits: 0 }],
        missingArms: [1],
    };
    const file = fixtureFile({
        gaps: [],
        functions: [],
        sourceLines: ['x', 'foo : String(error)'],
    });
    file.gaps.push(/** @type {any} */ (gap));

    const md = index({
        files: [file],
        labeled: [gapItem(file, gap, 'G1', { hash: 'aabbccdd' })],
        anchor: false,
    });

    const line = lineOf(md, 'aabbccdd');
    t.true(line.includes('(: String(error))'));
    // The count is vacuous for a record that has one entry by construction, and
    // it is what the two documents disagreed about.
    t.false(line.includes('of 1'));
});

test('buildIndex: a one-armed istanbul branch keeps its role', t => {
    // The regression the fixture above caught: `arms.length < 2` was used as the
    // marker for c8 data, and it erased `then side` from every single-armed
    // istanbul gap. The type distinguishes the two producers; the count does not.
    const gap = {
        kind: 'branch',
        type: 'if',
        line: 4,
        column: 4,
        arms: [{ arm: 1, line: 4, column: 4, endLine: 4, endColumn: 9, hits: 0 }],
        missingArms: [1],
    };
    const file = fixtureFile({ gaps: [], functions: [], sourceLines: Array(8).fill('x();') });
    file.gaps.push(/** @type {any} */ (gap));

    const md = index({
        files: [file],
        labeled: [gapItem(file, gap, 'G1', { hash: 'aabbccdd' })],
        anchor: false,
    });

    t.true(lineOf(md, 'aabbccdd').includes('then side'));
});