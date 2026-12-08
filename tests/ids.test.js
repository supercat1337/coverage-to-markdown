// @ts-check

/**
 * Stable identity: the slug, the hash and the ordinal.
 *
 * The property under test is not "the string looks right" but "the string does
 * not move": the same gap, reformatted, one thousand lines lower, must produce
 * the same hash. Every test that looks like it is asserting a format is really
 * asserting that.
 *
 * `shortRole` is not exported, so it is reached through `roleSlug` — which is
 * the right direction anyway: the private function exists to serve one caller,
 * and a test that went around it would pass while `roleSlug` passed the wrong
 * descriptor.
 */

import test from 'ava';

import {
    HASH_LENGTH,
    decorateLabels,
    gapHash,
    gapSlug,
    ownerSlug,
    roleSlug,
    shortRole,
} from '../src/json-report/ids.js';
import { blockGap, branchArm, fixtureFile } from './helpers/fixtures.js';

/**
 * A branch gap of the given shape.
 * @param {object} [overrides]
 * @returns {any}
 */
function branchGap(overrides = {}) {
    return {
        kind: 'branch',
        type: 'if',
        line: 1,
        column: 0,
        arms: [branchArm(1, 1, 0, 1, 0), branchArm(2, 1, 2, 3, 0)],
        missingArms: [1],
        ...overrides,
    };
}

// --- HASH_LENGTH ---------------------------------------------------------

test('HASH_LENGTH is eight hex digits', t => {
    t.is(HASH_LENGTH, 8);
});

// --- baseName, through gapSlug ------------------------------------------

test('gapSlug: the file name is the last segment', t => {
    const file = fixtureFile({ path: '/repo/src/a.js' });

    t.is(gapSlug(file, blockGap(3, 3)), 'a.js#module:block');
});

test('gapSlug: a Windows path yields the same slug as a POSIX one', t => {
    // `baseName` normalises the separator before splitting, so one baseline
    // serves a repository checked out on both machines.
    const posix = fixtureFile({ path: '/repo/src/a.js' });
    const windows = fixtureFile({ path: 'C:\\repo\\src\\a.js' });

    t.is(gapSlug(windows, blockGap(3, 3)), gapSlug(posix, blockGap(3, 3)));
});

test('gapSlug: a path with no name falls back to `source`', t => {
    // An empty path splits to `['']`, and the last segment is the empty string.
    // `|| 'source'` keeps the slug from starting with `#`.
    const file = fixtureFile({ path: '', functions: [] });

    t.is(gapSlug(file, blockGap(3, 3)), 'source#module:block');
});

// --- ownerSlug -----------------------------------------------------------

test('ownerSlug: no enclosing function is `module`', t => {
    t.is(ownerSlug(fixtureFile({ functions: [] }), 3), 'module');
});

// --- roleSlug: the block case -------------------------------------------

test('roleSlug: every block gap is `block`', t => {
    t.is(roleSlug(fixtureFile(), blockGap(3, 5)), 'block');
});

// --- roleSlug: how many arms are missing --------------------------------

test('roleSlug: every arm missing is `all-arms`, never a list', t => {
    // The key must not grow with the size of a `switch`, so a three-arm branch
    // with all three missing says the same word as a two-arm one.
    const file = fixtureFile({ sourceLines: null });
    const gap = branchGap({ missingArms: [1, 2] });

    t.is(roleSlug(file, gap), 'all-arms');
});

test('roleSlug: several missing arms are joined', t => {
    const file = fixtureFile({ sourceLines: null });
    const gap = branchGap({
        arms: [branchArm(1, 1, 0, 1, 0), branchArm(2, 1, 2, 3, 0), branchArm(3, 1, 4, 5, 0)],
        missingArms: [2, 3],
    });

    t.is(roleSlug(file, gap), 'arms-2-3');
});

// --- roleSlug: one missing arm ------------------------------------------

test('roleSlug: the first arm of an `if` is the then side', t => {
    const file = fixtureFile({ sourceLines: null });

    t.is(roleSlug(file, branchGap({ missingArms: [1] })), 'then');
});

test('roleSlug: the second arm of an `if` is the else side', t => {
    const file = fixtureFile({ sourceLines: null });

    t.is(roleSlug(file, branchGap({ missingArms: [2] })), 'else');
});

test('roleSlug: a `switch` arm keeps its number', t => {
    const file = fixtureFile({ sourceLines: null });
    const gap = branchGap({ type: 'switch', missingArms: [2] });

    t.is(roleSlug(file, gap), 'case-2');
});

test('roleSlug: a missing arm past the end of the list is just `arm`', t => {
    // Not a shape v8 produces — a hand-built fixture can still ask for it, and
    // the fallback has to name something instead of reading `.role` off
    // `undefined`.
    const file = fixtureFile({ sourceLines: null });
    const gap = branchGap({ missingArms: [3] });

    t.is(roleSlug(file, gap), 'arm');
});

test('roleSlug: a gap with no recognisable shape keeps its arm number', t => {
    // `binary-expr` with no source to read an operator from: nothing in
    // `armDescriptors` matches, so the role is `arm 1 of 2` and `shortRole`
    // turns it into a slug.
    const file = fixtureFile({ sourceLines: null });
    const gap = branchGap({ type: 'binary-expr', missingArms: [1] });

    t.regex(roleSlug(file, gap), /^arm-\d+-of-2$/);
});

// --- roleSlug: the operand roles ---------------------------------------

test('roleSlug: `??` keeps the table slug', t => {
    // This test used to expect `lhs-operand` and to explain the fallback as
    // `matchOperator` returning a bare `?`. The explanation was wrong, and this
    // assertion is what disproved it: the operator arrives intact and the table
    // is reached, so what `shortRole` was losing was the backticks around it.
    // The failure that flipped this line is the same one that proved the theory
    // wrong, which is why the note stays rather than being deleted.
    const file = fixtureFile({ sourceLines: ['const x = a ?? b;'] });
    const gap = {
        kind: 'branch',
        type: 'binary-expr',
        line: 1,
        column: 10,
        arms: [branchArm(1, 1, 10, 11, 0), branchArm(2, 1, 15, 16, 0)],
        missingArms: [1],
    };

    t.is(roleSlug(file, gap), 'lhs-nullish');
});

test('roleSlug: optional chaining names the side, not an operand', t => {
    const file = fixtureFile({ sourceLines: ['const y = a?.b;'] });
    const gap = {
        kind: 'branch',
        type: 'binary-expr',
        line: 1,
        column: 10,
        arms: [branchArm(1, 1, 10, 11, 0), branchArm(2, 1, 13, 14, 0)],
        missingArms: [1],
    };

    t.is(roleSlug(file, gap), 'lhs-optchain');
});

test('roleSlug: an operand role names its operator', t => {
    // Both sides, because `operand[1] === 'left' ? 'lhs' : 'rhs'` has two arms.
    // Before the fix both answered `-operand`: the role arrives as
    // "right operand of `&&`", the table is keyed by the bare operator, and
    // `slugify` reduced the wrapped text to the empty string, so the lookup
    // failed before it was ever read. The twenty entries were unreachable from
    // any input, and no test could tell that apart from a small table.
    const file = fixtureFile({ sourceLines: ['const x = a && b;'] });
    const gap = {
        kind: 'branch',
        type: 'binary-expr',
        line: 1,
        column: 10,
        arms: [branchArm(1, 1, 10, 11, 0), branchArm(2, 1, 15, 16, 0)],
        missingArms: [1],
    };

    t.is(roleSlug(file, gap), 'lhs-and');
    t.is(roleSlug(file, { ...gap, missingArms: [2] }), 'rhs-and');
});

// --- gapHash -------------------------------------------------------------

test('gapHash is eight lowercase hex digits', t => {
    t.regex(gapHash('src/a.js', 'a.js#module:block', 1), /^[0-9a-f]{8}$/);
});

test('gapHash is deterministic', t => {
    t.is(gapHash('src/a.js', 'a.js#module:block', 1), gapHash('src/a.js', 'a.js#module:block', 1));
});

test('gapHash separates the three parts of its input', t => {
    // Without the newline separators `('ab','c')` and `('a','bc')` would hash
    // the same string and two different gaps would answer to one citation.
    const base = gapHash('src/a.js', 'a.js#module:block', 1);

    t.not(base, gapHash('src/a.js', 'a.js#module:block', 2));
    t.not(base, gapHash('src/b.js', 'a.js#module:block', 1));
    t.not(base, gapHash('src/a.js', 'a.js#module:then', 1));
    t.not(gapHash('src/ab.js', 'c', 1), gapHash('src/a.js', 'bc', 1));
});

// --- decorateLabels ------------------------------------------------------

test('decorateLabels adds a slug and a hash and keeps the label', t => {
    const file = fixtureFile({ gaps: [] });
    const [item] = decorateLabels([{ label: 'G7', file, gap: blockGap(3, 3) }]);

    t.is(item.label, 'G7');
    t.is(item.slug, 'a.js#module:block');
    t.regex(item.hash, /^[0-9a-f]{8}$/);
    t.is(item.file, file);
});

test('decorateLabels numbers gaps sharing one slug', t => {
    // Two `catch` blocks in the same file reduce to the same slug, and the
    // ordinal is what tells them apart — inside the hash, not in the printed
    // name, so the slug stays readable.
    const file = fixtureFile({ gaps: [] });
    const labeled = decorateLabels([
        { label: 'G1', file, gap: blockGap(3, 3) },
        { label: 'G2', file, gap: blockGap(40, 40) },
    ]);

    t.deepEqual(
        labeled.map(item => item.slug),
        ['a.js#module:block', 'a.js#module:block']
    );
    t.not(labeled[0].hash, labeled[1].hash);
});

test('decorateLabels gives a gap the same hash after it moves', t => {
    // The whole point of the module, stated as an assertion: a line shift is not
    // a different gap.
    const file = fixtureFile({ gaps: [] });
    const before = decorateLabels([{ label: 'G1', file, gap: blockGap(3, 3) }])[0];
    const after = decorateLabels([{ label: 'G1', file, gap: blockGap(300, 300) }])[0];

    t.is(after.hash, before.hash);
});

test('decorateLabels counts ordinals per file and per slug', t => {
    // `path` and `displayPath` are both overridden on purpose: the slug takes
    // its file name from `path`, while the ordinal key uses `displayPath`. A
    // fixture that sets only one of them tests neither.
    const first = fixtureFile({ path: '/repo/src/a.js', displayPath: 'src/a.js', gaps: [] });
    const second = fixtureFile({ path: '/repo/src/b.js', displayPath: 'src/b.js', gaps: [] });

    const labeled = decorateLabels([
        { label: 'G1', file: first, gap: blockGap(3, 3) },
        { label: 'G2', file: second, gap: blockGap(3, 3) },
        { label: 'G3', file: first, gap: blockGap(9, 9) },
    ]);

    t.is(labeled[0].hash, gapHash('src/a.js', 'a.js#module:block', 1));
    t.is(labeled[1].hash, gapHash('src/b.js', 'b.js#module:block', 1));
    t.is(labeled[2].hash, gapHash('src/a.js', 'a.js#module:block', 2));
});

test('decorateLabels of nothing is nothing', t => {
    t.deepEqual(decorateLabels([]), []);
});

test('ownerSlug: a name that slugifies to nothing is anonymous', t => {
    // `slugify` strips every non-alphanumeric character, so a span whose name is
    // all symbols reduces to the empty string. Without the fallback the slug
    // would read `a.js#:block` — a separator followed by nothing.
    const file = fixtureFile({
        functions: [{ name: '$$$', startLine: 1, endLine: 9, declLine: 1 }],
    });

    t.is(ownerSlug(file, 2), 'anonymous');
});

test('roleSlug: the right half of `?.` is `rhs-optchain`', t => {
    // The first arm has no operator before it, so its side defaults to `left`;
    // the second one does, and that is the only way `'rhs'` is reached.
    const file = fixtureFile({ sourceLines: ['const y = a?.b;'] });
    const gap = {
        kind: 'branch',
        type: 'binary-expr',
        line: 1,
        column: 10,
        arms: [branchArm(1, 1, 10, 11, 0), branchArm(2, 1, 13, 14, 0)],
        missingArms: [2],
    };

    t.is(roleSlug(file, gap), 'rhs-optchain');
});

test('shortRole: a table operator keeps its name', t => {
    // `rhs-nullish` is the value the old comment named as produced by no input.
    // This line is the true arm of `operator.length > 0`, unreachable while the
    // key carried its backticks.
    t.is(shortRole(/** @type {any} */ ({ role: 'right operand of `??`' })), 'rhs-nullish');
});

test('shortRole: an operator with no slug falls back to the side alone', t => {
    // Covers the other half: a miss in the table (so `?? slugify(bare)` runs)
    // whose slug is empty (so the `-operand` suffix is used). `<->` is a
    // hand-made role — `armDescriptors` writes no such operator — which is the
    // same kind of input the arm tests already feed to `describeBranch`.
    t.is(shortRole(/** @type {any} */ ({ role: 'right operand of `<->`' })), 'rhs-operand');
});