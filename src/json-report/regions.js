// @ts-check

/**
 * Grouping of gaps by the snippet they would share.
 *
 * The key is the window that `snippetWindow` already computes: two gaps with
 * the same `from` and `to` render byte-identical code, so grouping cannot
 * disagree with rendering. Function identity is deliberately not used — block
 * gaps outside any function have no `fn`, and one long function can be cut into
 * two different windows by `maxLines`.
 *
 * A function longer than `maxLines` is cut into consecutive chunks anchored at
 * its first rendered line. Before that, each gap got its own window capped from
 * the gap outwards: `run` in `cli.js` came out as 203–362 and 283–442, both
 * 160 lines, overlapping in eighty that the reader saw twice under two headings
 * that each claimed a different part of one function. Chunks tile the function
 * with no gap and no overlap, so a line belongs to exactly one section.
 */

import { createHash } from 'node:crypto';

import { snippetWindow } from './snippet.js';

/** @typedef {import('./types.js').Gap} Gap */
/** @typedef {import('./types.js').LabeledGap} LabeledGap */
/** @typedef {import('./types.js').LineRange} LineRange */
/** @typedef {import('./types.js').Region} Region */

/**
 * Inclusive span of a gap in source lines.
 * @param {Gap} gap
 * @returns {LineRange}
 */
export function gapSpan(gap) {
    if (gap.kind === 'block') {
        return { start: gap.start, end: gap.end };
    }
    return { start: gap.line, end: gap.line };
}

const HOLE_MIN_LINES = 12;

/**
 * Gaps between two reported ranges that are long enough to be worth skipping.
 *
 * `contextLines` is kept on both sides of every gap, so a hole never eats the
 * lines a reader needs to understand it. Below twelve lines the note costs more
 * than the code it hides.
 * @param {LineRange[]} spans
 * @param {number} contextLines
 * @returns {LineRange[]}
 */
function holesBetween(spans, contextLines) {
    const sorted = [...spans].sort((a, b) => a.start - b.start);
    /** @type {LineRange[]} */
    const holes = [];

    for (let i = 1; i < sorted.length; i += 1) {
        const start = sorted[i - 1].end + contextLines + 1;
        const end = sorted[i].start - contextLines - 1;
        if (end - start + 1 >= HOLE_MIN_LINES) {
            holes.push({ start, end });
        }
    }

    return holes;
}

/**
 * The window for one gap, snapped to a chunk of its enclosing function.
 *
 * `snippetWindow` caps a window from the gap outwards, which is right for a
 * function that fits in one window and wrong for one that does not: two gaps
 * sixty lines apart produced two 160-line excerpts that shared eighty lines.
 *
 * The grid is anchored at the function's first *rendered* line — JSDoc
 * included — and stepped by `maxLines`, so chunks tile the function without
 * overlap. Chunk 0 is taken from `snippetWindow` itself rather than computed
 * from `fnMap`: that call already carries the JSDoc climb and the clamp to the
 * file, and recomputing either here would be a second, quieter definition of
 * where a function starts. The two would drift.
 *
 * A gap longer than one chunk keeps its own extent. A bullet that says lines
 * 109–169 above a snippet ending at 138 is the format lying about what it
 * printed; long blocks are folded for display, never for the window.
 * @param {import('./types.js').FileReport} file
 * @param {number} startLine
 * @param {number} endLine
 * @param {number} contextLines
 * @param {number} maxLines
 * @returns {import('./types.js').SnippetWindow}
 */
export function chunkWindow(file, startLine, endLine, contextLines, maxLines) {
    const base = snippetWindow(file, startLine, endLine, contextLines, maxLines);
    const fn = base.fn;

    if (fn === null) {
        return base;
    }

    const cap = Math.max(1, maxLines);
    if (fn.endLine - fn.startLine + 1 <= cap) {
        // The whole function fits: the per-gap window is already the function,
        // so every gap in it gets the same `from`/`to` and groups itself.
        return base;
    }

    // `fn !== null` means `fnMap` had a span for this line, and `fnMap` is built
    // from a file that was read: `sourceLines` cannot be empty here. The window
    // never inverts either — `snippetWindow` floors `to` at `from`. Both guards
    // that used to sit here tested states the code above had already excluded.
    const total = /** @type {string[]} */ (file.sourceLines).length;

    const first = snippetWindow(file, fn.startLine, fn.endLine, contextLines, cap);
    const step = first.to - first.from + 1;

    const index = Math.max(0, Math.floor((startLine - first.from) / step));
    const from = first.from + index * step;
    const to = Math.min(Math.max(endLine, Math.min(from + step - 1, fn.endLine)), total);

    return {
        from,
        to,
        before: from > first.from ? { start: first.from, end: from - 1 } : null,
        after: to < fn.endLine ? { start: to + 1, end: fn.endLine } : null,
        fn,
        owner: base.owner,
    };
}

/**
 * @param {Region} region
 * @param {number} contextLines
 * @param {number} maxLines
 * @returns {Region | null} `null` when the region cannot be covered by one
 * window: its gaps must then stay in separate sections.
 */
function widenRegion(region, contextLines, maxLines) {
    if (region.gaps.length < 2) {
        return { ...region, holes: [] };
    }

    const spans = region.gaps.map(item => gapSpan(item.gap));
    const from = Math.min(...spans.map(span => span.start));
    const to = Math.max(...spans.map(span => span.end));
    const wide = chunkWindow(region.file, from, to, contextLines, maxLines);

    // Ownership, not window selection: `wide.fn` is null whenever the owner
    // is shorter than `MIN_FUNCTION_SPAN`, and reading that as "no function"
    // split one `catch` into two overlapping sections (322–326 beside
    // 323–328) — the duplicate snippets this format promises not to print.
    //
    // A window that does not reach the last gap is refused for the second half
    // of the same promise: the two gaps are in different chunks, and merging
    // them either leaves a bullet above a snippet that does not contain its
    // line, or reopens the overlap the chunks exist to remove. Two sections is
    // the honest answer; one section that hides a line is not.
    if (wide.owner === null || wide.to < to || wide.from > from) {
        return null;
    }
    return {
        file: region.file,
        win: wide,
        gaps: region.gaps,
        holes: holesBetween(spans, contextLines),
    };
}

/**
 * Merge neighbouring gaps that share one snippet window.
 *
 * Adjacency is enough to keep this linear: `labeled` is already ordered by file
 * and by line, so a window belongs to exactly one file and runs never
 * interleave. Two gaps separated by a gap with a different window stay apart,
 * even if the later one reopens the earlier window — the only cost is one extra
 * snippet, never a wrong one.
 * @param {LabeledGap[]} labeled
 * @param {number} contextLines
 * @param {number} maxLines
 * @returns {Region[]}
 */
export function groupRegions(labeled, contextLines, maxLines) {
    /** @type {Region[]} */
    const regions = [];

    for (const item of labeled) {
        const span = gapSpan(item.gap);
        const win = chunkWindow(item.file, span.start, span.end, contextLines, maxLines);
        const last = regions[regions.length - 1];

        if (
            last !== undefined &&
            last.file === item.file &&
            last.win.from === win.from &&
            last.win.to === win.to
        ) {
            last.gaps.push(item);
            continue;
        }

        regions.push({ file: item.file, win, gaps: [item], holes: [] });
    }

    return markContinuations(coalesceRegions(regions, contextLines, maxLines));
}

/**
 * Whether the neighbouring sections print every line of this range.
 *
 * One sibling is not enough: the range above the third chunk of `run` is
 * 203–362, and it is printed by the first two sections together. Asking for a
 * single covering region answered "no" and left `omitted above` over code that
 * was on the page.
 * @param {LineRange} range
 * @param {Region[]} siblings Regions of the same file, excluding the one asked about.
 * @returns {boolean}
 */
function covers(range, siblings) {
    const spans = siblings
        .map(other => ({ start: other.win.from, end: other.win.to }))
        .sort((a, b) => a.start - b.start);

    let cursor = range.start;
    for (const span of spans) {
        if (span.start > cursor) {
            break;
        }
        if (span.end >= cursor) {
            cursor = span.end + 1;
        }
        if (cursor > range.end) {
            return true;
        }
    }
    return cursor > range.end;
}

/**
 * Distinguish "cut by the cap" from "printed by the neighbouring chunk".
 * @param {Region[]} regions
 * @returns {Region[]}
 */
function markContinuations(regions) {
    /** @type {Map<import('./types.js').FileReport, Region[]>} */
    const byFile = new Map();

    for (const region of regions) {
        const list = byFile.get(region.file);
        if (list === undefined) {
            byFile.set(region.file, [region]);
        } else {
            list.push(region);
        }
    }

    for (const region of regions) {
        // The loop above filed every region under its own file, so this read
        // cannot miss; `?? []` guarded a map the function itself had just filled.
        const siblings = /** @type {Region[]} */ (byFile.get(region.file)).filter(
            other => other !== region
        );

        region.win.continues = {
            above: region.win.before !== null && covers(region.win.before, siblings),
            below: region.win.after !== null && covers(region.win.after, siblings),
        };
    }

    return regions;
}

/**
 * Whether two regions sit in the same function span.
 * @param {Region} a
 * @param {Region} b
 * @returns {boolean}
 */
function sameFunction(a, b) {
    const first = a.win.owner;
    const second = b.win.owner;

    return (
        a.file === b.file &&
        first !== null &&
        second !== null &&
        first.startLine === second.startLine &&
        first.endLine === second.endLine
    );
}

/**
 * One section per chunk.
 *
 * A chunk is the unit now, so the only regions that can still overlap are
 * per-gap windows in a function that fits — and those are identical and were
 * merged by the caller. This pass is what puts every multi-gap region through
 * `widenRegion` once, which is where `holes` are computed.
 *
 * Only adjacent regions are compared, which is enough because `labeled` is
 * sorted by line: candidates for one chunk are always neighbours.
 * @param {Region[]} regions
 * @param {number} contextLines
 * @param {number} maxLines
 * @returns {Region[]}
 */
function coalesceRegions(regions, contextLines, maxLines) {
    /** @type {Region[]} */
    const coalesced = [];

    for (const region of regions) {
        const last = coalesced[coalesced.length - 1];

        if (
            last !== undefined &&
            sameFunction(last, region) &&
            last.win.from <= region.win.to &&
            region.win.from <= last.win.to
        ) {
            const merged = widenRegion(
                { ...last, gaps: [...last.gaps, ...region.gaps] },
                contextLines,
                maxLines
            );
            if (merged !== null) {
                coalesced[coalesced.length - 1] = merged;
                continue;
            }
        }

        coalesced.push(widenRegion(region, contextLines, maxLines) ?? region);
    }

    return coalesced;
}

/**
 * Compact label for the gaps of one region: `G7`, `G3–G6`, `G13, G15`.
 * @param {string[]} labels Labels in ascending order.
 * @returns {string}
 */
export function labelRange(labels) {
    const numbers = labels.map(label => Number(label.slice(1)));
    const contiguous = numbers.every(
        (value, index) => index === 0 || value === numbers[index - 1] + 1
    );

    if (numbers.length > 1 && contiguous) {
        return labels[0] + '–' + labels[labels.length - 1];
    }

    return labels.join(', ');
}

/**
 * Hash of the code a region reports on, used to spot one function copied into
 * two files: there the snippets are identical but the regions are not, so
 * grouping cannot see it.
 *
 * Only the function body is hashed, never the whole window: two copies of one
 * helper almost always differ in their JSDoc, and the comment belongs to the
 * excerpt, not to the logic. `null` when nothing is rendered, so source-less
 * regions never match each other.
 *
 * Chunking makes this more useful rather than less: two copies of one long
 * helper now hash chunk by chunk, so a copied function is still recognised at
 * the point where the two reports differ, instead of both windows dissolving
 * into one another's overlap.
 * @param {Region} region
 * @returns {string | null}
 */
export function regionHash(region) {
    const lines = region.file.sourceLines;
    if (lines === null || region.win.from > region.win.to) {
        return null;
    }

    // The cut span, not the owner: this hashes printed code, and a short
    // function contributes the window it was rendered with.
    const fn = region.win.fn;
    // A window can start above its function (the JSDoc climb) and end before
    // its last line (the cap), so the two are intersected. The result is never
    // empty: the gap itself lies inside both, which is why no guard is needed.
    const from = fn === null ? region.win.from : Math.max(region.win.from, fn.startLine);
    const to = fn === null ? region.win.to : Math.min(region.win.to, fn.endLine);

    const body = lines.slice(from - 1, to).join('\n');
    return createHash('sha256').update(body, 'utf8').digest('hex');
}