// @ts-check

/**
 * Comparing this run with the previous one.
 *
 * Coverage work is iterative: a gap is found, a test is written, the run is
 * repeated, and the interesting question is not "how many gaps are there" but
 * "did the ones I worked on close, and did anything new appear". The document
 * has always answered the first and left the second to memory — which is
 * exactly how three new gaps and twenty-one closed ones get reconstructed from
 * recollection in a pull-request comment.
 *
 * The comparison is keyed on the stable hash from `ids.js`, never on `G` labels
 * or line numbers. A baseline written before stable ids existed is still
 * accepted, but the answer is then labelled as approximate: matching by line
 * number turns any shift in the file into a closed gap plus a new one, and a
 * confidently wrong diff is worse than none.
 *
 * A baseline is the JSON export of an earlier run, written with
 * `--json cov.base.json`. Nothing else is needed: the file already carries
 * `slug`, `hash` and the per-file counters.
 */

import { readFileSync } from 'node:fs';

/** @typedef {import('./types.js').AnnotatedGap} AnnotatedGap */
/** @typedef {import('./types.js').FileReport} FileReport */
/** @typedef {import('./types.js').BaselineEntry} BaselineEntry */
/** @typedef {import('./types.js').Baseline} Baseline */
/** @typedef {import('./types.js').DiffSummary} DiffSummary */

/**
 * How a comparison keys its entries.
 *
 * `stable` — the baseline carries hashes, so a gap is recognised across a line
 * shift. `line` — it does not, so the key is the reported line and every edit
 * above a gap reads as a close plus an open.
 */
/** @typedef {'stable' | 'line'} DiffMode */

/**
 * @param {unknown} value
 * @returns {boolean}
 */
function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Read a baseline written by `--json`.
 * @param {string} baselinePath
 * @returns {Baseline}
 */
export function readBaseline(baselinePath) {
    /** @type {string} */
    let raw;
    try {
        raw = readFileSync(baselinePath, 'utf8');
    } catch {
        throw new Error('Cannot read the baseline: ' + baselinePath);
    }

    /** @type {unknown} */
    let json;
    try {
        json = JSON.parse(raw);
    } catch (error) {
        /* c8 ignore next -- JSON.parse throws SyntaxError, which is an Error */
        const message = error instanceof Error ? error.message : String(error);
        throw new Error('Baseline is not valid JSON: ' + baselinePath + ' (' + message + ')');
    }

    if (!isObject(json)) {
        throw new Error('Baseline must be a JSON object: ' + baselinePath);
    }

    const record = /** @type {Record<string, unknown>} */ (json);
    if (!Array.isArray(record.files)) {
        throw new Error(
            'Baseline has no "files" array: ' +
                baselinePath +
                '. Pass the file written by --json from an earlier run, not a coverage report.'
        );
    }

    const schema = typeof record.schema === 'number' ? record.schema : 0;
    const generated = typeof record.generated === 'string' ? record.generated : null;
    const revision = typeof record.revision === 'string' ? record.revision : null;

    return { schema, generated, revision, files: record.files };
}

/**
 * Flatten a baseline into keyed entries.
 * @param {Baseline} baseline
 * @returns {{ entries: Map<string, BaselineEntry>, mode: DiffMode }}
 */
function baselineEntries(baseline) {
    /** @type {Map<string, BaselineEntry>} */
    const entries = new Map();
    let mode = /** @type {DiffMode} */ ('stable');

    for (const rawFile of baseline.files) {
        if (!isObject(rawFile)) {
            continue;
        }
        const file = /** @type {Record<string, unknown>} */ (rawFile);
        const path = typeof file.file === 'string' ? file.file : '';

        const gaps = Array.isArray(file.gaps) ? file.gaps : [];
        for (const rawGap of gaps) {
            if (!isObject(rawGap)) {
                continue;
            }
            const gap = /** @type {Record<string, unknown>} */ (rawGap);
            const hash = typeof gap.hash === 'string' ? gap.hash : '';
            const kind = typeof gap.kind === 'string' ? gap.kind : 'gap';
            const line =
                typeof gap.startLine === 'number'
                    ? gap.startLine
                    : typeof gap.line === 'number'
                      ? gap.line
                      : null;

            // No hash means the baseline predates stable ids. The key still has
            // to be something; the line is the best available, and the mode is
            // downgraded so the caller can say so out loud.
            const key = hash.length > 0 ? 'g:' + hash : 'l:' + path + '|' + kind + '|' + line;
            if (hash.length === 0) {
                mode = 'line';
            }

            entries.set(key, {
                file: path,
                label: typeof gap.label === 'string' ? gap.label : '',
                kind,
                slug: typeof gap.slug === 'string' ? gap.slug : null,
                hash: hash.length > 0 ? hash : null,
                line,
            });
        }

        // Never-called functions are reportable items too: a function that was
        // dead last run and is dead now is not news, but one that appears is.
        const uncalled = Array.isArray(file.uncalledFunctions) ? file.uncalledFunctions : [];
        for (const rawFn of uncalled) {
            if (!isObject(rawFn)) {
                continue;
            }
            const fn = /** @type {Record<string, unknown>} */ (rawFn);
            if (typeof fn.name !== 'string') {
                continue;
            }
            entries.set('u:' + path + '|' + fn.name, {
                file: path,
                label: fn.name,
                kind: 'uncalled',
                slug: path + '#function:' + fn.name,
                hash: null,
                line: typeof fn.line === 'number' ? fn.line : null,
            });
        }
    }

    return { entries, mode };
}

/**
 * Flatten this run into the same keyed shape.
 *
 * Keyed by the same hash the baseline carries, so the two sides cannot disagree
 * about what "the same gap" means. Uncalled functions are matched by name: a
 * function has no arms and no lines, so its name is its identity.
 * @param {AnnotatedGap[]} labeled
 * @param {FileReport[]} files
 * @returns {Map<string, BaselineEntry>}
 */
function currentEntries(labeled, files) {
    /** @type {Map<string, BaselineEntry>} */
    const entries = new Map();

    for (const item of labeled) {
        entries.set('g:' + item.hash, {
            file: item.file.displayPath,
            label: item.label,
            kind: item.gap.kind,
            slug: item.slug ?? null,
            hash: item.hash ?? null,
            line: item.gap.kind === 'block' ? item.gap.start : item.gap.line,
        });
    }

    for (const file of files) {
        for (const fn of file.uncoveredFunctions) {
            entries.set('u:' + file.displayPath + '|' + fn.name, {
                file: file.displayPath,
                label: fn.name,
                kind: 'uncalled',
                slug: file.displayPath + '#function:' + fn.name,
                hash: null,
                line: fn.line,
            });
        }
    }

    return entries;
}

/**
 * Compare this run with the baseline.
 *
 * Three outcomes, and the naming matters. `closed` is progress and belongs in
 * the first line of a report; `new` is a regression or a newly written test that
 * exposed unexercised code; `open` is the work that remains. An `open` gap with
 * a recorded decision is counted as `accepted`, not as work.
 * @param {AnnotatedGap[]} labeled
 * @param {FileReport[]} files
 * @param {Baseline} baseline
 * @returns {DiffSummary}
 */
export function diffAgainst(labeled, files, baseline) {
    const previous = baselineEntries(baseline);
    const current = currentEntries(labeled, files);

    /** @type {DiffSummary['new']} */
    const added = [];
    /** @type {DiffSummary['closed']} */
    const closed = [];
    let open = 0;
    let accepted = 0;

    for (const item of labeled) {
        const key = 'g:' + item.hash;
        if (!previous.entries.has(key)) {
            added.push({
                file: item.file.displayPath,
                label: item.label,
                slug: item.slug ?? null,
                hash: item.hash ?? null,
                line: item.gap.kind === 'block' ? item.gap.start : item.gap.line,
                known: item.known !== undefined,
            });
            if (item.known !== undefined && item.known.action === 'accept') {
                accepted += 1;
            }
            continue;
        }

        open += 1;
        if (item.known !== undefined && item.known.action === 'accept') {
            accepted += 1;
        }
    }

    for (const file of files) {
        for (const fn of file.uncoveredFunctions) {
            const key = 'u:' + file.displayPath + '|' + fn.name;
            if (!previous.entries.has(key)) {
                added.push({
                    file: file.displayPath,
                    label: fn.name,
                    slug: file.displayPath + '#function:' + fn.name,
                    hash: null,
                    line: fn.line,
                    known: false,
                });
                continue;
            }
            open += 1;
        }
    }

    for (const [key, entry] of previous.entries) {
        if (current.has(key)) {
            continue;
        }
        closed.push({
            file: entry.file,
            label: entry.label,
            slug: entry.slug,
            hash: entry.hash,
            line: entry.line,
        });
    }

    return {
        mode: previous.mode,
        baseline: {
            generated: baseline.generated,
            revision: baseline.revision,
            schema: baseline.schema,
        },
        new: added,
        closed,
        open,
        accepted,
    };
}

/**
 * One-line summary: `21 closed · 0 new · 8 open · 2 accepted`.
 *
 * Clamped to the same three numbers a reader can act on. The raw gap total is
 * already in the table above; repeating it here would compete with the delta,
 * which is the reason this line exists.
 * @param {DiffSummary} summary
 * @returns {string}
 */
export function diffLine(summary) {
    const parts = [
        summary.closed.length + ' closed',
        summary.new.length + ' new',
        summary.open + ' open',
    ];
    if (summary.accepted > 0) {
        parts.push(summary.accepted + ' accepted');
    }
    return parts.join(' · ');
}
