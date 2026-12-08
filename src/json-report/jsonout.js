// @ts-check

/**
 * The machine-readable export: schema 2.
 *
 * Schema 1 carried one entry per gap with its label and line numbers. That is
 * enough to draw a table and not enough to do anything with: a consumer could
 * not tell whether the gap it saw yesterday is the one it sees today, could not
 * read the decision a human had already made about it, and could not see that
 * an `ignore` directive was sitting right next to it doing nothing.
 *
 * Schema 2 adds exactly those three things and nothing else. `label`, `kind`
 * and the line numbers are untouched, so a consumer that reads only those keeps
 * working — the new fields are added beside them, never in place of them.
 *
 * Fields appear only when they carry information. A gap built without
 * `decorateLabels` has no `hash`, and writing `"hash": null` would turn "the
 * caller did not decorate" into "this gap has no identity", which is a
 * different and false statement.
 */

import { writeFileSync } from 'node:fs';

/** @typedef {import('./types.js').AnnotatedGap} AnnotatedGap */
/** @typedef {import('./types.js').FileReport} FileReport */
/** @typedef {import('./types.js').DiffSummary} DiffSummary */
/** @typedef {import('./types.js').Totals} Totals */

/** Bumped when a consumer must change its reader. */
export const SCHEMA_VERSION = 2;

/**
 * One arm, with every field copied.
 *
 * The counts are the signal: an arm with `hits === 0` is a missing arm. There
 * is no separate `missingArms` list, deliberately — two places saying the same
 * thing is how they start disagreeing, and the test that used to assert the
 * absence of that field is still in place.
 * @param {import('./types.js').BranchArm} arm
 * @returns {Record<string, unknown>}
 */
function armEntry(arm) {
    return {
        arm: arm.arm,
        line: arm.line,
        column: arm.column,
        endLine: arm.endLine,
        endColumn: arm.endColumn,
        hits: arm.hits,
    };
}

/**
 * One gap.
 *
 * A block keeps its five schema-1 fields and gains nothing unless there is
 * something to gain: `synthetic`, `slug`, `hash`, `known` are appended in that
 * order only when set. That is what lets a schema-1 consumer and a schema-2
 * consumer read the same file, and what lets an old test compare a plain block
 * gap with `deepEqual` and still pass.
 * @param {AnnotatedGap} item
 * @returns {Record<string, unknown>}
 */
function gapEntry(item) {
    const gap = item.gap;

    /** @type {Record<string, unknown>} */
    const entry =
        gap.kind === 'block'
            ? {
                  label: item.label,
                  kind: 'block',
                  startLine: gap.start,
                  endLine: gap.end,
                  statements: gap.statements,
              }
            : {
                  label: item.label,
                  kind: 'branch',
                  type: gap.type,
                  line: gap.line,
                  column: gap.column,
                  arms: gap.arms.map(armEntry),
              };

    if (gap.kind === 'block' && gap.synthetic === true) {
        entry.synthetic = true;
    }
    if (typeof item.slug === 'string' && item.slug.length > 0) {
        entry.slug = item.slug;
    }
    if (typeof item.hash === 'string' && item.hash.length > 0) {
        entry.hash = item.hash;
    }
    if (item.known !== undefined && item.known !== null) {
        entry.known = { reason: item.known.reason, action: item.known.action };
    }

    return entry;
}

/**
 * One ignore directive and the verdict on it.
 *
 * The verdict travels with the directive rather than being left to the reader
 * to recompute, because the computation needs the gap list — which the reader
 * has, but would have to join by line number. `status` is one of `applied`,
 * `adjacent`, `ineffective`, `undetermined`.
 * @param {import('./types.js').IgnoreStatus} status
 * @returns {Record<string, unknown>}
 */
function ignoreEntry(status) {
    return {
        tool: status.range.tool,
        kind: status.range.kind,
        from: status.range.from,
        to: status.range.to,
        exact: status.range.exact,
        line: status.range.startLine,
        text: status.range.text,
        status: status.status,
        inside: status.inside,
        near: status.near,
    };
}

/**
 * One file.
 * @param {FileReport} file
 * @param {AnnotatedGap[]} items Gaps of this file, in document order.
 * @returns {Record<string, unknown>}
 */
function fileEntry(file, items) {
    /** @type {Record<string, unknown>} */
    const entry = {
        // The display path, not the raw one: the baseline is read back on a
        // machine whose working directory is the same, and `diff.js` keys
        // uncalled functions on this string. Mixing the two spellings would
        // make every function look newly dead.
        file: file.displayPath,
        sha256: file.sha256,
        mtimeMs: file.mtimeMs,
        totals: {
            statements: { ...file.totals.statements },
            branches: { ...file.totals.branches },
            functions: { ...file.totals.functions },
        },
        gaps: items.map(gapEntry),
        uncalledFunctions: file.uncoveredFunctions.map(fn => ({
            name: fn.name,
            line: fn.line,
        })),
    };

    const ignores = Array.isArray(file.ignoreStatuses) ? file.ignoreStatuses : [];
    if (ignores.length > 0) {
        entry.ignores = ignores.map(ignoreEntry);
    }

    return entry;
}

/**
 * @param {object} options
 * @param {string} options.report Path of the coverage report, as displayed.
 * @param {string} options.scope Scope line, as displayed.
 * @param {{ revision: string | null, dirty: string[], generated: string | null }} options.provenance
 * @param {Totals} options.totals
 * @param {FileReport[]} options.files
 * @param {AnnotatedGap[]} options.labeled
 * @param {DiffSummary | null} [options.diff]
 * @param {Array<{ source: string, reason: string }>} [options.unusedAnnotations]
 * @param {string | null} [options.annotationsPath]
 * @returns {Record<string, unknown>}
 */
export function buildModel(options) {
    const {
        report,
        scope,
        provenance,
        totals,
        files,
        labeled,
        diff = null,
        unusedAnnotations = [],
        annotationsPath = null,
    } = options;

    /** @type {Record<string, unknown>} */
    const model = {
        schema: SCHEMA_VERSION,
        generated: provenance.generated,
        revision: provenance.revision,
        dirty: provenance.dirty,
        report,
        scope,
        // Stated once, at the top, instead of in a doc comment nobody reads
        // from inside a program. Three numberings coexist in this file and
        // guessing wrong is an off-by-one that looks like a coverage bug.
        numbering: { lines: '1-based', columns: '0-based', arms: '1-based' },
        totals: {
            statements: { ...totals.statements },
            branches: { ...totals.branches },
            functions: { ...totals.functions },
        },
        files: [],
    };

    if (diff !== null) {
        model.diff = diff;
    }

    if (annotationsPath !== null) {
        model.annotations = {
            path: annotationsPath,
            unused: unusedAnnotations.map(entry => ({
                source: entry.source,
                reason: entry.reason,
            })),
        };
    }

    model.files = files.map(file =>
        fileEntry(
            file,
            labeled.filter(item => item.file === file)
        )
    );

    return model;
}

/**
 * Write the model with a trailing newline.
 *
 * A file without one is not wrong, but every diff of two of them then ends with
 * `\ No newline at end of file`, and a tool whose whole point is comparing two
 * JSON files should not add noise to that comparison.
 * @param {Record<string, unknown>} model
 * @param {string} path
 * @returns {void}
 */
export function writeModel(model, path) {
    writeFileSync(path, JSON.stringify(model, null, 2) + '\n', 'utf8');
}