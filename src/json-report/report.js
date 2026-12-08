// @ts-check

/**
 * Assembling the whole Markdown document: provenance header, per-file table,
 * gap sections, and the lists of files with nothing to report.
 *
 * There is no machine-readable appendix here on purpose. The raw istanbul
 * JSON is already the source of truth for programs, and a second copy inside
 * a human-readable document only raised the question of which copy to trust
 * while doubling the reading time. `--json` writes the same gaps to a
 * separate file for anyone who needs data instead of prose.
 */

import { summarizeAnnotations } from './annotations.js';
import { diffLine } from './diff.js';
import { code, metricLine, percentText } from './format.js';
import { summarizeIgnores } from './ignore.js';
import { groupRegions, labelRange } from './regions.js';
import { renderRegion } from './render.js';

/**
 * Above this many stale files the warning summarises instead of listing: when
 * nearly everything is stale, the list stops being information and becomes
 * scrollback.
 */
const STALE_LISTED = 5;

/** Above this many changed files, `Dirty:` counts directories instead of naming them. */
const DIRTY_NAMED = 5;

/** @typedef {import('./types.js').FileReport} FileReport */
/** @typedef {import('./types.js').HighlightMode} HighlightMode */
/** @typedef {import('./types.js').LabeledGap} LabeledGap */
/** @typedef {import('./types.js').Metric} Metric */
/** @typedef {import('./types.js').Region} Region */
/** @typedef {import('./types.js').ReportOptions} ReportOptions */

/**
 * `1 file` / `2 files`, so no count on a slide reads as a label.
 * @param {number} count
 * @param {string} one
 * @param {string} many
 * @returns {string}
 */
function plural(count, one, many) {
    return count + ' ' + (count === 1 ? one : many);
}

/**
 * @param {FileReport} file
 * @returns {string} Row of the per-file table.
 */
function fileTableRow(file) {
    const cells = [
        code(file.displayPath),
        file.sha256 === null ? '—' : code(file.sha256),
        file.totals.statements.covered + '/' + file.totals.statements.total,
        file.totals.branches.covered + '/' + file.totals.branches.total,
        file.totals.functions.covered + '/' + file.totals.functions.total,
        // Reportable items, not gaps: a never-called function sends the reader
        // to a section just as a gap does. The old count printed `0` for a file
        // that then had a `Never called:` line in its body — the summary said
        // clean, the details said dirty, and a reader who stopped at the table
        // was misled.
        String(file.gaps.length + file.uncoveredFunctions.length),
    ];
    return '| ' + cells.join(' | ') + ' |';
}

/**
 * @param {HighlightMode} highlight
 * @returns {string[]} Bullet lines explaining the snippet markers.
 */
function markerLegend(highlight) {
    if (highlight === 'gutter') {
        return [
            code('>') +
                ' in the gutter marks a line that belongs to a gap; the trailing note names the kind.',
        ];
    }
    if (highlight === 'none') {
        return [
            'Snippets carry only line-number comments; the gap kind is stated in each section heading.',
        ];
    }
    return [
        code('// 176 ← UNCOVERED') + ' — the line never executed.',
        // The bare word, not `BRANCH 1/1`. The fraction was the arm index and
        // the total number of arms, so a `catch` and a one-armed `if` — most
        // gaps in real code — printed `1/1`, which reads as "1 of 1 covered":
        // the opposite of what it means. It now appears only where a line
        // carries two branches and the index is the only thing telling the
        // bullets apart.
        code('// 12 ← BRANCH') +
            ' — the line holds a branch with at least one arm that never executed. The marker ' +
            'never carries the arm index: an index names an arm within one branch, and two ' +
            'branches on one line are told apart by the column in the bullet. Which arm never ' +
            'ran is said in words, as in ' +
            code('else side') +
            '.',
        // The two markers differ in how much the tool actually knows.
        // `start`/`stop` names an exact range; `next N` counts statements and
        // this tool reads that count as lines, which is right often enough to
        // be useful and wrong often enough that the difference has to be on
        // the line itself.
        code('// 12 ← ignored') +
            ' — the line is inside a ' +
            code('c8 ignore start') +
            '/' +
            code('stop') +
            ' pair, so its absence from the counts is deliberate. ' +
            code('← ignored (inferred)') +
            ' means the line falls in a ' +
            code('c8 ignore next') +
            ' range instead, where the extent is inferred from the line count and may be off by one.',
    ];
}

/**
 * @param {HighlightMode} highlight
 * @param {boolean} hasAnnotations
 * @returns {string[]} Every bullet of the reading guide.
 */
function legend(highlight, hasAnnotations) {
    /** @type {string[]} */
    const lines = [];

    lines.push(
        '- Each bullet ends with ' +
            code('id a1b2c3d4') +
            ': a stable name built from the file, the enclosing function and the branch role, ' +
            'and never from a line number. ' +
            code('G1') +
            ' is for this conversation; the id survives a reformat and is what a ticket or an ' +
            'ignore comment should cite. An edited error message keeps the same id, because ' +
            'the text is not part of it.'
    );

    for (const item of markerLegend(highlight)) {
        lines.push('- ' + item);
    }

    if (hasAnnotations) {
        lines.push(
            '- ' +
                code('known: …') +
                ' records a decision from the annotation file: the gap is real and deliberately ' +
                'not going to be tested. ' +
                code('owed a test: …') +
                ' records the other half of that decision — understood, still owed.'
        );
    }

    return lines;
}

/**
 * The `Never called:` block for one file: a heading and one bullet per function.
 *
 * A list, not the run-on sentence this used to be. Six functions joined with
 * `; ` produced three wrapped lines in which every item read as a clause of the
 * one before it, and a reader scanning for one name had to read all six.
 *
 * The function counter is independent of the statement and the arm counters: a
 * no-op callback or an empty method has `f === 0` and contributes no gap, so
 * this block used to name code the document never printed, and the reader could
 * not tell "the snippet is three sections down" from "there is nothing to show".
 *
 * A region is found by matching the function span, not by asking whether the
 * reported line falls inside the window: a long function is capped at
 * `--max-lines`, and the window then legitimately starts below the declaration.
 * `owner` names the enclosing function for the whole window, cut or not.
 * @param {FileReport} file
 * @param {Region[]} regions Regions already grouped for this file.
 * @returns {string[]} Heading, a blank line, then one bullet per function.
 */
function neverCalledNote(file, regions) {
    /** @type {string[]} */
    const lines = ['Never called (' + file.uncoveredFunctions.length + '):', ''];

    for (const fn of file.uncoveredFunctions) {
        // Copied to a local first: TypeScript re-widens a property inside a
        // callback, because `fn.line` is not a constant from the compiler's
        // point of view — the closure could observe a later write.
        const line = fn.line;
        const covering =
            line === null
                ? undefined
                : regions.find(region => {
                      // `owner`, not `fn`: `fn` is null for a function shorter
                      // than MIN_FUNCTION_SPAN (eight lines), and reading that
                      // as "no function" printed `nothing to print` next to the
                      // very section that prints the function. That is the same
                      // mistake the heading made once; the two must use one key.
                      const span = region.win.owner;
                      return span !== null && span.declLine === line;
                  });

        const where = line === null ? '' : ' · line ' + line;
        const ref =
            covering !== undefined
                ? ' · see ' + labelRange(covering.gaps.map(item => item.label))
                : ' · nothing to print';

        lines.push('- ' + code(fn.name) + where + ref);
    }

    return lines;
}

/**
 * Files changed after the revision, in one line of bounded length.
 *
 * Two answers under one name, because the reader's question changes with the
 * size of the list. Three changed files are worth naming: they are probably
 * mine, and the report is about them. Twenty-five are not — the list becomes a
 * wall that pushes the table off the first screen, and the useful fact is
 * *where* the work is, which a per-directory count states in sixty characters.
 *
 * The threshold is the point where the name list stops fitting on one line next
 * to the label. It is not about aesthetics: a `Dirty:` line that wraps is read
 * as two lines by everything downstream, including the person scrolling.
 * @param {string[]} files Paths, as git printed them.
 * @returns {string}
 */
function dirtySummary(files) {
    if (files.length === 0) {
        return 'none';
    }

    if (files.length <= DIRTY_NAMED) {
        return files.length + ' file(s) — ' + files.map(code).join(', ');
    }

    /** @type {Map<string, number>} */
    const byDir = new Map();

    for (const file of files) {
        const normal = file.replace(/\\/g, '/');
        const cut = normal.lastIndexOf('/');
        // `./x.js` and `x.js` are the same directory; the trailing slash keeps
        // `src/` from being confused with a file called `src`.
        const dir = cut === -1 ? './' : normal.slice(0, cut + 1);
        byDir.set(dir, (byDir.get(dir) ?? 0) + 1);
    }

    // Widest first, then alphabetical: the reader wants the hot spot, and a
    // stable order for the rest so two reports of the same tree match.
    const parts = [...byDir.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([dir, count]) => dir + ' ' + count);

    return files.length + ' file(s) — ' + parts.join(' · ');
}

/**
 * @param {ReportOptions} options
 * @returns {string} The complete Markdown document.
 */
export function buildReport(options) {
    const {
        title,
        reportDisplay,
        scopeText,
        files,
        labeled,
        totals,
        contextLines,
        maxLines,
        highlight,
        provenance,
        // A caller that predates the staleness check, or a test that builds
        // options by hand, must not crash: "unknown" is the honest default, and
        // it prints nothing.
        freshness = { reportTime: null, stale: [], checked: 0 },
        // Same rule for the three later additions: absent means "this run did
        // not ask", and every one of them prints nothing rather than zero.
        diff = null,
        unusedAnnotations = [],
    } = options;

    /** @type {string[]} */
    const out = [];
    /** @type {(...lines: string[]) => void} */
    const push = (...lines) => {
        out.push(...lines);
    };

    // --- header ---------------------------------------------------------
    push('# ' + title, '');
    push('Report: ' + code(reportDisplay), '');
    push('Scope: ' + scopeText, '');

    // Printed even without git: the reader must be able to tell "this document
    // was generated outside a repository" from "this document forgot to say".
    push(
        'Revision: ' +
            (provenance.revision === null ? '— (git unavailable)' : code(provenance.revision))
    );

    // `Dirty` only when a revision is known: without one, "no dirty files" would
    // claim the tree was checked and clean, which is exactly what we cannot say.
    if (provenance.revision !== null) {
        push('Dirty: ' + dirtySummary(provenance.dirty));
    }

    // Blank line between the revision block and the timestamp, and exactly one
    // after it. Pushing the blank inside the conditional left the timestamp
    // glued to `Dirty` and doubled the gap before the table.
    push('');

    if (provenance.generated !== null) {
        push('Generated: ' + code(provenance.generated), '');
    }

    // --- the three later summaries --------------------------------------
    //
    // Each answers a question the gap total cannot: how much of this is a
    // debt, how much moved since last time, and whether the ignore comments
    // are doing what they claim. Computed from the data the document already
    // carries rather than passed in twice, so the prose and the JSON cannot
    // disagree about a count.

    const annotationSummary = summarizeAnnotations(labeled);
    // Kept as a list as well as a summary: `undetermined` lumps two different
    // diagnoses together, and telling them apart in the header needs to know
    // which ranges produced the count, not just how many.
    const ignoreStatuses = files.flatMap(file => file.ignoreStatuses ?? []);
    const ignoreSummary = summarizeIgnores(ignoreStatuses);

    if (diff !== null) {
        push(
            'Since last: ' +
                diffLine(diff) +
                // A baseline written before stable ids carries no hashes, and
                // the comparison then keys on line numbers — where an inserted
                // blank line above a gap reads as one closed and one new. Said
                // out loud, because a confidently wrong delta is worse than
                // none at all.
                (diff.mode === 'line'
                    ? ' (approximate: the baseline has no stable ids, so a shifted line ' +
                      'counts as one closed and one new — regenerate the baseline to fix this)'
                    : '')
        );
    }

    if (annotationSummary.accepted > 0 || annotationSummary.owed > 0) {
        const parts = [
            annotationSummary.accepted + ' known-intentional',
            annotationSummary.actionable + ' actionable',
        ];
        if (annotationSummary.owed > 0) {
            parts.push(annotationSummary.owed + ' owed a test');
        }
        push('Accepted: ' + parts.join(' · '));
    }

    if (ignoreSummary.total > 0) {
        /** @type {string[]} */
        const parts = [
            ignoreSummary.total + ' directive' + (ignoreSummary.total === 1 ? '' : 's'),
            ignoreSummary.applied + ' applied',
        ];
        if (ignoreSummary.adjacent > 0) {
            parts.push(ignoreSummary.adjacent + ' adjacent');
        }
        if (ignoreSummary.ineffective > 0) {
            parts.push(ignoreSummary.ineffective + ' ineffective');
        }
        if (ignoreSummary.undetermined > 0) {
            // `undetermined` covers two diagnoses the document used to print as
            // one word. `if`, `else` and `file` name no line extent and never
            // will; a lone `stop` is a mistake in the source — or an opening
            // comment the scanner could not read, which is a defect in this
            // tool. Calling both "without a line extent" described the tool's
            // reading instead of the code's problem, and on `ids.js` it did so
            // about a pair that claims an exact range.
            // Count the one identifiable diagnosis and treat the rest as the
            // other. A hand-made status may carry no `range` at all —
            // `summarizeIgnores` reads only `.status`, and its own test builds
            // `[{ status: 'applied' }]` — so `buildReport` must not start
            // demanding a field nothing else needed. Counting positively also
            // means no subtraction can drift from `undetermined`.
            const strayStops = ignoreStatuses.filter(
                status => status.status === 'undetermined' && status.range?.kind === 'stop'
            ).length;
            const noExtent = ignoreSummary.undetermined - strayStops;

            if (noExtent > 0) {
                parts.push(noExtent + ' without a line extent');
            }
            if (strayStops > 0) {
                parts.push(strayStops + ' stray stop');
            }
        }
        push('Ignore directives: ' + parts.join(' · '));

        // The one case that deserves a sentence of its own: a directive the
        // report contradicts. It is the only finding here that is a defect
        // rather than a state.
        if (ignoreSummary.ineffective > 0) {
            push(
                '> **Broken ignore directive:** a gap is reported inside lines a directive ' +
                    'claims to exclude, so those lines are in the counts anyway. Widen the pair, ' +
                    'or drop it and write the test — see the affected sections below.'
            );
        }
    }

    if (unusedAnnotations.length > 0) {
        const named = unusedAnnotations.map(entry => code(entry.source)).join(', ');
        push(
            '> **Unused annotations:** ' +
                unusedAnnotations.length +
                ' entr' +
                (unusedAnnotations.length === 1 ? 'y matches' : 'ies match') +
                ' no gap — ' +
                named +
                '. Either the gap closed, or the slug drifted when code was renamed, and the ' +
                'decision silently stopped applying.'
        );
    }

    // One blank line, from one condition, after the whole block. It has to list
    // every branch that can print a sentence above it — not the branches that
    // were there when it was written. `owed` without `accepted` prints
    // `Accepted:` and used to leave the table glued to it; an unused-annotation
    // note pushed its own blank and then this one pushed a second. Both were
    // invisible because the only test that reads the blank goes through `diff`.
    if (
        diff !== null ||
        annotationSummary.accepted > 0 ||
        annotationSummary.owed > 0 ||
        ignoreSummary.total > 0 ||
        unusedAnnotations.length > 0
    ) {
        push('');
    }

    if (freshness.stale.length > 0) {
        const listed = freshness.stale.slice(0, STALE_LISTED).map(code).join(', ');
        const rest =
            freshness.stale.length > STALE_LISTED
                ? ' and ' + (freshness.stale.length - STALE_LISTED) + ' more'
                : '';
        push(
            '> **Stale coverage:** ' +
                freshness.stale.length +
                ' of ' +
                freshness.checked +
                ' source file(s) changed after this report was written — ' +
                listed +
                rest +
                '.',
            '> Line numbers below may point at code that has since moved. Regenerate before ' +
                'trusting a snippet, for example: `npx c8 --all --reporter=json ava`.',
            ''
        );
    }

    // --- totals ---------------------------------------------------------
    push('| Metric | Covered | Total | Percent |', '| --- | ---: | ---: | ---: |');
    /** @type {[string, Metric][]} */
    const metricRows = [
        ['Statements', totals.statements],
        ['Branches', totals.branches],
        ['Functions', totals.functions],
    ];
    for (const [name, value] of metricRows) {
        push(
            '| ' +
                name +
                ' | ' +
                value.covered +
                ' | ' +
                value.total +
                ' | ' +
                percentText(value.covered, value.total) +
                ' |'
        );
    }
    push('');

    // --- per-file table -------------------------------------------------
    push('## Files in scope', '');
    // Full metric names, matching the totals table above. The abbreviations
    // (`Stmts`, `Funcs`) forced the reader to map two vocabularies for the same
    // three numbers, and `Branch` was singular where the summary says
    // `branches`.
    push(
        '| File | SHA-256 (12) | Statements | Branches | Functions | Gaps |',
        '| --- | --- | ---: | ---: | ---: | ---: |'
    );
    for (const file of files) {
        push(fileTableRow(file));
    }
    push('');
    push(
        'A file whose hash matches the source you have is the one this report describes. ' +
            'A `0/0` row means the file has no executable statements.',
        ''
    );

    // --- gap summary and reading guide ----------------------------------
    let blockCount = 0;
    let blockStatements = 0;
    let branchCount = 0;
    let branchArms = 0;
    let uncalled = 0;
    for (const file of files) {
        uncalled += file.uncoveredFunctions.length;
        for (const gap of file.gaps) {
            if (gap.kind === 'block') {
                blockCount += 1;
                blockStatements += gap.statements;
            } else {
                branchCount += 1;
                // Arms, not bullets. `branches.total` counts arms — istanbul and
                // c8 both store one counter per arm — and one bullet can name
                // two (`arms 2, 3 of 3`). Reconciling in bullets would call the
                // second arm of such a gap silent.
                branchArms += gap.missingArms.length;
            }
        }
    }

    // Regions are computed once: the section loop needs them, and so does
    // `Never called`, which cites the region that prints a function's body.
    /** @type {Array<{ file: FileReport, regions: Region[] }>} */
    const sections = files.map(file => {
        const fileGaps = labeled.filter(item => item.file === file);
        return {
            file,
            regions: fileGaps.length === 0 ? [] : groupRegions(fileGaps, contextLines, maxLines),
        };
    });

    if (labeled.length === 0 && uncalled === 0) {
        push('No uncovered lines, branches or functions were found in the selected scope.', '');
    } else {
        // The leading number is the sum of the parenthetical, and the same sum
        // as the `Gaps` column in the table. A reader who adds the column up
        // must land on this number — that is the check the arithmetic is for.
        // The statement count hangs off the block count with "covering": it
        // describes what a block contains, so it does not enter that sum and
        // does not turn one gap into eighteen.
        push(
            'Gaps: ' +
                (labeled.length + uncalled) +
                ' (' +
                plural(blockCount, 'line block', 'line blocks') +
                ' covering ' +
                plural(blockStatements, 'statement', 'statements') +
                ', ' +
                plural(branchCount, 'branch', 'branches') +
                (uncalled > 0
                    ? ', ' + plural(uncalled, 'never-called function', 'never-called functions')
                    : '') +
                ')',
            ''
        );

        // The one place where this document's own arithmetic does not close.
        //
        // The count is arithmetic, not inference: `total − covered` is the arms
        // that never ran, `branchArms` is the ones a bullet names, and the
        // difference is what the reader gets by adding the bullets up and
        // comparing. It stays a subtraction on purpose — a count taken from
        // `droppedArms` would disappear the day one counter is not wired
        // through, and the note that exists to expose a silent arm would go
        // silent itself.
        //
        // The *cause* is what was guessed before, and it is now measured: the
        // two counters below are incremented where the decision was made. When
        // they add up to the difference, the sentence names the cause; when
        // they do not, that is a defect in the tool and the sentence says so
        // instead of picking one.
        const unbilled = totals.branches.total - totals.branches.covered - branchArms;

        if (unbilled > 0) {
            const one = unbilled === 1;
            const absorbed = files.reduce((sum, file) => sum + (file.droppedArms ?? 0), 0);
            const lineless = files.reduce((sum, file) => sum + (file.orphanArms ?? 0), 0);
            const accounted = absorbed + lineless === unbilled;

            /** @type {string} */
            let cause;
            if (!accounted) {
                cause =
                    'Either the line an arm sits on is already covered by an uncovered block, ' +
                    'or the coverage report gave it no line this document can print. The two ' +
                    'counters that tell these apart add up to ' +
                    (absorbed + lineless) +
                    ', not to the difference — that is a defect in this tool, not in the code.';
            } else if (lineless === 0) {
                cause =
                    (one ? 'It sits' : 'They sit') +
                    ' on a line that an uncovered block already covers, so testing the block ' +
                    'closes ' +
                    (one ? 'it' : 'them') +
                    ' too; where that line is blank, there is nothing on it to test.';
            } else if (absorbed === 0) {
                cause =
                    'The coverage report gave ' +
                    (one ? 'it' : 'them') +
                    ' no line at all, so there is nothing to print and nothing to test.';
            } else {
                cause =
                    absorbed +
                    ' ' +
                    (absorbed === 1 ? 'sits' : 'sit') +
                    ' on a line an uncovered block already covers, and ' +
                    lineless +
                    ' ' +
                    (lineless === 1 ? 'has' : 'have') +
                    ' no line in the report at all.';
            }

            push(
                '> **' +
                    unbilled +
                    ' uncovered branch' +
                    (one ? ' has' : 'es have') +
                    ' no bullet:** counted in Branches, named by no bullet. ' +
                    cause,
                ''
            );
        }

        push('## How to read this file', '');
        push(
            '- Gap labels ' +
                code('G1') +
                ', ' +
                code('G2') +
                ', ... are assigned per run and shift when lines change; use the ' +
                code('id') +
                ' at the end of each bullet when you need a name that does not.'
        );
        for (const item of legend(highlight, annotationSummary.accepted > 0)) {
            push(item);
        }
        push(
            '- Gap bullets read ' +
                code('line 343') +
                '; the 0-based column is added as ' +
                code('col 22') +
                ' only where two gaps share a line and it is the only thing telling them apart.'
        );
        push(
            '- A block bullet may end with ' +
                code('says `…`') +
                ' — the first string literal inside the uncovered lines. It is usually the error ' +
                'message, which is both the meaning and the best key to grep for in the tests.'
        );
        push(
            '- A block bullet marked ' +
                code('closing punctuation only') +
                ' is a `}` or `);` line that v8 reports as a statement of its own — usually the ' +
                'brace of a `catch` whose body an ignore directive excluded. There is nothing to ' +
                'test on that line; the decision, if any, sits one line above.'
        );
        push(
            '- A block bullet marked ' +
                code('blank line, no code') +
                ' covers a line that holds nothing — v8 marks the boundary of a range and ' +
                '`v8-to-istanbul` writes it as a statement of its own. The count is real; ' +
                'there is nothing on the line to test.'
        );
        push(
            '- ' +
                code('· in `catch`') +
                ' and ' +
                code('· in `finally`') +
                ' mark a gap inside those clauses. They are the two cases that split into "a ' +
                'negative test is missing" and "unreachable by contract": decide which before writing code.'
        );
        push(
            '- A heading that says ' +
                code('no enclosing function') +
                ' marks a gap that no span in `fnMap` covers: an arrow in a class field, ' +
                'module-level code, or a location v8 reported on a line that belongs to no ' +
                'function. It states where the gap is, not what to do about it: a short ' +
                'function is still named, because ownership does not depend on the snippet ' +
                'being long enough to read.'
        );
        push(
            '- ' +
                code('Never called:') +
                ' names functions whose call counter is zero. A function the document prints ' +
                'already is cited by its gap labels; one marked ' +
                code('nothing to print') +
                ' has no uncovered statement or branch in its body, so there is no snippet to expect.'
        );
        push(
            '- Gaps that share one snippet are listed under a single heading, so ' +
                code('G13–G16') +
                ' means four gaps inside the same window; the code is printed once, under the list.'
        );
        push(
            '- Snippets are cut to the enclosing function taken from `fnMap`, expanded ' +
                'upwards through its JSDoc block, and capped at ' +
                maxLines +
                ' lines; anything cut is reported as "Lines a–b omitted", and the heading ' +
                'then says `(excerpt)`.'
        );
        push(
            '- Branch arms are numbered from 1. The role names the half of the statement that ' +
                'never ran — ' +
                code('then side') +
                ', ' +
                code('else side') +
                ', ' +
                code('catch block') +
                ' — recovered from the operator between two arms when there is one, and from the ' +
                'line itself otherwise. When neither can be read, the arm keeps its index, as in ' +
                code('arm 2 of 3') +
                '.'
        );
        push(
            '- This document is deliberately human-oriented. Pass ' +
                code('--json <path>') +
                ' to write the same gaps as a separate JSON file.',
            ''
        );
    }

    // --- per-file sections -----------------------------------------------
    for (const { file, regions: fileRegions } of sections) {
        if (fileRegions.length === 0 && file.uncoveredFunctions.length === 0) {
            continue;
        }

        push('## ' + code(file.displayPath), '');
        push(metricLine(file.totals), '');

        if (file.uncoveredFunctions.length > 0) {
            push(...neverCalledNote(file, fileRegions), '');
        }

        if (file.sourceLines === null) {
            push(
                '> Source file is not readable on disk, so snippets are omitted. Line numbers below still come from the coverage report.',
                ''
            );
        }

        for (const region of fileRegions) {
            push(...renderRegion(region, highlight));
        }
    }

    // --- files with nothing to report ------------------------------------
    /** @type {FileReport[]} */
    const clean = [];
    /** @type {FileReport[]} */
    const empty = [];

    for (const file of files) {
        const noCode =
            file.totals.statements.total === 0 &&
            file.totals.branches.total === 0 &&
            file.totals.functions.total === 0;

        if (noCode) {
            empty.push(file);
        } else if (file.gaps.length === 0 && file.uncoveredFunctions.length === 0) {
            clean.push(file);
        }
    }

    if (clean.length > 0) {
        push('## Fully covered files', '');
        push(
            clean.length +
                ' of ' +
                files.length +
                ' file(s) — the rows above with ' +
                code('0') +
                ' in the Gaps column.',
            ''
        );
    }

    if (empty.length > 0) {
        push('## Files without executable code', '');
        push(
            'These files are in the report but contain no statements, branches or functions. ' +
                'With `--all` this can also mean the module was never loaded — worth checking.',
            ''
        );
        for (const file of empty) {
            push('- ' + code(file.displayPath));
        }
        push('');
    }

    return out.join('\n');
}