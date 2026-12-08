// @ts-check

/**
 * The one place that decides what kind of gap a branch is.
 *
 * Two renderers describe the same `Gap`: the report as a prose bullet, the index
 * as a clause at the end of a line. They used to decide separately, and that is
 * how `arm 1 of 1` was removed from one document and left standing in the other
 * — the wording shows up in a diff, the judgement does not.
 *
 * `describeGap` and `describeBranch` return the judgement and no English;
 * `kindClause` is one rendering of it, the index's. The report keeps its own
 * wording on purpose: a bullet is a sentence and an index line is a column.
 * What the two must not keep is their own opinion about which arm a gap covers.
 */

import { armDescriptors } from './branches.js';
import { isBlankOnly } from './source.js';

/** @typedef {import('./types.js').ArmDescriptor} ArmDescriptor */
/** @typedef {import('./types.js').BranchGap} BranchGap */
/** @typedef {import('./types.js').FileReport} FileReport */
/** @typedef {import('./types.js').Gap} Gap */

/**
 * One arm, reduced to what a renderer needs.
 *
 * `role` is null when the report names an arm that `armDescriptors` has no
 * entry for — a hand-written or third-party model. Both renderers then fall back
 * to `arm N of M`, which is weaker than a role and still true.
 * @typedef {{ index: number, role: string | null, operand: string | null }} ArmFacts
 */

/**
 * @typedef {{ kind: 'block', statements: number, punctuationOnly: boolean, blank: boolean }
 *   | { kind: 'no-arm-missing' }
 *   | { kind: 'all-arms-dead', total: number, arms: ArmFacts[] }
 *   | { kind: 'several-arms', total: number, arms: ArmFacts[] }
 *   | { kind: 'one-arm', total: number, arm: ArmFacts }} GapKind
 */

/**
 * Everything `describeBranch` can answer.
 *
 * `block` is excluded because a branch gap is not a block, and saying so in the
 * type is what lets the renderers exhaust the union: with `GapKind` as the
 * return type, `kind.arms` stayed illegal after every early return, since `tsc`
 * had no reason to drop the block case.
 * @typedef {Exclude<GapKind, { kind: 'block' }>} BranchKind
 */

/** Roles `armDescriptors` emits when it can name the position but not the arm. */
const GENERIC_ROLE = /^arm \d+ of \d+$/;

/**
 * @param {ArmDescriptor | undefined} descriptor
 * @param {number} index 1-based.
 * @returns {ArmFacts}
 */
function factFrom(descriptor, index) {
    return {
        index,
        role: descriptor === undefined ? null : descriptor.role,
        operand: descriptor === undefined ? null : descriptor.operand,
    };
}

/**
 * @param {FileReport} file
 * @param {BranchGap} gap
 * @param {number[]} indexes 1-based, as `missingArms` holds them.
 * @returns {ArmFacts[]}
 */
function armFacts(file, gap, indexes) {
    const descriptors = armDescriptors(file, gap);
    return indexes.map(index => factFrom(descriptors[index - 1], index));
}

/**
 * What the gap is, for any kind of gap.
 *
 * Blocks are handled here rather than in `describeBranch` so the index has one
 * entry point: it renders whatever `file.gaps` holds.
 * @param {FileReport} file
 * @param {Gap} gap
 * @returns {GapKind}
 */
export function describeGap(file, gap) {
    if (gap.kind === 'block') {
        const lines = file.sourceLines;
        return {
            kind: 'block',
            statements: gap.statements,
            punctuationOnly: gap.synthetic === true,
            // Same predicate the report uses, so the two documents cannot
            // disagree about whether there is code on the line.
            blank: lines !== null && isBlankOnly(lines, gap.start, gap.end),
        };
    }
    return describeBranch(file, gap);
}

/**
 * What kind of branch gap this is, as a decision rather than a phrase.
 *
 * The order of the tests carries meaning and must not be shuffled:
 *
 *   1. `no-arm-missing` first — `missing[0] - 1` below would be `-1` and reach
 *      `armDescriptors(...)[-1]`. It also fixes a sentence that said the exact
 *      opposite of the data: with both lists empty, `missing.length ===
 *      arms.length` is true, so the old summary read "no arm ever executed".
 *   2. `missing.length > 1` before `one-arm`, so a fully dead branch is a tag of
 *      its own. `missing.length === total` then implies `total > 1`, and the
 *      separate arity check that used to sit here was redundant.
 *   3. `one-arm` last, because it is the only case that needs `armDescriptors`.
 *
 * There is deliberately no test on `gap.type`. An earlier version branched on
 * the literal type `branch` — the marker `v8-to-istanbul` writes for a V8 block
 * — and called those gaps `v8-block`, on the theory that a block has no arm to
 * name. Real c8 data disproves it: those entries arrive as one arm with a
 * recovered operand (`arm 1 of 1 (?? [])`, `arm 1 of 1 (: String(error))`), so
 * the tag threw away the useful half of the line. What is vacuous is the
 * numbering, and that belongs to the rendering, not to the classification.
 * @param {FileReport} file
 * @param {BranchGap} gap
 * @returns {BranchKind}
 */
export function describeBranch(file, gap) {
    const total = gap.arms.length;
    const missing = gap.missingArms;

    if (missing.length === 0) {
        return { kind: 'no-arm-missing' };
    }

    if (missing.length > 1) {
        const arms = armFacts(file, gap, missing);
        return missing.length === total
            ? { kind: 'all-arms-dead', total, arms }
            : { kind: 'several-arms', total, arms };
    }

    return {
        kind: 'one-arm',
        total,
        arm: factFrom(armDescriptors(file, gap)[missing[0] - 1], missing[0]),
    };
}

/**
 * The kind as the index prints it.
 *
 * The `one-arm` tail follows `armPhrase` in the report, and for the same reason:
 * `arm 1 of 1 (?? [])` says "one arm, the first" about a record that has one
 * entry by construction, so the count is noise while the operand is the fact.
 * The prose already dropped the number here; the index kept it, and that was
 * the only real divergence between the two documents.
 *
 * The arms of `several-arms` come from `arms`, not from a parallel list of
 * indices: two fields carrying one list is exactly how `count` and `sites`
 * drifted apart in the anchor.
 * @param {GapKind} kind
 * @returns {string}
 */
export function kindClause(kind) {
    if (kind.kind === 'block') {
        const base = 'block ' + kind.statements + (kind.statements === 1 ? ' stmt' : ' stmts');
        // Mutually exclusive by construction: `punctuationOnly` requires a
        // closer on some line, `blank` forbids any content at all.
        if (kind.punctuationOnly) {
            return base + ' · punctuation only';
        }
        return kind.blank ? base + ' · blank line, no code' : base;
    }
    if (kind.kind === 'no-arm-missing') {
        return 'no missing arm';
    }
    if (kind.kind === 'all-arms-dead') {
        return 'no arm ever executed';
    }
    if (kind.kind === 'several-arms') {
        return 'arms ' + kind.arms.map(arm => arm.index).join(', ') + ' of ' + kind.total;
    }

    const role = kind.arm.role;

    if (role !== null && !GENERIC_ROLE.test(role)) {
        return role + (kind.arm.operand === null ? '' : ' (' + kind.arm.operand + ')');
    }
    if (kind.arm.operand !== null) {
        return '(' + kind.arm.operand + ')';
    }
    if (role !== null) {
        return 'arm never executed';
    }
    return 'arm ' + kind.arm.index + ' of ' + kind.total;
}