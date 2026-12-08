// @ts-check
/**
 * Turning a branch's arms into prose.
 *
 * "Arm 2 of 2" tells nobody which test is missing. The operator between two
 * arms is not in the JSON, but the text between the end of one arm and the
 * start of the next is, and that text *is* the operator. Recovering it turns
 * "arm 2 of 2" into "right operand of ?? ('Unauthorized')".
 *
 * When there is no operator to recover — a `catch`, a `} else {`, or an `if`
 * whose single arm spans no text at all — the role is read off the line that
 * carries the branch instead. That is the difference between
 * `the arm never executed` and `then side never executed` on the same `if`:
 * the first says nothing, the second says which half to test.
 */

import { BT, truncate } from './format.js';
import { matchOperator, sliceSource } from './source.js';

/** @typedef {import('./types.js').FileReport} FileReport */
/** @typedef {import('./types.js').BranchGap} BranchGap */
/** @typedef {import('./types.js').BranchArm} BranchArm */
/** @typedef {import('./types.js').ArmDescriptor} ArmDescriptor */

const MAX_OPERAND_LENGTH = 48;

/** An operand made only of brackets and separators names nothing. */
const PUNCTUATION_ONLY = /^[{}()[\];,]*$/;

/**
 * Roles read off the line carrying the branch, most specific first.
 *
 * `c8` reports every branch as the generic type `branch`, so `armDescriptors`
 * cannot fall back on `gap.type === 'if'` the way it can with `nyc`. These
 * patterns recover the same distinction from the only thing always present:
 * the line the branch sits on.
 *
 * The order is load-bearing. `} else if (...) {` matches the `if (` pattern
 * too, and calling it `then side` would send the reader to the wrong half of
 * the statement, so the `else if` rule comes before both `else` and `if`.
 */
const LINE_ROLES = /** @type {Array<[RegExp, string]>} */ ([
    [/\}\s*else\s+if\b/, '`else if` body'],
    [/^\s*\}?\s*else\b/, 'else side'],
    [/\bcatch\s*[({]/, 'catch block'],
    [/\bfinally\b/, 'finally block'],
    [/^\s*(?:\}\s*)?(?:default|case)\b/, 'case body'],
    [/\b(?:while|for)\s*\(|\bdo\s*\{/, 'loop body'],
    [/\bif\s*\(/, 'then side'],
]);

/**
 * Roles that own one arm of a two-armed branch, where the other arm is the
 * other half of the same statement.
 *
 * `} else {` is reported by v8 as two arms — the `then` block and the `else`
 * block — on the line of the `else` itself. The line names arm 2 only; arm 1
 * is the block above it, so it stays `then side`.
 */
const TWO_ARM_LINES = new Set(['else side', '`else if` body']);

/**
 * The role implied by a source line, or `null` when the line does not carry a
 * recognisable construct.
 *
 * Deliberately textual: no AST is parsed anywhere in this tool, and a line
 * that does not start with `if`, `else`, `catch` or `finally` is not guessed
 * at. A wrong guess here would be worse than `arm 2 of 2`, because it reads
 * like knowledge.
 * @param {string} text
 * @returns {string | null}
 */
function classifyLine(text) {
    for (const [pattern, role] of LINE_ROLES) {
        if (pattern.test(text)) {
            return role;
        }
    }
    return null;
}

/**
 * Describe every arm of a branch in prose.
 * @param {FileReport} file
 * @param {BranchGap} gap
 * @returns {ArmDescriptor[]}
 */
export function armDescriptors(file, gap) {
    const sourceLines = file.sourceLines;
    /** @type {ArmDescriptor[]} */
    const out = [];

    const lineText = sourceLines === null ? null : (sourceLines[gap.line - 1] ?? '');
    const lineRole = lineText === null ? null : classifyLine(lineText);

    for (let i = 0; i < gap.arms.length; i += 1) {
        const arm = gap.arms[i];
        const prev = i > 0 ? gap.arms[i - 1] : null;
        const next = i < gap.arms.length - 1 ? gap.arms[i + 1] : null;

        /** @type {string | null} */
        let before = null;
        /** @type {string | null} */
        let after = null;

        if (sourceLines) {
            if (
                prev &&
                prev.endLine !== null &&
                prev.endColumn !== null &&
                arm.line !== null &&
                arm.column !== null
            ) {
                before = matchOperator(
                    sliceSource(sourceLines, prev.endLine, prev.endColumn, arm.line, arm.column)
                );
            }
            if (
                next &&
                arm.endLine !== null &&
                arm.endColumn !== null &&
                next.line !== null &&
                next.column !== null
            ) {
                after = matchOperator(
                    sliceSource(sourceLines, arm.endLine, arm.endColumn, next.line, next.column)
                );
            }
        }

        const operator = before ?? after;
        const side = before === null ? 'left' : 'right';

        /** @type {string} */
        let role;
        /** Whether the role came from the line rather than from an operator. */
        let fromLine = false;

        if (gap.type === 'if') {
            role = i === 0 ? 'then side' : 'else side';
        } else if (gap.type === 'switch') {
            role = 'case ' + (i + 1);
        } else if (gap.type === 'default-arg') {
            role = i === 0 ? 'default value' : 'value supplied by the caller';
        } else if (operator === '?') {
            role = 'consequent of the ternary';
        } else if (operator === ':') {
            role = 'alternate of the ternary';
        } else if (operator === '?.') {
            role = side + ' side of optional chaining';
        } else if (operator !== null) {
            role = side + ' operand of ' + BT + operator + BT;
        } else if (gap.type === 'cond-expr') {
            role = i === 0 ? 'consequent of the ternary' : 'alternate of the ternary';
        } else if (lineRole !== null && (gap.arms.length === 1 || TWO_ARM_LINES.has(lineRole))) {
            // A one-armed branch on a named line: the arm is the whole block
            // the line opens. A two-armed `else` line: arm 1 is the block above
            // it, arm 2 is the one this line opens.
            role = gap.arms.length === 1 ? lineRole : i === 0 ? 'then side' : lineRole;
            fromLine = true;
        } else {
            role = 'arm ' + (i + 1) + ' of ' + gap.arms.length;
        }

        /** @type {string | null} */
        let operand = null;
        if (
            sourceLines &&
            arm.line !== null &&
            arm.column !== null &&
            arm.endLine !== null &&
            arm.endColumn !== null
        ) {
            const first = sliceSource(sourceLines, arm.line, arm.column, arm.endLine, arm.endColumn)
                .split('\n')[0]
                .trim();
            const wholeLine = (sourceLines[arm.line - 1] ?? '').trim();
            const multiLine = arm.line !== arm.endLine;

            // Two shapes say nothing about which arm this is:
            //   `{`  — a v8 block range, not an expression;
            //   `;`  — an empty statement placeholder.
            // A third rule applies only to single-line arms: when the arm is
            // the whole line, it is the statement itself, already printed right
            // below the bullet. For a multi-line arm the first line is a
            // fragment of the expression — `aa  &&` of `aa  && bb` — and must
            // be kept, even when it happens to fill the line.
            if (
                first.length > 0 &&
                !PUNCTUATION_ONLY.test(first) &&
                (multiLine || first !== wholeLine)
            ) {
                operand = truncate(first, MAX_OPERAND_LENGTH);
            }
        }

        // A role read off the line already names the construct, and the operand
        // would be that same line again (`catch (err) {`, `} else {`). Printing
        // it twice costs a line per bullet and reads as if the two disagreed.
        out.push({ role, operand: fromLine ? null : operand });
    }

    return out;
}

/**
 * @param {FileReport} file
 * @param {number} line
 * @returns {boolean} True when the line holds no code, which usually means
 * the reported arm is an artefact of v8-to-istanbul.
 */
export function isPhantomLine(file, line) {
    if (!file.sourceLines) {
        return false;
    }
    // A line past the end of the array reads as empty, and that is the answer
    // this function is asked for: the report named a line the source does not
    // have, so there is no code on it. A branch there never reaches a bullet —
    // `buildFileReport` drops it first — so the distinction between "blank" and
    // "past the end" would be invisible, and it is not one this function can
    // support: `line` is the report's, not the source's.
    return (file.sourceLines[line - 1] ?? '').trim().length === 0;
}