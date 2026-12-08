// @ts-check

/**
 * The command-line surface of `covgaps`: the flag table, the defaults, and one
 * validator per value that a string can carry.
 *
 * Every validator throws with the flag name in the message, because the caller
 * prints it once at the top level — a message like `Invalid value: 0` leaves
 * the reader hunting for which of eleven flags produced it.
 */

/** Where the report is read from when nothing is named. */
export const DEFAULT_REPORT = 'coverage/coverage-final.json';

/** Where the document is written when nothing is named. */
export const DEFAULT_OUTPUT = 'cov.md';

/** Where recorded decisions are looked for when `--annotations` is not given. */
export const DEFAULT_ANNOTATIONS = '.coverage-gaps.json';

/** Context lines around a gap that has no enclosing function to cut to. */
export const DEFAULT_CONTEXT = 2;

/** Hard cap on a snippet, applied after the function cut. */
export const DEFAULT_MAX_LINES = 80;

/** Orders the per-file sections can be written in. */
export const VALID_SORTS = ['alpha', 'gaps', 'percent'];

/**
 * How a snippet marks the lines of a gap.
 *
 * Re-declared here rather than imported from `../cov2md/highlight.js`: the two
 * packages are separate entry points with separate bundles, and one importing
 * the other for a three-item array would tie their releases together.
 */
export const VALID_HIGHLIGHTS = ['none', 'comment', 'gutter'];

/**
 * Every flag the command accepts.
 *
 * `no-git` and `no-timestamp` are listed as their own entries even though
 * `parseArgs` derives them as the negation of `git` and `timestamp`: the help
 * text has to name them, and a reader looking for `--no-git` should find it
 * spelled that way rather than infer it from a rule.
 *
 * `type` is `string` or `boolean` and nothing else; a test walks this table and
 * checks both, so a flag declared as `number` fails before the CLI runs.
 */
export const CLI_OPTIONS = {
    input: { type: 'string', short: 'i' },
    source: { type: 'string', short: 's' },
    output: { type: 'string', short: 'o' },
    json: { type: 'string' },
    annotations: { type: 'string' },
    baseline: { type: 'string' },
    'write-baseline': { type: 'string' },
    context: { type: 'string', short: 'c' },
    'max-lines': { type: 'string' },
    sort: { type: 'string' },
    title: { type: 'string', short: 't' },
    highlight: { type: 'string' },
    'absolute-path': { type: 'boolean' },
    git: { type: 'boolean' },
    timestamp: { type: 'boolean' },
    'no-git': { type: 'boolean' },
    'no-timestamp': { type: 'boolean' },
    force: { type: 'boolean', short: 'f' },
    quiet: { type: 'boolean', short: 'q' },
    help: { type: 'boolean', short: 'h' },
    version: { type: 'boolean', short: 'v' },
};

/**
 * Parse an integer flag and reject everything that is not one.
 *
 * The `String(value) !== text` check catches forms `Number` accepts and a
 * reader would not expect to work — `+10`, `1e2`, `0x10`. A flag named
 * `--max-lines` that silently accepts `1e2` is a flag whose value cannot be
 * grepped for.
 * @param {string} raw
 * @param {string} flag
 * @param {number} minimum
 * @returns {number}
 */
export function parseInteger(raw, flag, minimum) {
    const text = raw.trim();
    const value = Number(text);

    if (!Number.isInteger(value) || value < minimum || String(value) !== text) {
        throw new Error(
            'Invalid ' +
                flag +
                ' value: "' +
                raw +
                '". Expected an integer of at least ' +
                minimum +
                '.'
        );
    }
    return value;
}

/**
 * @param {string} raw
 * @returns {number} Non-negative context lines.
 */
export function parseContextOption(raw) {
    return parseInteger(raw, '--context', 0);
}

/**
 * @param {string} raw
 * @returns {number} Positive line cap.
 */
export function parseMaxLinesOption(raw) {
    return parseInteger(raw, '--max-lines', 1);
}

/**
 * @param {string} raw
 * @returns {import('./types.js').SortMode}
 */
export function parseSortOption(raw) {
    if (!VALID_SORTS.includes(raw)) {
        throw new Error(
            'Invalid --sort value: "' + raw + '". Expected one of: ' + VALID_SORTS.join(', ') + '.'
        );
    }
    return /** @type {import('./types.js').SortMode} */ (raw);
}

/**
 * @param {string} raw
 * @returns {import('./types.js').HighlightMode}
 */
export function parseHighlightOption(raw) {
    if (!VALID_HIGHLIGHTS.includes(raw)) {
        throw new Error(
            'Invalid --highlight value: "' +
                raw +
                '". Expected one of: ' +
                VALID_HIGHLIGHTS.join(', ') +
                '.'
        );
    }
    return /** @type {import('./types.js').HighlightMode} */ (raw);
}

/**
 * A path flag: non-empty after trimming, which catches `--json ''` before it
 * becomes a confusing `ENOENT` on an empty file name.
 * @param {string} raw
 * @param {string} flag
 * @returns {string}
 */
export function parsePathOption(raw, flag) {
    const text = raw.trim();
    if (text.length === 0) {
        throw new Error('Invalid ' + flag + ' value: the path is empty.');
    }
    return text;
}