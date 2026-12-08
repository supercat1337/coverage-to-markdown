// @ts-check

/**
 * The command-line surface of `covmap`: the flag table, the defaults, and the
 * one validator the table cannot express.
 *
 * Deliberately narrow. `covmap` renders an index and nothing else, so it does
 * not carry `--context`, `--max-lines`, `--highlight` or `--absolute-path`:
 * those exist to shape a snippet, and there are no snippets here. A flag that
 * cannot change the output is a flag that teaches the reader a lie about what
 * the command does.
 *
 * There is no `--json` and no `--write-baseline` either, and that is the
 * stronger decision. The model is written by `covgaps --json`; `covmap` only
 * reads one through `--baseline`. Two commands writing the same schema is two
 * places for it to drift, and the schema is the one thing both readers agree
 * on.
 */

import { parseInteger } from '../json-report/args.js';

/** Where the report is read from when nothing is named. */
export const DEFAULT_REPORT = 'coverage/coverage-final.json';

/** Where the index is written when nothing is named. */
export const DEFAULT_OUTPUT = 'covmap.md';

/** Where recorded decisions are looked for when `--annotations` is not given. */
export const DEFAULT_ANNOTATIONS = '.coverage-gaps.json';

/**
 * Longest anchor kept, in characters.
 *
 * An anchor is a key, not a quotation: long enough to tell two lines of one
 * span apart, short enough that forty of them cost less than the snippets the
 * index replaced. It is cut without an ellipsis — see `anchorKey` — because a
 * fragment carrying `…` is no longer a fragment of the line it came from, and
 * therefore can no longer be found by searching for it.
 */
export const DEFAULT_MAX_ANCHOR = 48;

/**
 * Shortest anchor the tool will accept.
 *
 * Below this an anchor stops distinguishing anything and starts repeating what
 * the line number already said. Refusing the value is better than producing an
 * index that looks keyed and is not.
 */
export const MIN_ANCHOR = 8;

/**
 * Every flag the command accepts.
 *
 * `anchor` and `no-anchor` are both declared for the same reason `cli.js`
 * declares `git` and `no-git`: `parseArgs` does not derive a negation, and a
 * reader looking for `--no-anchor` should find it spelled that way.
 */
export const CLI_OPTIONS = {
    input: { type: 'string', short: 'i' },
    source: { type: 'string', short: 's' },
    output: { type: 'string', short: 'o' },
    baseline: { type: 'string' },
    annotations: { type: 'string' },
    sort: { type: 'string' },
    anchor: { type: 'boolean' },
    'no-anchor': { type: 'boolean' },
    'max-anchor': { type: 'string' },
    git: { type: 'boolean' },
    'no-git': { type: 'boolean' },
    force: { type: 'boolean', short: 'f' },
    quiet: { type: 'boolean', short: 'q' },
    help: { type: 'boolean', short: 'h' },
    version: { type: 'boolean', short: 'v' },
};

/**
 * @param {string} raw
 * @returns {number} Anchor length in characters.
 */
export function parseMaxAnchorOption(raw) {
    return parseInteger(raw, '--max-anchor', MIN_ANCHOR);
}