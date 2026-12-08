// @ts-check

/**
 * Selecting files out of the report, assembling their report objects, and
 * ordering them for display.
 */

import { resolve } from 'node:path';

import { applyAnnotations, emptyAnnotations, summarizeAnnotations } from './annotations.js';
import { toDisplayPath, percent } from './format.js';
import { decorateLabels } from './ids.js';
import { judgeIgnores, readIgnores } from './ignore.js';
import { analyzeFile } from './istanbul.js';
import { loadSource } from './source.js';

/** @typedef {import('./types.js').CoverageReport} CoverageReport */
/** @typedef {import('./types.js').CoverageEntry} CoverageEntry */
/** @typedef {import('./types.js').FileReport} FileReport */
/** @typedef {import('./types.js').SortMode} SortMode */
/** @typedef {import('./types.js').Totals} Totals */
/** @typedef {import('./types.js').LabeledGap} LabeledGap */
/** @typedef {import('./types.js').Gap} Gap */

/**
 * A line that holds nothing but closers and separators.
 *
 * Anchored and whitespace-tolerant: `}`, `});`, `);`, `]` and `,` all match;
 * a line with any identifier, literal or operator does not.
 */
const CLOSERS_ONLY = /^[{}()[\];,\s]*$/;

/**
 * Marker written into `reasons` for a line an ignore directive claims.
 *
 * Only two kinds get one. `start`/`stop` gives an exact range, so the claim is
 * a fact. `next N` gives a *statement* count that this tool reads as lines, so
 * the marker says `inferred` outright — a reader who trusts an inferred range
 * as much as an exact one is exactly the reader who then cannot explain why a
 * gap survived.
 *
 * `istanbul ignore if` / `else` / `file` describe no extent at all and are left
 * unmarked rather than guessed at; they still appear in the header count.
 */
const IGNORE_MARKERS = /** @type {Record<string, string>} */ ({
    'start-stop': 'ignored',
    next: 'ignored (inferred)',
});

/**
 * Whether every line of a block holds nothing but closing punctuation.
 *
 * Why this is worth a flag: once a `c8 ignore start/stop` pair wraps the body
 * of a `catch`, the brace that opens it stays uncovered as a branch, and the
 * brace that closes it stays uncovered as a *statement of its own*. v8 reports
 * it that way, so `line 458 · block · 1 statement never executed` is real
 * coverage data — but it is not an error path somebody forgot to test, and a
 * reader who treats it as one writes a test that cannot move the number.
 *
 * Comments are stripped before the check, because the brace usually carries an
 * explanation on the same line (`} // do not accumulate dead keys`).
 * @param {string[]} lines
 * @param {number} start 1-based, inclusive.
 * @param {number} end 1-based, inclusive.
 * @returns {boolean} True when the block is closers only, and not empty.
 */
function isCloserOnlyBlock(lines, start, end) {
    let sawCloser = false;

    for (let n = start; n <= end; n += 1) {
        // Same two passes as `matchOperator`: block comments first, then line
        // comments, so a `//` inside `/* … */` does not cut the line early.
        const text = (lines[n - 1] ?? '').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/.*$/, '');

        if (!CLOSERS_ONLY.test(text)) {
            return false;
        }
        if (text.trim().length > 0) {
            sawCloser = true;
        }
    }

    // A block of blank lines carries no closer; it is a different artefact and
    // is left to the phantom-line note rather than labelled here.
    return sawCloser;
}

/**
 * Mark a block gap whose lines are closers only.
 *
 * Applied after the analysis and after the branch filter, so the flag never
 * influences which gaps exist — it only changes how one existing gap is
 * described.
 * @param {Gap} gap
 * @param {{ lines: string[] } | null} source
 * @returns {Gap}
 */
function markSynthetic(gap, source) {
    if (gap.kind !== 'block' || source === null) {
        return gap;
    }
    if (!isCloserOnlyBlock(source.lines, gap.start, gap.end)) {
        return gap;
    }
    return { ...gap, synthetic: true };
}

/**
 * Copy the per-line reasons and add the ignore markers to them.
 *
 * A copy, not a mutation: `analyzeFile` owns that map, and a caller that
 * inspects the analysis directly must keep seeing the reasons v8 actually
 * produced rather than this module's annotations on top of them.
 * @param {Map<number, string[]>} reasons
 * @param {ReturnType<typeof judgeIgnores>} statuses
 * @returns {Map<number, string[]>}
 */
function withIgnoreMarkers(reasons, statuses) {
    /** @type {Map<number, string[]>} */
    const marked = new Map();
    for (const [line, notes] of reasons) {
        marked.set(line, [...notes]);
    }

    for (const status of statuses) {
        // Same guard as `ignoreNote`, one layer earlier: a status built by hand
        // carries `status` and nothing else, and this loop runs before a single
        // byte of the report exists. A missing `range` here is the whole run,
        // not one paragraph — and `judgeIgnores`' own shape is not the only
        // input this module will ever see.
        const kind = status.range?.kind;
        const marker = kind === undefined ? undefined : IGNORE_MARKERS[kind];
        if (marker === undefined) {
            continue;
        }
        for (let n = status.range.from; n <= status.range.to; n += 1) {
            const notes = marked.get(n) ?? [];
            if (notes.includes(marker)) {
                continue;
            }
            marked.set(n, [...notes, marker]);
        }
    }

    return marked;
}

/**
 * Pick report entries to analyse, honouring an optional source filter.
 * @param {CoverageReport} report
 * @param {string | undefined} sourceFilter
 * @returns {string[]} Paths of the selected files, as they appear in the report.
 */
export function selectFiles(report, sourceFilter) {
    const paths = Object.keys(report).sort();

    if (sourceFilter === undefined || sourceFilter.length === 0) {
        return paths;
    }

    const needle = sourceFilter.replace(/\\/g, '/');
    const normalized = paths.map(path => ({ path, norm: path.replace(/\\/g, '/') }));

    const exact = normalized.filter(
        item => item.norm === needle || resolve(item.path) === resolve(sourceFilter)
    );
    if (exact.length > 0) {
        return exact.map(item => item.path);
    }

    const trimmed = needle.replace(/^\.?\//, '');
    const suffix = normalized.filter(
        item => item.norm === trimmed || item.norm.endsWith('/' + trimmed)
    );
    if (suffix.length === 1) {
        return [suffix[0].path];
    }
    if (suffix.length > 1) {
        throw new Error(
            '--source matches several files: ' +
                suffix.map(item => item.norm).join(', ') +
                '. Pass a longer path.'
        );
    }

    // No separate basename stage: a name that ends with `/trimmed` or equals
    // `trimmed` is already caught above, and a normalised path cannot contain
    // the segment any other way than across a slash. The stage that used to sit
    // here was unreachable, and its two error strings were never printed.

    const preview = normalized
        .slice(0, 10)
        .map(item => '  ' + item.norm)
        .join('\n');
    throw new Error(
        '--source did not match any file in the report: ' +
            sourceFilter +
            (normalized.length > 0 ? '\nFiles in the report:\n' + preview : '')
    );
}

/**
 * Build the render-ready object for one report entry.
 * @param {string} filePath
 * @param {CoverageEntry} entry
 * @param {boolean} absolutePath
 * @returns {FileReport}
 */
export function buildFileReport(filePath, entry, absolutePath) {
    const analyzed = analyzeFile(filePath, entry);
    const source = loadSource(filePath);

    /** @type {Set<number>} */
    const blockLines = new Set();
    for (const gap of analyzed.gaps) {
        if (gap.kind === 'block') {
            for (let n = gap.start; n <= gap.end; n += 1) {
                blockLines.add(n);
            }
        }
    }

    // v8 reports a branch at column 0 on the blank line where an implicit
    // `else`, `default` or class field begins. Inside a block that already says
    // "never executed" it carries no information — the code is right above it
    // and marked, so the bullet only repeats the block in a second notation.
    // Dropped here rather than in the renderer, because a region must not form
    // around a gap that will not be printed.
    // Measured, not inferred: `buildReport` can only subtract counters, while
    // this loop is the one place that knows a branch was dropped *and why*.
    // The two numbers must agree; when they do not, the disagreement is a bug
    // in the tool, and a note that recomputes it in prose can never say that.
    let droppedArms = 0;
    /** Lines whose branch gap this module drops; the marker must go with it. */
    /** @type {Set<number>} */
    const droppedBranchLines = new Set();

    const kept = analyzed.gaps.filter(gap => {
        if (gap.kind !== 'branch' || !blockLines.has(gap.line)) {
            return true;
        }
        if (source === null) {
            return true;
        }
        // A line past the end of the file reads as empty, and the branch is
        // dropped — the decision the `files` test pins. A report describing a
        // line the source does not have is stale; a bullet for it would point
        // at nothing the reader can open, and the block above already says the
        // range never ran. The arm is still in the totals, so it is counted in
        // `droppedArms` and the header note states it, instead of leaving the
        // metric and the bullets to disagree in silence.
        if ((source.lines[gap.line - 1] ?? '').trim().length === 0) {
            droppedArms += gap.missingArms.length;
            droppedBranchLines.add(gap.line);
            return false;
        }
        return true;
    });

    // Description only: the flag says how to read the bullet, never whether
    // the gap exists. Counting is already done, so totals cannot move.
    const gaps = kept.map(gap => markSynthetic(gap, source));

    // Directives are read from the source and judged against the gaps that will
    // be printed, in that order. Judging against `analyzed.gaps` instead would
    // let a phantom branch that never reaches the document count as proof that
    // a directive failed.
    const ignores = source === null ? [] : readIgnores(source.lines);
    const ignoreStatuses = judgeIgnores(
        ignores,
        gaps.map(gap => {
            const start = gap.kind === 'block' ? gap.start : gap.line;
            const end = gap.kind === 'block' ? gap.end : gap.line;
            // The "label" of a judged gap is its first line, not `G7`. The
            // reader's next action is to move a comment by a few lines, so a
            // line number is what the note has to speak in — and unlike a label
            // it cannot have shifted by the time the note is read.
            return { label: String(start), start, end };
        })
    );

    // The marker and the bullet come from one gap and must not outlive each
    // other. `analyzeFile` wrote `BRANCH` from `branchGaps`; this module then
    // dropped the phantom, and line 176 kept `← UNCOVERED · BRANCH` beside a
    // list that mentioned no branch. The header note now states the arm count;
    // a per-line marker would have to name a gap, and there is none.
    const reasons = withIgnoreMarkers(analyzed.reasons, ignoreStatuses);
    for (const line of droppedBranchLines) {
        const notes = reasons.get(line);
        if (notes === undefined) {
            continue;
        }
        const rest = notes.filter(note => !note.startsWith('BRANCH'));
        if (rest.length === 0) {
            reasons.delete(line);
        } else {
            reasons.set(line, rest);
        }
    }

    return {
        path: filePath,
        displayPath: absolutePath ? filePath : toDisplayPath(filePath),
        sourceLines: source ? source.lines : null,
        sha256: source ? source.sha256 : null,
        mtimeMs: source ? source.mtimeMs : null,
        blockLines,
        droppedArms,
        orphanArms: analyzed.orphanArms,
        totals: analyzed.totals,
        gaps,
        reasons,
        ignores,
        ignoreStatuses,
        uncoveredFunctions: analyzed.uncoveredFunctions,
        functions: analyzed.functions,
    };
}

/**
 * @param {FileReport[]} files
 * @param {SortMode} mode
 * @returns {FileReport[]} Sorted copy.
 */
export function sortFiles(files, mode) {
    const list = [...files];

    if (mode === 'gaps') {
        list.sort(
            (a, b) => b.gaps.length - a.gaps.length || a.displayPath.localeCompare(b.displayPath)
        );
        return list;
    }

    if (mode === 'percent') {
        /**
         * @param {FileReport} file
         * @returns {number}
         */
        const share = file =>
            percent(file.totals.statements.covered, file.totals.statements.total) ?? 101;
        list.sort((a, b) => share(a) - share(b) || a.displayPath.localeCompare(b.displayPath));
        return list;
    }

    list.sort((a, b) => a.displayPath.localeCompare(b.displayPath));
    return list;
}

/**
 * @param {FileReport[]} files
 * @returns {Totals} Sum of every file's counters.
 */
export function sumTotals(files) {
    /** @type {Totals} */
    const totals = {
        statements: { covered: 0, total: 0 },
        branches: { covered: 0, total: 0 },
        functions: { covered: 0, total: 0 },
    };

    /** @type {(keyof Totals)[]} */
    const keys = ['statements', 'branches', 'functions'];
    for (const file of files) {
        for (const key of keys) {
            totals[key].covered += file.totals[key].covered;
            totals[key].total += file.totals[key].total;
        }
    }

    return totals;
}

/**
 * Assign the per-run `G1..GN` labels that both the prose and the JSON use.
 * Living here keeps the two renderers from disagreeing about numbering.
 * @param {FileReport[]} files
 * @returns {LabeledGap[]}
 */
export function assignLabels(files) {
    /** @type {LabeledGap[]} */
    const labeled = [];
    let counter = 0;

    for (const file of files) {
        for (const gap of file.gaps) {
            counter += 1;
            labeled.push({ label: 'G' + counter, file, gap });
        }
    }

    return labeled;
}

/**
 * The whole labelling chain, in one place.
 *
 * Three passes with three different lifetimes, and the order is not optional:
 *
 *   `assignLabels`     — `G1..GN`, per run, for the conversation;
 *   `decorateLabels`   — `slug` and `hash`, stable across runs;
 *   `applyAnnotations` — the recorded decision, matched against the stable ids.
 *
 * Annotations are applied last because they match on `hash`/`slug`, and applied
 * to the decorated list rather than to files because a decision belongs to a
 * gap, not to a file: moving a function to another module keeps its annotation
 * as long as the file name in the slug still matches.
 * @param {FileReport[]} files
 * @param {import('./types.js').AnnotationFile} [annotations]
 * @returns {{ labeled: import('./types.js').AnnotatedGap[], unused: Array<{ source: string, reason: string }>, summary: { accepted: number, actionable: number, owed: number } }}
 */
export function labelGaps(files, annotations = emptyAnnotations()) {
    const decorated = decorateLabels(assignLabels(files));
    const applied = applyAnnotations(decorated, annotations);

    return {
        labeled: applied.gaps,
        unused: applied.unused,
        summary: summarizeAnnotations(applied.gaps),
    };
}
