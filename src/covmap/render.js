// @ts-check

/**
 * `covmap` — the index: one line per gap, no snippet.
 *
 * The format exists for one workflow. A reader already holds the sources — they
 * were attached to the conversation, or the reader is an agent standing in the
 * repository — and has just run the tests. What they lack is not the code but
 * the coverage facts that no source contains: which arm of which branch never
 * ran, how many statements a dead block holds, whether an ignore directive
 * actually worked. Those facts live in the JSON and nowhere else.
 *
 * So this file prints exactly those, one line each, and nothing else. Its size
 * is `O(gaps)`, not `O(lines)`, which is what lets a two-hundred-gap report fit
 * in a message. `covgaps` keeps the snippets: it is the document for a human
 * who does not have the code in front of them, and the two are not
 * interchangeable.
 *
 * The one piece of source it does print is the anchor, and it is not a
 * concession to readability: it is the only field the reader can verify without
 * trusting the tool, because it can be found by searching the file they hold.
 */

import { isPhantomLine } from '../json-report/branches.js';
import { owningFunction } from '../json-report/snippet.js';

import { describeGap, kindClause } from '../json-report/kind.js';
import { anchorNote, uniqueAnchor } from './anchor.js';
import { DEFAULT_MAX_ANCHOR } from './args.js';

/** @typedef {import('../json-report/types.js').AnnotatedGap} AnnotatedGap */
/** @typedef {import('../json-report/types.js').AnnotationSummary} AnnotationSummary */
/** @typedef {import('../json-report/types.js').DiffSummary} DiffSummary */
/** @typedef {import('../json-report/types.js').FileReport} FileReport */
/** @typedef {import('../json-report/types.js').Freshness} Freshness */
/** @typedef {import('../json-report/types.js').Gap} Gap */
/** @typedef {import('../json-report/types.js').Provenance} Provenance */
/** @typedef {import('../json-report/types.js').Totals} Totals */
/** @typedef {import('./anchor.js').Anchor} Anchor */

/**
 * Marks the shape of this document for whoever reads it back.
 *
 * Not a compatibility contract: there is no consumer to keep in step, so it is
 * not bumped when a clause is added, and two documents with the same number are
 * not promised to print the same fields. It exists so a reader can tell this
 * format from another one, and nothing more.
 */
export const SCHEMA = 1;

/**
 * @typedef {object} IndexOptions
 * @property {FileReport[]} files
 * @property {AnnotatedGap[]} labeled
 * @property {Totals} totals
 * @property {Provenance} provenance
 * @property {Freshness} [freshness]
 * @property {DiffSummary | null} [diff]
 * @property {AnnotationSummary} [summary]
 * @property {Array<{ source: string, reason: string }>} [unused]
 * @property {boolean} [anchor]
 * @property {number} [maxAnchor]
 */

/**
 * The line that makes the document self-describing.
 *
 * A reader who has to infer what a column means will infer something, and half
 * the time it will be wrong. One line of declaration is cheaper than that.
 *
 * The `⟵ after` clause is there because that marker is common, not rare. The
 * anchor ladder only reaches `ambiguous` when the text *and* the line above it
 * both repeat inside one span, so a duplicated statement usually lands on
 * `pair`: the reader meets `⟵ after` in the first few sections, not at the
 * bottom of the file after they have already decided the format is broken.
 * @param {boolean} anchor
 * @returns {string}
 */
function titleLine(anchor) {
    if (!anchor) {
        return '# covmap schema ' + SCHEMA + ' · one gap per line';
    }
    return (
        '# covmap schema ' +
        SCHEMA +
        ' · one gap per line · anchor = confirm at the line, or search the span when the tree is dirty' +
        ' · `⟵ after` disambiguates a repeated line'
    );
}

/**
 * `6403/6404 (100%)` — counts first, because the counts are exact and the
 * percentage is derived from them.
 * @param {import('../json-report/types.js').Metric} metric
 * @returns {string}
 */
function metricText(metric) {
    if (metric.total === 0) {
        return '0/0';
    }
    const value = Math.round((metric.covered / metric.total) * 1000) / 10;
    const shown = Number.isInteger(value) ? String(value) : value.toFixed(1);
    return metric.covered + '/' + metric.total + ' (' + shown + '%)';
}

/**
 * @param {Totals} totals
 * @param {number} fileCount
 * @param {number} gapCount
 * @returns {string}
 */
function totalsLine(totals, fileCount, gapCount) {
    return (
        gapCount +
        (gapCount === 1 ? ' gap' : ' gaps') +
        ' · ' +
        fileCount +
        (fileCount === 1 ? ' file' : ' files') +
        ' · stmts ' +
        metricText(totals.statements) +
        ' · br ' +
        metricText(totals.branches) +
        ' · fn ' +
        metricText(totals.functions)
    );
}

/**
 * Tree state and history, in the order a reader asks about them.
 *
 * `Revision` and `Generated` are deliberately absent. In a conversation they
 * cost a line each and answer nothing: the reader has just run the command.
 * `dirty` and `fresh` stay, because they are the two facts that decide whether a
 * line number in this document still points at the code the reader holds — the
 * only provenance this format has any use for.
 * @param {IndexOptions} options
 * @returns {string}
 */
function stateLine(options) {
    /** @type {string[]} */
    const parts = [];

    const dirty = options.provenance.dirty ?? [];
    parts.push(dirty.length === 0 ? 'clean' : 'dirty ' + dirty.length);

    const freshness = options.freshness;
    if (freshness && freshness.checked > 0) {
        parts.push(
            freshness.stale.length === 0 ? 'fresh' : 'stale ' + freshness.stale.length
        );
    }

    const diff = options.diff;
    if (diff) {
        parts.push(
            'since ' +
                diff.closed.length +
                ' closed · ' +
                diff.new.length +
                ' new · ' +
                diff.open +
                ' open'
        );
    }

    const summary = options.summary;
    if (summary && (summary.accepted > 0 || summary.owed > 0)) {
        parts.push('known ' + summary.accepted + ' · owed ' + summary.owed);
    }

    return parts.join(' · ');
}

/**
 * The line the gap sits on: the first of a block, the only one of a branch.
 * @param {Gap} gap
 * @returns {number}
 */
function firstLine(gap) {
    return gap.kind === 'block' ? gap.start : gap.line;
}

/**
 * The span a reader searches for this gap's anchor.
 *
 * The owning function, regardless of length: ownership and snippet-cutting
 * answer different questions, and a three-line function still belongs to the
 * gap inside it. When `fnMap` covers nothing — module-level code, a class field,
 * a v8 artefact — the span becomes the file, which is honest: the reader
 * searches the whole file, and uniqueness is then real rather than trivially
 * true inside a one-line span.
 * @param {FileReport} file
 * @param {Gap} gap
 * @returns {{ owner: import('../json-report/types.js').FunctionSpan | null, from: number, to: number }}
 */
function spanOf(file, gap) {
    const line = firstLine(gap);
    const owner = owningFunction(file.functions, line);

    if (owner !== null) {
        return { owner, from: owner.startLine, to: owner.endLine };
    }

    const total = file.sourceLines ? file.sourceLines.length : 0;
    return { owner: null, from: 1, to: total };
}

/**
 * `in \`renderGapLine\` 96–140`, or `in module scope`.
 *
 * `module scope` is shorthand, and it covers three cases: module-level code, an
 * arrow in a class field, and a v8 location that belongs to no function. The
 * report spells all three out in its legend; this index cannot, because it is
 * one line per gap and a fourth clause would push the line it decorates off the
 * screen. What it can do is name the conclusion a reader acts on — the code
 * runs when the module loads, or there is no function to name — and leave the
 * distinction to the document that has room for it.
 *
 * The earlier comment here called `no enclosing function` false. It is not:
 * that is exactly what a null owner means, which is why the report prints it.
 * @param {FileReport} file
 * @param {Gap} gap
 * @returns {string}
 */
function ownerNote(file, gap) {
    const owner = owningFunction(file.functions, firstLine(gap));

    if (owner === null) {
        return 'in module scope';
    }

    const name = owner.name.length > 0 ? owner.name : 'anonymous';
    return 'in `' + name + '` ' + owner.startLine + '–' + owner.endLine;
}

/**
 * The kind clause of an index line, plus the one suffix that needs the source.
 *
 * The judgement comes from `json-report/kind.js`, shared with the report: the
 * two documents may word a gap differently, but they must not disagree about
 * which arm it is. `phantom` stays here because only a renderer holding the
 * source can see it.
 *
 * The guard on `gap.kind` is not decoration: a block gap has `start` and `end`
 * and no `line`, so asking `isPhantomLine` about it would compare against
 * `undefined`.
 * @param {import('../json-report/types.js').FileReport} file
 * @param {import('../json-report/types.js').Gap} gap
 * @returns {string}
 */
function kindNote(file, gap) {
    const phantom = gap.kind === 'branch' && isPhantomLine(file, gap.line) ? ' · phantom' : '';
    return kindClause(describeGap(file, gap)) + phantom;
}

/**
 * `44`, `44–51`, or `42,7` when the column is the only thing that tells two
 * bullets apart.
 *
 * The column follows the rule the report already uses: printed only when it
 * disambiguates. A page of `line 42, col 24` where every column is redundant
 * trains the reader to skip the number, and then the one place it matters gets
 * skipped too.
 * @param {Gap} gap
 * @param {Map<number, number>} branchLines
 * @returns {string}
 */
function addressNote(gap, branchLines) {
    if (gap.kind === 'block') {
        return gap.start === gap.end ? String(gap.start) : gap.start + '–' + gap.end;
    }
    if (gap.column !== null && (branchLines.get(gap.line) ?? 0) > 1) {
        return gap.line + ',' + gap.column;
    }
    return String(gap.line);
}

/**
 * How many branch gaps share each line of one file.
 * @param {FileReport} file
 * @returns {Map<number, number>}
 */
function branchLineCounts(file) {
    /** @type {Map<number, number>} */
    const counts = new Map();

    for (const gap of file.gaps) {
        if (gap.kind === 'branch') {
            counts.set(gap.line, (counts.get(gap.line) ?? 0) + 1);
        }
    }
    return counts;
}

/**
 * One gap, one line.
 * @param {FileReport} file
 * @param {AnnotatedGap} item
 * @param {Map<number, number>} branchLines
 * @param {boolean} withAnchor
 * @param {number} maxAnchor
 * @returns {string}
 */
function gapLine(file, item, branchLines, withAnchor, maxAnchor) {
    const gap = item.gap;

    // `hash` once decorated, `label` before that. Never invented: an index line
    // whose first field cannot be quoted back is worse than one that says so.
    /** @type {string[]} */
    const parts = [item.hash ?? item.label];

    parts.push(addressNote(gap, branchLines));
    parts.push(ownerNote(file, gap));
    parts.push(kindNote(file, gap));

    if (withAnchor) {
        const span = spanOf(file, gap);
        /** @type {Anchor} */
        const anchor = uniqueAnchor(
            file.sourceLines,
            span.from,
            span.to,
            firstLine(gap),
            maxAnchor
        );
        parts.push(anchorNote(anchor));
    }

    // The reason itself stays in the annotations file. Here the reader needs to
    // know whether to touch the gap, not why somebody once decided not to — and
    // `owed a test` is the only one of the two that means "do it".
    if (item.known) {
        parts.push(item.known.action === 'accept' ? 'known' : 'owed a test');
    }

    return '- ' + parts.join(' · ');
}

/**
 * Functions whose counter is zero and which no gap section already explains.
 *
 * Kept out of the gap lines on purpose. A never-called function has no arm, no
 * block and no stable id, so it would either break the "id first" rule or
 * invent an identity for something that has none. A short list at the end is
 * both cheaper and more honest: the reader learns the name and the line, and
 * that is everything the report actually knows.
 * @param {FileReport[]} files
 * @returns {string[]}
 */
function neverCalledSection(files) {
    /** @type {string[]} */
    const lines = [];

    for (const file of files) {
        for (const fn of file.uncoveredFunctions) {
            if (fn.line === null) {
                lines.push('- ' + file.displayPath + ' · `' + fn.name + '` · line unknown');
            } else {
                lines.push('- ' + file.displayPath + ':' + fn.line + ' · `' + fn.name + '`');
            }
        }
    }

    if (lines.length === 0) {
        return [];
    }
    return ['', '## never called', '', ...lines];
}

/**
 * The whole document.
 * @param {IndexOptions} options
 * @returns {string}
 */
export function buildIndex(options) {
    const withAnchor = options.anchor !== false;
    const maxAnchor = options.maxAnchor ?? DEFAULT_MAX_ANCHOR;

    /** @type {Map<FileReport, AnnotatedGap[]>} */
    const byFile = new Map();
    for (const item of options.labeled) {
        const list = byFile.get(item.file);
        if (list === undefined) {
            byFile.set(item.file, [item]);
        } else {
            list.push(item);
        }
    }

    const withGaps = options.files.filter(file => file.gaps.length > 0);

    /** @type {string[]} */
    const lines = [titleLine(withAnchor), ''];
    lines.push(totalsLine(options.totals, withGaps.length, options.labeled.length));

    const state = stateLine(options);
    if (state.length > 0) {
        lines.push(state);
    }

    const unused = options.unused ?? [];
    if (unused.length > 0) {
        // Not a warning about the code but about the decisions file: an entry
        // that matches nothing means somebody's judgement silently stopped
        // applying, which is invisible in every other view of this data.
        lines.push(
            '! ' +
                unused.length +
                (unused.length === 1 ? ' annotation matches' : ' annotations match') +
                ' no gap — a recorded decision stopped applying'
        );
    }

    let emitted = 0;

    for (const file of withGaps) {
        const items = byFile.get(file) ?? [];
        if (items.length === 0) {
            // The file has gaps but none of them was labelled. Rendering an
            // empty heading would look like a file with nothing to do.
            continue;
        }

        const branchLines = branchLineCounts(file);
        const ordered = items
            .slice()
            .sort((a, b) => firstLine(a.gap) - firstLine(b.gap) || a.label.localeCompare(b.label));

        lines.push('');
        lines.push(
            '## ' +
                file.displayPath +
                ' · ' +
                ordered.length +
                (ordered.length === 1 ? ' gap' : ' gaps')
        );
        lines.push('');

        for (const item of ordered) {
            lines.push(gapLine(file, item, branchLines, withAnchor, maxAnchor));
            emitted += 1;
        }
    }

    // The invariant the whole format rests on: one gap, one line. Losing a gap
    // to a key mismatch would make the index quietly disagree with the report,
    // and a reader who counted the header would be the only one to notice.
    if (emitted !== options.labeled.length) {
        throw new Error(
            'covmap: ' +
                options.labeled.length +
                ' gap(s) labelled but ' +
                emitted +
                ' rendered. A gap is attached to a file that is not in `files`.'
        );
    }

    lines.push(...neverCalledSection(options.files));

    return lines.join('\n') + '\n';
}