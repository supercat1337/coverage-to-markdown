// @ts-check

/**
 * Stable identity for a gap.
 *
 * `G1`, `G2`, ... are a per-run convenience: they are assigned in file order
 * and shift the moment a line moves, so they cannot be cited in a ticket, in a
 * commit message, or in a `c8 ignore` comment. This module gives every gap a
 * second name with the opposite property — `engine.js#emitStarted:catch` plus a
 * short hash — and the pair is what the document prints.
 *
 * What goes into the key, and what deliberately does not:
 *
 *   included: file, enclosing function name, branch role, ordinal among
 *             gaps sharing those three;
 *   excluded: line numbers, columns, the text of the uncovered code, and the
 *             per-run label.
 *
 * Lines and columns are excluded because surviving a shift is the whole point.
 * The code text is excluded because an edited error message is still the same
 * gap: hashing the text would report "closed one, opened one" for a typo fix.
 *
 * The function name is taken from `fnMap` verbatim, not from the readable
 * rewrites the renderer may later apply. A cosmetic improvement must not
 * invalidate every identifier in every baseline.
 */

import { createHash } from 'node:crypto';

import { armDescriptors } from './branches.js';
import { owningFunction } from './snippet.js';

/** @typedef {import('./types.js').FileReport} FileReport */
/** @typedef {import('./types.js').Gap} Gap */
/** @typedef {import('./types.js').RawLabeledGap} RawLabeledGap */
/** @typedef {import('./types.js').LabeledGap} LabeledGap */

/** Hex digits kept from the hash. */
export const HASH_LENGTH = 8;

/**
 * Roles produced by `branches.js` that map to a short, stable word.
 *
 * A lookup table rather than a regex chain: the set is closed, and an unknown
 * role falling through to `slugify` is a better failure than a rule that
 * silently matches the wrong shape later.
 */
const SHORT_ROLES = /** @type {Record<string, string>} */ ({
    'then side': 'then',
    'else side': 'else',
    '`else if` body': 'else-if',
    'catch block': 'catch',
    'finally block': 'finally',
    'case body': 'case',
    'loop body': 'loop',
    'default value': 'default',
    'value supplied by the caller': 'caller-value',
    'consequent of the ternary': 'ternary-then',
    'alternate of the ternary': 'ternary-else',
});

/**
 * Operators written out, because `rhs-??` is hard to read in a ticket and
 * `rhs-nullish` is not.
 */
const OPERATOR_SLUGS = /** @type {Record<string, string>} */ ({
    '??': 'nullish',
    '?.': 'optchain',
    '&&': 'and',
    '||': 'or',
    '===': 'strict-eq',
    '!==': 'strict-neq',
    '==': 'eq',
    '!=': 'neq',
    '>=': 'gte',
    '<=': 'lte',
    '>': 'gt',
    '<': 'lt',
    '+': 'plus',
    '-': 'minus',
    '*': 'times',
    '/': 'divide',
    '%': 'mod',
    '&': 'bit-and',
    '|': 'bit-or',
    '^': 'bit-xor',
    in: 'in',
    instanceof: 'instanceof',
});

/**
 * Lowercase, hyphen-separated, no leading or trailing hyphen.
 * @param {string} text
 * @returns {string}
 */
function slugify(text) {
    return text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

/**
 * Last path segment, with forward slashes normalised first so a Windows path
 * yields the same slug as a POSIX one.
 * @param {string} path
 * @returns {string}
 */
function baseName(path) {
    const parts = path.replace(/\\/g, '/').split('/');
    return parts[parts.length - 1] || 'source';
}

/**
 * Enclosing function, reduced to a slug.
 *
 * The leading `#` of a private method is dropped: it is a separator in this
 * notation, and `secure-storage#getOrCreateKey` would otherwise read as a file
 * called `secure-storage` and a method called nothing.
 * @param {FileReport} file
 * @param {number} line
 * @returns {string}
 */
export function ownerSlug(file, line) {
    const span = owningFunction(file.functions, line);
    if (span === null) {
        return 'module';
    }
    return slugify(span.name.replace(/^#/, '')) || 'anonymous';
}

/**
 * Short word for an arm role.
 * @param {import('./types.js').ArmDescriptor | undefined} descriptor
 * @returns {string}
 */
export function shortRole(descriptor) {
    if (descriptor === undefined) {
        return 'arm';
    }

    const role = descriptor.role;
    const known = SHORT_ROLES[role];
    if (known !== undefined) {
        return known;
    }

    const numbered = /^arm (\d+) of (\d+)$/.exec(role);
    if (numbered !== null) {
        return 'arm-' + numbered[1] + '-of-' + numbered[2];
    }

    const switchCase = /^case (\d+)$/.exec(role);
    if (switchCase !== null) {
        return 'case-' + switchCase[1];
    }

    const operand = /^(left|right) operand of (.+)$/.exec(role);
    if (operand !== null) {
        const side = operand[1] === 'left' ? 'lhs' : 'rhs';
        // `armDescriptors` writes the operator wrapped in backticks — the prose
        // bullet reads "right operand of `??`" — while `OPERATOR_SLUGS` is keyed
        // by the bare operator. The lookup never matched, `slugify` reduced the
        // wrapped text to '', and every operand role landed on `-operand`:
        // `rhs-nullish` was produced by no input. Unwrapping renames the id of
        // every operand gap in a baseline — the whole cost, paid once.
        const bare = operand[2].replace(/`/g, '');
        const operator = OPERATOR_SLUGS[bare] ?? slugify(bare);
        return operator.length > 0 ? side + '-' + operator : side + '-operand';
    }

    const chained = /^(left|right) side of optional chaining$/.exec(role);
    if (chained !== null) {
        return (chained[1] === 'left' ? 'lhs' : 'rhs') + '-optchain';
    }

    /* c8 ignore start -- unreachable tail: every role `armDescriptors` produces
       is matched above. The region must open before the prose as well as before
       the statement: v8 reports the whole uncovered run from the closing brace,
       comments included, as consecutive statements — which is why placing the
       directive next to the `return` alone left eight lines uncovered. */
    // Every role `armDescriptors` produces is matched by a rule above; this tail
    // exists for a role added there and forgotten here, and a slug is more
    // useful in a baseline than the bare word `arm`.
    return slugify(role) || 'arm';
    /* c8 ignore stop */
}

/**
 * Role of a gap, reduced to a slug.
 *
 * A branch with every arm missing says `all-arms` rather than listing them: the
 * shape of the key must not grow with the size of a `switch`.
 * @param {FileReport} file
 * @param {Gap} gap
 * @returns {string}
 */
export function roleSlug(file, gap) {
    if (gap.kind === 'block') {
        return 'block';
    }

    const missing = gap.missingArms;
    if (missing.length === gap.arms.length) {
        return 'all-arms';
    }
    if (missing.length > 1) {
        return 'arms-' + missing.join('-');
    }

    const descriptors = armDescriptors(file, gap);
    return shortRole(descriptors[missing[0] - 1]);
}

/**
 * Human-readable part of the identity, without the ordinal:
 * `engine.js#emitStarted:catch`.
 * @param {FileReport} file
 * @param {Gap} gap
 * @returns {string}
 */
export function gapSlug(file, gap) {
    const line = gap.kind === 'block' ? gap.start : gap.line;
    return baseName(file.path) + '#' + ownerSlug(file, line) + ':' + roleSlug(file, gap);
}

/**
 * Short hash of the full identity.
 *
 * The ordinal is part of the hashed input, not of the printed slug: two
 * `catch` blocks in one function are distinguished by position in the file
 * order, which survives a line shift while staying readable. Eight hex digits
 * rather than six — at a few hundred gaps six starts to collide by birthday,
 * and a collision here means two different gaps answering to one citation.
 * @param {string} displayPath
 * @param {string} slug
 * @param {number} ordinal
 * @returns {string}
 */
export function gapHash(displayPath, slug, ordinal) {
    return createHash('sha256')
        .update(displayPath + '\n' + slug + '\n' + ordinal, 'utf8')
        .digest('hex')
        .slice(0, HASH_LENGTH);
}

/**
 * Give every labelled gap its stable identity.
 *
 * Runs after `assignLabels`, which keeps `G1..GN` as the reading aid. The two
 * live side by side: the label is for "the third bullet down" in a conversation,
 * the hash is for a code comment that has to still point at the same gap after
 * the file is reformatted.
 * @param {RawLabeledGap[]} labeled
 * @returns {LabeledGap[]}
 */
export function decorateLabels(labeled) {
    /** @type {Map<string, number>} */
    const seen = new Map();
    /** @type {LabeledGap[]} */
    const out = [];

    for (const item of labeled) {
        const slug = gapSlug(item.file, item.gap);
        const key = item.file.displayPath + '|' + slug;
        const ordinal = (seen.get(key) ?? 0) + 1;
        seen.set(key, ordinal);

        out.push({
            label: item.label,
            slug,
            hash: gapHash(item.file.displayPath, slug, ordinal),
            file: item.file,
            gap: item.gap,
        });
    }

    return out;
}
