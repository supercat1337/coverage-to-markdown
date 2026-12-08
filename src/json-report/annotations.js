// @ts-check

/**
 * The one decision worth remembering between runs.
 *
 * The report deliberately refuses to guess "a negative test is missing" versus
 * "unreachable by contract": that is a judgement about the code, not about the
 * coverage data. But it is also a judgement made *once*. Without a place to
 * write it down, every run asks the same question again, and the number a
 * reader cares about — how many gaps still need work — stays buried under the
 * ones already answered.
 *
 * So the answer lives in a file in the repository, next to the code it
 * describes:
 *
 *     {
 *         "version": 1,
 *         "accepted": [
 *             {
 *                 "match": "*\/#emitStarted:catch",
 *                 "reason": "event-emitter absorbs listener errors"
 *             }
 *         ]
 *     }
 *
 * `reason` is required. An annotation without one is a silenced gap, which is
 * the failure mode the whole format exists to prevent — the tool would be
 * helping to hide exactly what it was built to surface.
 *
 * Two ways to name a gap, because they answer different questions:
 *
 *   `match` — a glob over the stable slug. Good for a class of gaps ("every
 *             `catch` in this module is defensive"), fragile under a rename.
 *   `hash`  — a prefix of the stable hash. Good for one specific gap, survives
 *             renaming the function, but has to be copied out of a report.
 *
 * Both may be given; then both must hold. An entry that matches nothing is
 * reported rather than ignored: either the gap closed and the note is stale, or
 * the slug drifted and the decision silently stopped applying.
 */

import { readFileSync } from 'node:fs';

/** @typedef {import('./types.js').LabeledGap} LabeledGap */
/** @typedef {import('./types.js').AnnotatedGap} AnnotatedGap */
/** @typedef {import('./types.js').AnnotationEntry} AnnotationEntry */
/** @typedef {import('./types.js').AnnotationFile} AnnotationFile */

/** Where the file is looked for by default. */
export const DEFAULT_ANNOTATIONS = '.coverage-gaps.json';

/** Version of the file format, independent of the report schema. */
export const ANNOTATIONS_VERSION = 1;

/**
 * Minimum length accepted for a `hash` prefix.
 *
 * Two hex digits would match one gap in 256 and look authoritative while doing
 * it. Four is short enough to copy by hand and long enough that a wrong match
 * is unlikely in a project of the size this tool is pointed at.
 */
const MIN_HASH_PREFIX = 4;

/**
 * @param {unknown} value
 * @returns {boolean}
 */
function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Whether a string names one of the two actions.
 *
 * A type predicate rather than two inline comparisons, because the compiler
 * does not narrow `string` by `!==` against a literal: written inline, the
 * guard below validated the value and then threw away the result, leaving
 * `action` as `string` and every consumer of `KnownDecision.action` broken.
 * @param {string} value
 * @returns {value is 'accept' | 'test'}
 */
function isAction(value) {
    return value === 'accept' || value === 'test';
}

/**
 * Compile a `*`-only glob into a regular expression.
 *
 * Only `*` is special. Everything else is escaped, which matters because a slug
 * is full of regex punctuation — `#`, `.` and `:` — and a dot matching any
 * character would let `engine.js` match `engineXjs`.
 * @param {string} pattern
 * @returns {RegExp}
 */
function globToRegExp(pattern) {
    let out = '^';
    for (const ch of pattern) {
        out += ch === '*' ? '.*' : ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
    return new RegExp(out + '$');
}

/**
 * Validate one entry and compile it.
 * @param {unknown} raw
 * @param {number} index 1-based, for the error message.
 * @returns {AnnotationEntry}
 */
function compileEntry(raw, index) {
    const where = 'annotation #' + index;

    if (!isObject(raw)) {
        throw new Error(where + ' is not an object.');
    }

    const record = /** @type {Record<string, unknown>} */ (raw);
    const match = typeof record.match === 'string' ? record.match.trim() : '';
    const hash = typeof record.hash === 'string' ? record.hash.trim().toLowerCase() : '';

    if (match.length === 0 && hash.length === 0) {
        throw new Error(where + ' needs a "match" glob, a "hash" prefix, or both.');
    }
    if (hash.length > 0 && !/^[0-9a-f]+$/.test(hash)) {
        throw new Error(where + ' has a "hash" that is not hexadecimal: ' + hash);
    }
    if (hash.length > 0 && hash.length < MIN_HASH_PREFIX) {
        throw new Error(
            where +
                ' has a "hash" shorter than ' +
                MIN_HASH_PREFIX +
                ' characters: ' +
                hash +
                '. Use a longer prefix — a short one looks precise without being so.'
        );
    }

    const reason = typeof record.reason === 'string' ? record.reason.trim() : '';
    if (reason.length === 0) {
        throw new Error(
            where +
                ' has no "reason". An accepted gap without a reason is a silenced gap; ' +
                'write down why it is accepted, even if only "defensive, unreachable by contract".'
        );
    }

    // `action` exists so a decision can be recorded without being counted as
    // done: "test" means the gap is acknowledged and still owed a test, which
    // keeps it in the actionable number instead of hiding it.
    //
    // The default applies only when the key is absent or is not a string. A
    // *present* string is checked, and an unknown one is a hard error rather
    // than a fallback to "accept": a file that says "accepted" would otherwise
    // print as a recorded decision while counting as nothing anywhere.
    const rawAction = typeof record.action === 'string' ? record.action.trim() : 'accept';
    if (!isAction(rawAction)) {
        throw new Error(
            where + ' has an unknown "action": ' + rawAction + ' (expected accept or test).'
        );
    }
    const action = rawAction;

    return {
        regex: match.length > 0 ? globToRegExp(match) : null,
        hash: hash.length > 0 ? hash : null,
        reason,
        action,
        source: match.length > 0 ? match : 'hash ' + hash,
    };
}

/**
 * Read and validate the annotation file.
 * @param {string} annotationsPath
 * @returns {AnnotationFile}
 */
export function readAnnotations(annotationsPath) {
    /** @type {string} */
    let raw;
    try {
        raw = readFileSync(annotationsPath, 'utf8');
    } catch {
        throw new Error('Cannot read the annotation file: ' + annotationsPath);
    }

    /** @type {unknown} */
    let json;
    try {
        json = JSON.parse(raw);
    } catch (error) {
        /* c8 ignore next -- JSON.parse throws SyntaxError, which is an Error */
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(
            'Annotation file is not valid JSON: ' + annotationsPath + ' (' + message + ')'
        );
    }

    if (!isObject(json)) {
        throw new Error('Annotation file must be a JSON object: ' + annotationsPath);
    }

    const record = /** @type {Record<string, unknown>} */ (json);

    // A missing version is read as 1 rather than rejected: hand-written files
    // are the common case, and the shape has only ever had one version.
    const version = record.version === undefined ? ANNOTATIONS_VERSION : record.version;
    if (version !== ANNOTATIONS_VERSION) {
        throw new Error(
            'Annotation file version ' +
                String(version) +
                ' is not supported (this build reads version ' +
                ANNOTATIONS_VERSION +
                ').'
        );
    }

    if (!Array.isArray(record.accepted)) {
        throw new Error('Annotation file needs an "accepted" array: ' + annotationsPath);
    }

    const entries = record.accepted.map((entry, index) => compileEntry(entry, index + 1));
    return { version: ANNOTATIONS_VERSION, entries };
}

/**
 * An empty set, for callers that never read a file.
 * @returns {AnnotationFile}
 */
export function emptyAnnotations() {
    return { version: ANNOTATIONS_VERSION, entries: [] };
}

/**
 * Whether one compiled entry claims this gap.
 *
 * An entry that names a hash cannot claim a gap that has none. `hash` and `slug`
 * are optional on `LabeledGap` — `decorateLabels` may not have run — and
 * treating "no id" as a match would let a hand-built gap list be swallowed
 * whole by the first hash entry in the file. The guards also make the calls
 * below honest instead of a cast.
 * @param {AnnotationEntry} entry
 * @param {LabeledGap} item
 * @returns {boolean}
 */
function claims(entry, item) {
    if (entry.hash !== null) {
        if (typeof item.hash !== 'string' || !item.hash.startsWith(entry.hash)) {
            return false;
        }
    }
    if (entry.regex !== null) {
        if (typeof item.slug !== 'string' || !entry.regex.test(item.slug)) {
            return false;
        }
    }
    return true;
}

/**
 * Attach the recorded decision to every gap it claims.
 *
 * First entry wins, and `used` records which entries claimed something, so the
 * caller can report the rest as stale. That number is not cosmetic: an
 * annotation that keeps matching nothing is a decision that quietly stopped
 * applying, and the next reader will trust it.
 * @param {LabeledGap[]} labeled Gaps already carrying `slug` and `hash`.
 * @param {AnnotationFile} annotations
 * @returns {{ gaps: AnnotatedGap[], unused: Array<{ source: string, reason: string }> }}
 */
export function applyAnnotations(labeled, annotations) {
    /** @type {Set<string>} */
    const used = new Set();
    /** @type {AnnotatedGap[]} */
    const gaps = [];

    for (const item of labeled) {
        const entry = annotations.entries.find(candidate => {
            if (!claims(candidate, item)) {
                return false;
            }
            used.add(candidate.source);
            return true;
        });

        if (entry === undefined) {
            gaps.push({ ...item });
            continue;
        }

        gaps.push({
            ...item,
            known: { reason: entry.reason, action: entry.action, source: entry.source },
        });
    }

    const unused = annotations.entries
        .filter(entry => !used.has(entry.source))
        .map(entry => ({ source: entry.source, reason: entry.reason }));

    return { gaps, unused };
}

/**
 * Counts for the header line.
 *
 * `accepted` means a decision is recorded; `actionable` is what remains. The
 * second number is the one that belongs on a dashboard — the first is a
 * statement about the codebase, not a debt.
 * @param {AnnotatedGap[]} gaps
 * @returns {{ accepted: number, actionable: number, owed: number }}
 */
export function summarizeAnnotations(gaps) {
    let accepted = 0;
    let owed = 0;

    for (const item of gaps) {
        if (item.known === undefined) {
            continue;
        }
        if (item.known.action === 'test') {
            owed += 1;
        } else {
            accepted += 1;
        }
    }

    return { accepted, actionable: gaps.length - accepted, owed };
}