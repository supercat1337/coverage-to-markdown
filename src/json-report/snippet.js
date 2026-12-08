// @ts-check

/**
 * Choosing and rendering the code shown for a gap.
 *
 * The snippet is cut to the enclosing function instead of a fixed number of
 * lines: a two-line window answers "where", a whole function answers "what",
 * and "what" is what decides whether the fix is a test or a code change.
 * The enclosing function comes from `fnMap`, so no AST is parsed.
 */

import { detectFenceLanguage } from '../cov2md/fences.js';

import { BT } from './format.js';

/** @typedef {import('./types.js').FileReport} FileReport */
/** @typedef {import('./types.js').FunctionSpan} FunctionSpan */
/** @typedef {import('./types.js').HighlightMode} HighlightMode */
/** @typedef {import('./types.js').LineRange} LineRange */
/** @typedef {import('./types.js').SnippetWindow} SnippetWindow */

const MIN_FENCE_LENGTH = 3;
const MIN_FUNCTION_SPAN = 8;
const JSDOC_CLIMB_LIMIT = 60;

/**
 * A block gap longer than this is printed as its first and last
 * `BLOCK_EDGE_LINES` lines, with the middle collapsed into one `… N lines …`
 * row.
 *
 * The reason is informational, not typographic. Sixty-one consecutive lines of
 * `← UNCOVERED` say one thing — "none of this ran" — and say it in the first
 * line; the remaining sixty add no fact and push the next section off the
 * screen. What a reader needs from a long block is where it starts, where it
 * ends, and one line to confirm the shape, and that is exactly what five plus
 * five keeps.
 */
export const LONG_BLOCK_LINES = 15;

/** Lines kept at each end of a folded block. */
export const BLOCK_EDGE_LINES = 5;

/**
 * `> Lines 12–40 shown above.` — what happened to the code outside the window.
 *
 * `shown` rather than `omitted` when a neighbouring section of the same file
 * prints that range. After chunking, most cut ranges are the next heading down,
 * and telling the reader they were omitted sends them looking for something
 * that is on the page.
 * @param {LineRange} range
 * @param {'above' | 'below'} direction
 * @param {boolean} shown
 * @returns {string}
 */
function rangeNote(range, direction, shown) {
    return (
        '> Lines ' +
        range.start +
        '–' +
        range.end +
        ' ' +
        (shown ? 'shown' : 'omitted') +
        ' ' +
        direction +
        '.'
    );
}

/**
 * Narrowest function containing the line that is still long enough to be
 * useful as context. A one-line arrow says nothing, so it loses to the
 * method around it.
 *
 * Answers "which window should be printed", nothing else. Gap ownership is
 * `owningFunction`; the two were one function and that made the heading lie.
 * @param {FunctionSpan[]} spans
 * @param {number} line
 * @param {number} minSpan
 * @returns {FunctionSpan | null}
 */
export function enclosingFunction(spans, line, minSpan) {
    /** @type {FunctionSpan | null} */
    let best = null;
    let bestLength = Number.POSITIVE_INFINITY;

    for (const span of spans) {
        if (line < span.startLine || line > span.endLine) {
            continue;
        }
        const length = span.endLine - span.startLine + 1;
        if (length < minSpan || length >= bestLength) {
            continue;
        }
        best = span;
        bestLength = length;
    }

    return best;
}

/**
 * Narrowest function containing the line, however short.
 *
 * Windows and ownership are different questions. A method whose body is seven
 * lines is a poor window — refusing to cut to it is a typographic decision.
 * It is still the function the gap belongs to, and saying `no enclosing
 * function` there was a false statement that the legend then upgraded into
 * advice ("needs a decision rather than a test") — over a live `catch` that
 * needed a negative test.
 *
 * `null` here is the only meaning of "no function": `fnMap` has no span that
 * covers the line — module-level code, a class field, or a v8 artefact.
 * @param {FunctionSpan[]} spans
 * @param {number} line
 * @returns {FunctionSpan | null}
 */
export function owningFunction(spans, line) {
    return enclosingFunction(spans, line, 1);
}

/**
 * Walk up from a function body through its JSDoc block, so the reader sees
 * the documented contract next to the uncovered branch.
 *
 * Heuristic by design, but bounded by the comment itself: the climb starts
 * only when the line above ends with a block-comment terminator, continues
 * only through lines that belong to the comment (empty lines and lines
 * starting with `*`), and stops at the first line that does not. Without that
 * check a stray `*`-less line above the block would be swallowed as code.
 * @param {string[]} sourceLines
 * @param {number} startLine 1-based first line of the body.
 * @param {number} limit Maximum lines to climb.
 * @returns {number} Possibly earlier first line.
 */
export function expandThroughJsdoc(sourceLines, startLine, limit) {
    let cursor = startLine - 1;

    if (cursor < 1) {
        return startLine;
    }
    if (!(sourceLines[cursor - 1] ?? '').trim().endsWith('*/')) {
        return startLine;
    }

    let start = startLine;
    let climbed = 0;

    while (cursor >= 1 && climbed < limit) {
        // Indices descend from the one line 75 already bounds-checked.
        /* c8 ignore next */
        const text = (sourceLines[cursor - 1] ?? '').trim();

        if (text.startsWith('/*')) {
            start = cursor;
            break;
        }

        // `* ...` is a JSDoc continuation line; a blank line can sit inside a
        // `/* ... */` block. Anything else means the comment ended.
        const inComment = text.length === 0 || text.startsWith('*');
        if (!inComment) {
            break;
        }

        start = cursor;
        climbed += 1;
        cursor -= 1;
    }

    return start;
}

/**
 * Choose the lines rendered for one gap: the enclosing function when one is
 * found, otherwise a context window, always capped by `maxLines`.
 *
 * Two spans are returned on purpose and they are not interchangeable:
 * `fn` is what the window was cut to and may be `null` for a short function,
 * `owner` is what the gap belongs to and is `null` only when `fnMap` has
 * nothing. Only the cut uses `fn`.
 * @param {FileReport} file
 * @param {number} startLine First line of the gap.
 * @param {number} endLine Last line of the gap.
 * @param {number} contextLines
 * @param {number} maxLines
 * @returns {SnippetWindow}
 */
export function snippetWindow(file, startLine, endLine, contextLines, maxLines) {
    const sourceLines = file.sourceLines ?? [];
    const total = sourceLines.length;

    if (total === 0) {
        return { from: 1, to: 0, before: null, after: null, fn: null, owner: null };
    }

    const cap = Math.max(1, maxLines);
    const owner = owningFunction(file.functions, startLine);
    const fn = enclosingFunction(file.functions, startLine, MIN_FUNCTION_SPAN);

    let from;
    let to;
    if (fn) {
        from = expandThroughJsdoc(sourceLines, fn.startLine, JSDOC_CLIMB_LIMIT);
        to = fn.endLine;
    } else {
        from = startLine - contextLines;
        to = endLine + contextLines;
    }

    from = Math.max(1, Math.min(from, total));
    to = Math.max(from, Math.min(to, total));

    const originalFrom = from;
    const originalTo = to;

    if (to - from + 1 > cap) {
        const lead = Math.floor(cap / 3);
        const latest = to - cap + 1;
        const cut = Math.max(from, Math.min(startLine - lead, latest));
        from = cut;
        to = cut + cap - 1;
    }

    /** @type {LineRange | null} */
    const before = from > originalFrom ? { start: originalFrom, end: from - 1 } : null;
    /** @type {LineRange | null} */
    const after = to < originalTo ? { start: to + 1, end: originalTo } : null;

    return { from, to, before, after, fn, owner };
}

/**
 * The part of a long gap to collapse, or `null` when the gap is short enough
 * to print whole.
 *
 * Independent of the gap kind on purpose: a branch gap is one line and never
 * reaches the threshold, so the same function serves both and no caller has to
 * decide which it is looking at.
 * @param {number} startLine
 * @param {number} endLine
 * @returns {LineRange | null} Lines to replace with `… N lines …`, or `null`.
 */
export function foldSpan(startLine, endLine) {
    if (endLine - startLine + 1 <= LONG_BLOCK_LINES) {
        return null;
    }

    // No inverted-range guard: a gap that survives the check above is at least
    // `LONG_BLOCK_LINES + 1` lines long and loses `BLOCK_EDGE_LINES` at each
    // end. The invariant that keeps the middle positive is asserted against the
    // constants in `tests/snippet-window-edges.test.js`, where tuning one of
    // them fails loudly instead of being silently absorbed by dead code.
    return {
        start: startLine + BLOCK_EDGE_LINES,
        end: endLine - BLOCK_EDGE_LINES,
    };
}

/**
 * Longest backtick run inside the snippet, plus one; never below three.
 *
 * A fence one backtick longer than the longest run inside the block cannot be
 * closed early, which matters for Markdown fixtures and shell scripts that
 * print fences as their output.
 * @param {string[]} sourceLines
 * @param {number} from
 * @param {number} to
 * @returns {number}
 */
export function fenceLength(sourceLines, from, to) {
    let maxRun = 0;
    const start = Math.max(0, from - 1);
    const end = Math.min(to, sourceLines.length);

    for (let i = start; i < end; i += 1) {
        /* c8 ignore next -- indices clamped by Math.min(to, sourceLines.length) */
        const runs = (sourceLines[i] ?? '').match(/`+/g);
        if (!runs) {
            continue;
        }
        for (const run of runs) {
            if (run.length > maxRun) {
                maxRun = run.length;
            }
        }
    }

    return Math.max(MIN_FENCE_LENGTH, maxRun + 1);
}

/**
 * Render the body of a snippet, without fences.
 * @param {string[]} sourceLines
 * @param {number} from
 * @param {number} to
 * @param {Map<number, string[]>} reasons
 * @param {HighlightMode} highlight
 * @returns {string}
 */
export function renderSnippet(sourceLines, from, to, reasons, highlight) {
    /** @type {string[]} */
    const parts = [];
    const width = String(to).length;

    for (let n = from; n <= to; n += 1) {
        const text = sourceLines[n - 1] ?? '';
        const reasonList = reasons.get(n) ?? [];
        const reason = reasonList.length > 0 ? ' ← ' + reasonList.join(' · ') : '';
        const uncovered = reasonList.length > 0;

        if (highlight === 'gutter') {
            const prefix = uncovered ? '> ' : '  ';
            parts.push(prefix + String(n).padStart(width, ' ') + ' │ ' + text + reason);
        } else if (highlight === 'none') {
            parts.push(text + ' // ' + n);
        } else {
            parts.push(text + ' // ' + n + reason);
        }
    }

    return parts.join('\n');
}

/**
 * A window, split around the ranges that hold no gap.
 *
 * Both edge notes are printed here, not inside the pieces: a window cut by
 * holes has no single piece that owns them, and the previous version left the
 * leading one pointing at the trailing range while the trailing one vanished.
 * The pieces are called with `before`/`after` cleared, so nothing is printed
 * twice.
 * @param {FileReport} file
 * @param {SnippetWindow} win
 * @param {HighlightMode} highlight
 * @param {LineRange[]} [holes]
 * @param {LineRange[]} [folds]
 * @returns {string[]}
 */
export function renderOneWindow(file, win, highlight, holes = [], folds = []) {
    if (holes.length === 0) {
        return renderSpan(file, win, highlight, folds);
    }

    /** @type {string[]} */
    const lines = [];

    if (win.before !== null) {
        lines.push(rangeNote(win.before, 'above', win.continues?.above === true), '');
    }

    let cursor = win.from;

    for (const hole of holes) {
        if (hole.start > cursor) {
            lines.push(
                ...renderSpan(
                    file,
                    { ...win, from: cursor, to: hole.start - 1, before: null, after: null },
                    highlight,
                    folds
                )
            );
        }
        lines.push('> Lines ' + hole.start + '–' + hole.end + ' omitted.', '');
        cursor = hole.end + 1;
    }

    if (cursor <= win.to) {
        lines.push(
            ...renderSpan(
                file,
                { ...win, from: cursor, to: win.to, before: null, after: null },
                highlight,
                folds
            )
        );
    }

    if (win.after !== null) {
        lines.push(rangeNote(win.after, 'below', win.continues?.below === true), '');
    }

    return lines;
}

/**
 * A fenced snippet for one window. Thin alias of `renderOneWindow`, kept
 * because the renderer calls it by this name and because the two arguments
 * differ (a window object instead of a line pair).
 * @param {FileReport} file
 * @param {SnippetWindow} win
 * @param {HighlightMode} highlight
 * @param {LineRange[]} [holes]
 * @param {LineRange[]} [folds]
 * @returns {string[]}
 */
export function renderWindowBlock(file, win, highlight, holes = [], folds = []) {
    return renderOneWindow(file, win, highlight, holes, folds);
}

/**
 * One contiguous piece of a window: optional note, the fenced body with its
 * folds, optional note below.
 *
 * Kept separate from `renderOneWindow` so that a window split by holes can
 * print several pieces without recursing into itself.
 * @param {FileReport} file
 * @param {SnippetWindow} win
 * @param {HighlightMode} highlight
 * @param {LineRange[]} [folds] Ranges to collapse inside this piece.
 * @returns {string[]}
 */
function renderSpan(file, win, highlight, folds = []) {
    const sourceLines = file.sourceLines;
    if (sourceLines === null) {
        return [];
    }

    /** @type {string[]} */
    const lines = [];

    if (win.before !== null) {
        lines.push(rangeNote(win.before, 'above', win.continues?.above === true), '');
    }

    if (win.from <= win.to) {
        const fence = BT.repeat(fenceLength(sourceLines, win.from, win.to));
        lines.push(fence + detectFenceLanguage(file.path));

        // A fold applies only when it lies wholly inside this piece. A window
        // split by holes cuts a folded middle in two, and a `… N lines …` row
        // straddling the cut would claim lines the piece does not contain.
        const inside = folds
            .filter(fold => fold.start > win.from && fold.end < win.to)
            .sort((a, b) => a.start - b.start);

        let cursor = win.from;
        for (const fold of inside) {
            if (fold.start > cursor) {
                lines.push(renderSnippet(sourceLines, cursor, fold.start - 1, file.reasons, highlight));
            }
            lines.push('… ' + (fold.end - fold.start + 1) + ' lines …');
            cursor = fold.end + 1;
        }
        if (cursor <= win.to) {
            lines.push(renderSnippet(sourceLines, cursor, win.to, file.reasons, highlight));
        }

        lines.push(fence, '');
    }

    if (win.after !== null) {
        lines.push(rangeNote(win.after, 'below', win.continues?.below === true), '');
    }

    return lines;
}