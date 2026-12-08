// @ts-check

/**
 * Roles recovered from the source line when no operator sits between two arms.
 *
 * `c8` reports every branch as the generic type `branch`, so an `if` cannot be
 * recognised by its type and the line text is all that is left. These two gaps
 * were the last uncovered branches of `armDescriptors`: the `&&` that decides
 * whether a line-derived role applies at all, and the `i === 0 ? … : lineRole`
 * arm that names the second half of a two-arm `else` line.
 */

import test from 'ava';

import { armDescriptors } from '../src/json-report/branches.js';
import { fixtureFile } from './helpers/fixtures.js';

/**
 * An arm carrying no position at all, so no operator can be read from the text
 * between arms — the situation the line role exists for.
 * @param {number} index
 * @returns {any}
 */
function blindArm(index) {
    return { arm: index, line: null, column: null, endLine: null, endColumn: null, hits: 0 };
}

test('armDescriptors: a two-armed `else if` line names both halves', t => {
    const file = fixtureFile({ sourceLines: ['} else if (ready) {'] });
    const gap = /** @type {any} */ ({
        kind: 'branch',
        type: 'branch',
        line: 1,
        column: 0,
        arms: [blindArm(1), blindArm(2)],
        missingArms: [2],
    });

    const descriptors = armDescriptors(file, gap);

    // Arm 1 is the block above the `else`, arm 2 is the one the line opens.
    t.deepEqual(
        descriptors.map(item => item.role),
        ['then side', '`else if` body']
    );
    // A role read off the line already names the construct; repeating the line
    // as an operand would cost a line and read as a contradiction.
    t.is(descriptors[1].operand, null);
});

test('armDescriptors: a two-armed `else` line names both halves', t => {
    const file = fixtureFile({ sourceLines: ['} else {'] });
    const gap = /** @type {any} */ ({
        kind: 'branch',
        type: 'branch',
        line: 1,
        column: 0,
        arms: [blindArm(1), blindArm(2)],
        missingArms: [2],
    });

    t.deepEqual(
        armDescriptors(file, gap).map(item => item.role),
        ['then side', 'else side']
    );
});