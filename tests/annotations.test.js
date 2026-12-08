// @ts-check

/**
 * The annotation file: what it accepts, what it refuses, and what it does to a
 * gap it claims.
 *
 * The refusals are the substance of this module. Every one of them exists
 * because the alternative — accepting the file quietly — produces a report
 * where a gap looks decided when nothing was decided, which is the exact
 * failure the format was built to prevent. So most tests here are about error
 * messages, and the message text matters: it is what the author sees at the
 * moment they can still fix the file.
 */

import test from 'ava';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';

import {
    ANNOTATIONS_VERSION,
    DEFAULT_ANNOTATIONS,
    applyAnnotations,
    emptyAnnotations,
    readAnnotations,
    summarizeAnnotations,
} from '../src/json-report/annotations.js';
import { tmpDir } from './_helpers.js';

/**
 * Write a file and read it back through the real reader.
 * @param {import('ava').ExecutionContext} t
 * @param {unknown} content
 * @returns {import('../src/json-report/types.js').AnnotationFile}
 */
function readFrom(t, content) {
    const path = join(tmpDir(t), 'gaps.json');
    writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content), 'utf8');
    return readAnnotations(path);
}

/**
 * A labelled gap, as `decorateLabels` would have left it.
 * @param {object} [overrides]
 * @returns {any}
 */
function labeledOf(overrides = {}) {
    return {
        file: { displayPath: 'src/a.js' },
        gap: { kind: 'block', start: 4, end: 6, statements: 2 },
        label: 'G1',
        slug: 'src/a.js#run#block',
        hash: 'abcd1234',
        ...overrides,
    };
}

// --- the two constants ---------------------------------------------------

test('the defaults are the ones the CLI relies on', t => {
    t.is(ANNOTATIONS_VERSION, 1);
    t.is(DEFAULT_ANNOTATIONS, '.coverage-gaps.json');
});

// --- reading the file ----------------------------------------------------

test('readAnnotations: a missing file names the path', t => {
    t.throws(() => readAnnotations(join(tmpDir(t), 'absent.json')), {
        message: /Cannot read the annotation file: /,
    });
});

test('readAnnotations: invalid JSON names the path', t => {
    // This also executes the `catch` body the `c8 ignore next` sits next to.
    t.throws(() => readFrom(t, '{ not json'), {
        message: /Annotation file is not valid JSON: /,
    });
});

test('readAnnotations: an array is not an annotation file', t => {
    t.throws(() => readFrom(t, '[]'), { message: /must be a JSON object/ });
});

test('readAnnotations: version 2 is refused by number', t => {
    t.throws(() => readFrom(t, { version: 2, accepted: [] }), {
        message: /version 2 is not supported/,
    });
});

test('readAnnotations: a version written as a string is refused, not coerced', t => {
    // `"1"` is not `1`. Reading it as the same thing would let a file pass a
    // version check that its author could not see failing.
    t.throws(() => readFrom(t, { version: '1', accepted: [] }), {
        message: /is not supported/,
    });
});

test('readAnnotations: a missing version is read as the current one', t => {
    // Hand-written files are the common case and the shape has had one version.
    t.is(readFrom(t, { accepted: [] }).version, 1);
});

test('readAnnotations: the accepted array is required', t => {
    t.throws(() => readFrom(t, { version: 1 }), { message: /needs an "accepted" array/ });
});

test('readAnnotations: an empty accepted list is a valid file', t => {
    t.deepEqual(readFrom(t, { accepted: [] }), { version: 1, entries: [] });
});

test('readAnnotations: entry numbers in errors start at one', t => {
    t.throws(() => readFrom(t, { accepted: ['nope'] }), {
        message: /^annotation #1 is not an object/,
    });
    t.throws(() => readFrom(t, { accepted: [{ match: 'x', reason: 'r' }, 'nope'] }), {
        message: /^annotation #2 is not an object/,
    });
});

// --- compiling one entry -------------------------------------------------

test('compileEntry: a glob-only entry compiles to a regex and no hash', t => {
    const [entry] = readFrom(t, {
        accepted: [{ match: 'src/a.js#run:catch', reason: 'defensive' }],
    }).entries;

    t.truthy(entry.regex);
    t.is(entry.hash, null);
    t.is(entry.reason, 'defensive');
    t.is(entry.action, 'accept');
    t.is(entry.source, 'src/a.js#run:catch');
});

test('compileEntry: a hash-only entry has no regex and says `hash …`', t => {
    const [entry] = readFrom(t, {
        accepted: [{ hash: 'ABCD1234', reason: 'unreachable' }],
    }).entries;

    t.is(entry.regex, null);
    t.is(entry.hash, 'abcd1234');
    t.is(entry.source, 'hash abcd1234');
});

test('compileEntry: an entry with neither a glob nor a hash is refused', t => {
    t.throws(() => readFrom(t, { accepted: [{ reason: 'r' }] }), {
        message: /needs a "match" glob, a "hash" prefix, or both/,
    });
    t.throws(() => readFrom(t, { accepted: [{ match: '   ', hash: '  ', reason: 'r' }] }), {
        message: /needs a "match" glob/,
    });
});

test('compileEntry: a hash that is not hexadecimal is refused', t => {
    t.throws(() => readFrom(t, { accepted: [{ hash: 'zzzz', reason: 'r' }] }), {
        message: /"hash" that is not hexadecimal: zzzz/,
    });
});

test('compileEntry: a hash shorter than four characters is refused', t => {
    // Three hex digits pass the hex check and fail the length one, so the two
    // refusals are separate and in this order.
    t.throws(() => readFrom(t, { accepted: [{ hash: 'abc', reason: 'r' }] }), {
        message: /"hash" shorter than 4 characters: abc/,
    });
});

test('compileEntry: exactly four characters is enough', t => {
    t.is(readFrom(t, { accepted: [{ hash: 'abcd', reason: 'r' }] }).entries.length, 1);
});

test('compileEntry: a missing reason is refused with the reason spelled out', t => {
    t.throws(() => readFrom(t, { accepted: [{ match: 'x' }] }), {
        message: /has no "reason"\. An accepted gap without a reason is a silenced gap/,
    });
    t.throws(() => readFrom(t, { accepted: [{ match: 'x', reason: '   ' }] }), {
        message: /has no "reason"/,
    });
});

test('compileEntry: an unknown action is a hard error, not a fallback', t => {
    // A file that says `"action": "skip"` must not quietly become `accept`:
    // it would read as a recorded decision while counting as nothing.
    t.throws(() => readFrom(t, { accepted: [{ match: 'x', reason: 'r', action: 'skip' }] }), {
        message: /unknown "action": skip \(expected accept or test\)/,
    });
});

test('compileEntry: the action is trimmed and then checked case-sensitively', t => {
    t.throws(() => readFrom(t, { accepted: [{ match: 'x', reason: 'r', action: ' Accept ' }] }), {
        message: /unknown "action": Accept/,
    });
    t.is(
        readFrom(t, { accepted: [{ match: 'x', reason: 'r', action: ' test ' }] }).entries[0].action,
        'test'
    );
});

test('compileEntry: a non-string action falls back to accept', t => {
    // The fallback is for a key that is absent or of the wrong type; a present
    // string is always checked.
    t.is(readFrom(t, { accepted: [{ match: 'x', reason: 'r', action: 42 }] }).entries[0].action, 'accept');
    t.is(readFrom(t, { accepted: [{ match: 'x', reason: 'r', action: null }] }).entries[0].action, 'accept');
});

// --- the glob ------------------------------------------------------------

test('compileEntry: `*` matches anything, including nothing', t => {
    const [entry] = readFrom(t, { accepted: [{ match: '*', reason: 'all' }] }).entries;

    t.true(entry.regex.test('src/a.js#run#block'));
    t.true(entry.regex.test(''));
});

test('compileEntry: a dot in the glob is a dot, not any character', t => {
    // The whole reason for the escape: `engine.js` must not match `engineXjs`.
    const [entry] = readFrom(t, { accepted: [{ match: 'engine.js', reason: 'r' }] }).entries;

    t.true(entry.regex.test('engine.js'));
    t.false(entry.regex.test('engineXjs'));
});

test('compileEntry: a glob is anchored at both ends', t => {
    const [entry] = readFrom(t, { accepted: [{ match: 'run', reason: 'r' }] }).entries;

    t.false(entry.regex.test('src/a.js#run#block'));
    t.true(entry.regex.test('run'));
});

// --- applying them to gaps ----------------------------------------------

test('applyAnnotations: a gap no entry claims is copied untouched', t => {
    const item = labeledOf();
    const { gaps, unused } = applyAnnotations([item], { version: 1, entries: [] });

    t.is(gaps.length, 1);
    t.is(gaps[0].known, undefined);
    t.is(gaps[0], item === gaps[0] ? item : gaps[0]);
    t.deepEqual(gaps[0].label, 'G1');
    t.deepEqual(unused, []);
});

test('applyAnnotations: a claimed gap carries the reason, the action and the source', t => {
    const entries = readFrom(t, {
        accepted: [{ match: 'src/*#block', reason: 'defensive', action: 'accept' }],
    }).entries;

    const { gaps, unused } = applyAnnotations([labeledOf()], { version: 1, entries });

    t.deepEqual(gaps[0].known, {
        reason: 'defensive',
        action: 'accept',
        source: 'src/*#block',
    });
    t.deepEqual(unused, []);
});

test('applyAnnotations: an entry that matched nothing is reported as unused', t => {
    // Both halves of the sentence the report prints: one entry claims the gap,
    // the other names a slug that no longer exists.
    const entries = readFrom(t, {
        accepted: [
            { match: 'src/*#block', reason: 'still here' },
            { match: 'src/*#gone', reason: 'drifted' },
        ],
    }).entries;

    const { unused } = applyAnnotations([labeledOf()], { version: 1, entries });

    t.deepEqual(unused, [{ source: 'src/*#gone', reason: 'drifted' }]);
});

test('applyAnnotations: the first matching entry wins', t => {
    const entries = readFrom(t, {
        accepted: [
            { match: 'src/*', reason: 'first' },
            { match: '*#block', reason: 'second' },
        ],
    }).entries;

    const { gaps, unused } = applyAnnotations([labeledOf()], { version: 1, entries });

    t.is(gaps[0].known.reason, 'first');
    t.deepEqual(unused, [{ source: '*#block', reason: 'second' }]);
});

test('applyAnnotations: one entry may claim several gaps', t => {
    const entries = readFrom(t, { accepted: [{ match: 'src/*', reason: 'all of them' }] }).entries;
    const labeled = [labeledOf({ label: 'G1' }), labeledOf({ label: 'G2', hash: 'ffff9999' })];

    const { gaps, unused } = applyAnnotations(labeled, { version: 1, entries });

    t.is(gaps[0].known.reason, 'all of them');
    t.is(gaps[1].known.reason, 'all of them');
    t.deepEqual(unused, []);
});

test('applyAnnotations: an entry naming a hash cannot claim a gap that has none', t => {
    // `decorateLabels` may not have run. Treating "no id" as a match would let
    // the first hash entry in the file swallow a hand-built gap list whole.
    const entries = readFrom(t, { accepted: [{ hash: 'abcd', reason: 'r' }] }).entries;

    const { gaps, unused } = applyAnnotations([labeledOf({ hash: undefined })], {
        version: 1,
        entries,
    });

    t.is(gaps[0].known, undefined);
    t.is(unused.length, 1);
});

test('applyAnnotations: an entry naming a glob cannot claim a gap that has no slug', t => {
    const entries = readFrom(t, { accepted: [{ match: '*', reason: 'r' }] }).entries;

    const { gaps } = applyAnnotations([labeledOf({ slug: undefined })], { version: 1, entries });

    t.is(gaps[0].known, undefined);
});

test('applyAnnotations: a hash prefix matches, a longer one does not', t => {
    // The prefix is compared against the stable hash from the report, so it
    // must be a prefix — not a substring, and not the whole hash only.
    const short = readFrom(t, { accepted: [{ hash: 'abcd', reason: 'r' }] }).entries;
    const long = readFrom(t, { accepted: [{ hash: 'abcd12345', reason: 'r' }] }).entries;

    t.is(applyAnnotations([labeledOf()], { version: 1, entries: short }).gaps[0].known.reason, 'r');
    t.is(applyAnnotations([labeledOf()], { version: 1, entries: long }).gaps[0].known, undefined);
});

test('applyAnnotations: both a glob and a hash have to hold', t => {
    const entries = readFrom(t, {
        accepted: [{ match: 'src/*', hash: 'ffff', reason: 'r' }],
    }).entries;

    t.is(applyAnnotations([labeledOf()], { version: 1, entries }).gaps[0].known, undefined);
    t.is(
        applyAnnotations([labeledOf({ hash: 'ffff0000' })], { version: 1, entries }).gaps[0].known
            .reason,
        'r'
    );
});

test('applyAnnotations: a hand-built entry with neither field claims everything', t => {
    // Unreachable through `readAnnotations`, which refuses such an entry, and
    // kept reachable on purpose: `claims` has to answer something for an entry
    // the compiler allowed, and "yes" is the only answer that does not silently
    // disable the entry.
    const entries = [
        { regex: null, hash: null, reason: 'no condition', action: /** @type {const} */ ('accept'), source: 's' },
    ];

    const { gaps } = applyAnnotations([labeledOf({ hash: undefined, slug: undefined })], {
        version: 1,
        entries,
    });

    t.is(gaps[0].known.reason, 'no condition');
});

// --- the counters --------------------------------------------------------

test('emptyAnnotations is an empty version-one file', t => {
    t.deepEqual(emptyAnnotations(), { version: 1, entries: [] });
});

test('summarizeAnnotations separates accepted, owed and untouched', t => {
    const gaps = [
        { known: { reason: 'r', action: 'accept', source: 's' } },
        { known: { reason: 'r', action: 'test', source: 's' } },
        { known: { reason: 'r', action: 'test', source: 's' } },
        {},
    ];

    t.deepEqual(summarizeAnnotations(/** @type {any} */ (gaps)), {
        accepted: 1,
        actionable: 3,
        owed: 2,
    });
});

test('summarizeAnnotations on an empty list is all zeros', t => {
    t.deepEqual(summarizeAnnotations([]), { accepted: 0, actionable: 0, owed: 0 });
});

