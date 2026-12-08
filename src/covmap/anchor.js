// @ts-check

/**
 * Choosing the one line of source that proves the reader is in the right place.
 *
 * An index cannot carry a snippet — the format exists precisely so that its
 * size does not grow with the length of the code. What it carries instead is a
 * fragment the reader can find in the bundle they already have. That fragment
 * answers a different question from the address beside it:
 *
 *   the address — where the gap is;
 *   the anchor  — is this the line, and is this the same version of it.
 *
 * The address is primary. On a clean tree with a fresh report, counting lines is
 * exact and the anchor only confirms. The anchor earns its place in the one
 * case the address cannot survive: a file edited after the coverage run, where
 * the line number has moved and the text has not.
 *
 * Everything here is textual on purpose. No AST is parsed anywhere in this
 * tool, and the anchor is not an exception: the span comes from `fnMap`, and the
 * fragment is read out of the source between two known lines.
 */

import { inlineCode } from '../json-report/format.js';

/**
 * @typedef {{ kind: 'line', text: string, line: number, moved?: number }
 *     | { kind: 'pair', text: string, line: number, neighbour: string, moved?: number }
 *     | { kind: 'ambiguous', text: string, line: number, sites: number[], moved?: number }
 *     | { kind: 'notext' }
 *     | { kind: 'outside' }
 *     | { kind: 'missing' }} Anchor
 */

/** A line of brackets and separators names nothing and finds everything. */
const PUNCTUATION_ONLY = /^[{}()[\];,]*$/;

/**
 * How far below the gap line to look for a line worth quoting.
 *
 * A block gap usually opens on a `{` — v8 reports the range of the block, not
 * of its first statement — and a `{` is exactly the text that is useless as a
 * key. Three lines reaches the first statement of a normal block and stays
 * short enough that the anchor still describes the gap rather than the file.
 */
const LOOKAHEAD = 3;

/**
 * A line cut to the requested width, with no ellipsis.
 *
 * The absence of `…` is the whole point. An anchor is useful only while it
 * occurs verbatim in the source the reader holds, and a fragment ending in a
 * typographic character that is not in the file cannot be found by searching
 * for it. `format.js`' `truncate` adds one, which is right for prose in a
 * snippet and wrong here, so this is a separate two-line function rather than a
 * flag on that one.
 * @param {string} text
 * @param {number} maxLength
 * @returns {string}
 */
function cut(text, maxLength) {
    const trimmed = text.trim();
    return trimmed.length <= maxLength ? trimmed : trimmed.slice(0, maxLength).trimEnd();
}

/**
 * Whether a line is worth quoting at all.
 * @param {string} text
 * @returns {boolean}
 */
function usable(text) {
    const trimmed = text.trim();
    return trimmed.length > 0 && !PUNCTUATION_ONLY.test(trimmed);
}

/**
 * The first usable line at or just below the gap line.
 * @param {string[]} sourceLines
 * @param {number} line 1-based.
 * @param {number} to Inclusive last line of the span.
 * @returns {number | null}
 */
function anchorLine(sourceLines, line, to) {
    const last = Math.min(to, line + LOOKAHEAD);
    for (let n = line; n <= last; n += 1) {
        if (usable(sourceLines[n - 1] ?? '')) {
            return n;
        }
    }
    return null;
}

/**
 * Lines inside the span whose text reads exactly like the key.
 * @param {string[]} sourceLines
 * @param {number} from
 * @param {number} to
 * @param {string} key
 * @param {number} width
 * @returns {number[]} 1-based.
 */
function occurrences(sourceLines, from, to, key, width) {
    /** @type {number[]} */
    const hits = [];

    if (key.length === 0) {
        return hits;
    }
    for (let n = from; n <= to; n += 1) {
        if (cut(sourceLines[n - 1] ?? '', width) === key) {
            hits.push(n);
        }
    }
    return hits;
}

/**
 * Lines where the key is also preceded by the neighbour.
 * @param {string[]} sourceLines
 * @param {number} from
 * @param {number} to
 * @param {string} key
 * @param {string} neighbour
 * @param {number} width
 * @returns {number[]} 1-based.
 */
function pairOccurrences(sourceLines, from, to, key, neighbour, width) {
    /** @type {number[]} */
    const hits = [];

    for (const n of occurrences(sourceLines, from, to, key, width)) {
        if (n > from && cut(sourceLines[n - 2] ?? '', width) === neighbour) {
            hits.push(n);
        }
    }
    return hits;
}

/**
 * One pass of the ladder at a fixed width.
 *
 * `start > end` and the empty-source cases are checked by the caller: they do
 * not depend on the width, and repeating them here would make the retry look
 * like it might fail for a different reason than the first pass.
 * @param {string[]} sourceLines
 * @param {number} start
 * @param {number} end
 * @param {number} clamped 1-based gap line, already inside the span.
 * @param {number} width
 * @returns {Anchor}
 */
function attempt(sourceLines, start, end, clamped, width) {
    const at = anchorLine(sourceLines, clamped, end);

    // Two absences shared one word. `missing` used to mean both "there is no
    // source" and "the source is here, but the gap line and the three below it
    // hold nothing worth quoting" — and the index printed `(no source)` for
    // both, a claim about the disk made from a fact about a comment. The caller
    // knows the first; only this function can see the second.
    if (at === null) {
        return { kind: 'notext' };
    }

    const text = cut(sourceLines[at - 1], width);
    // The address and the anchor are allowed to disagree, and when they do the
    // anchor has to say where it came from: the fragment is found one line
    // below the number, which a reader takes for a stale report. The key is
    // omitted, not set to 0, when they agree — an existing `deepEqual` on
    // `{ kind, text, line }` must keep passing.
    const where = at === clamped ? {} : { moved: at - clamped };
    const hits = occurrences(sourceLines, start, end, text, width);

    if (hits.length === 1) {
        return { kind: 'line', text, line: at, ...where };
    }

    // Only the nearest usable line above is tried. Scanning further would keep
    // growing the fragment, and past two lines it stops being a key and becomes
    // the snippet this format removed.
    for (let n = at - 1; n >= start; n -= 1) {
        const candidate = sourceLines[n - 1];
        if (!usable(candidate)) {
            continue;
        }
        const neighbour = cut(candidate, width);
        if (pairOccurrences(sourceLines, start, end, text, neighbour, width).length === 1) {
            return { kind: 'pair', text, line: at, neighbour, ...where };
        }
        break;
    }

    return { kind: 'ambiguous', text, line: at, sites: hits, ...where };
}

/**
 * The shortest fragment that occurs exactly once inside the span.
 *
 * Uniqueness is checked against the **span**, not the file. `` `} else {` ``
 * appears twenty times in a file of twenty functions and once in the function
 * the gap belongs to, and the span is what the reader searches: the index line
 * already says `in renderGapLine 96–140`.
 *
 * Three shapes, in order of cost:
 *
 *   `line`      — the text is unique in the span;
 *   `pair`      — the text repeats but the line above it does not: one more
 *                 fragment, and only on a collision, so the average line stays
 *                 short;
 *   `ambiguous` — both repeat. The index then says so, names the other lines,
 *                 and gives the line number, rather than an anchor matching
 *                 three places and looking authoritative while doing it.
 *
 * Cutting can manufacture a collision the text does not have. Three consecutive
 * guards in `json-report/cli.js` differ only at column 74 —
 * `resolve(outputPath)` against `resolve(reportPath)` — and at the default
 * width they became one string, so the ladder honestly reported `ambiguous`
 * about three distinct lines.
 *
 * The retry is not a wider cut but an **uncut line**. Doubling was tried first
 * and worked on that one example only because 96 happened to pass column 74; a
 * test at width 20 showed the rule was fitted to the case that produced it. A
 * whole line needs no constant: if two whole lines inside one span are
 * identical, no fragment of them ever will tell them apart, and the ambiguity
 * is real.
 *
 * The consequence for `--max-anchor` is that it is a target, not a cap: a line
 * whose short cut collides may be printed in full. That trade is stated rather
 * than hidden, because a flag that promises a limit the code does not enforce
 * teaches the reader something false about the output.
 *
 * The three absences say three different things. `missing` means there was no
 * source to read — the file is not on disk. `notext` means the source was read,
 * but the gap line and the three below it hold nothing worth quoting: a brace, a
 * blank, or the end of the span. `outside` means the span names no line of this
 * source at all.
 *
 * This sentence used to fold the brace case into `missing`, and `missing` used
 * to cover `outside` as well — one word claiming a fact about the disk in two
 * cases where the disk was fine. `missing` is never "the text was not found":
 * the text was read out of this very source, so it is always there.
 * @param {string[] | null} sourceLines
 * @param {number} from 1-based first line of the span.
 * @param {number} to 1-based last line of the span.
 * @param {number} line 1-based line of the gap.
 * @param {number} maxLength
 * @returns {Anchor}
 */
export function uniqueAnchor(sourceLines, from, to, line, maxLength) {
    if (!sourceLines || sourceLines.length === 0) {
        return { kind: 'missing' };
    }

    const start = Math.max(1, from);
    const end = Math.min(to, sourceLines.length);

    if (start > end) {
        // The source was read — `sourceLines` is a non-empty array by the check
        // above — so this is not `missing`, and `(no source)` sent the reader to
        // look for a file that is open right now. What is true is narrower: the
        // span this report names holds no line of this source, so no fragment
        // can be drawn from it. The action is the same either way, which is why
        // this is one kind and not two: stop trusting the address and check the
        // anchor, or regenerate. In practice only a named owner span reaches
        // here — the file-wide span starts at line 1 — so it usually means the
        // file shrank after the coverage run.
        return { kind: 'outside' };
    }

    // A gap line outside the span would be a bug elsewhere. Clamping keeps the
    // index readable instead of turning that bug into an empty column.
    const clamped = Math.max(start, Math.min(line, end));
    const width = Math.max(1, maxLength);

    const first = attempt(sourceLines, start, end, clamped, width);
    if (first.kind !== 'ambiguous') {
        return first;
    }

    const whole = attempt(sourceLines, start, end, clamped, Number.MAX_SAFE_INTEGER);
    if (whole.kind === 'line' || whole.kind === 'pair') {
        return whole;
    }

    // Whole lines repeat too: keep the short fragment. The long one names the
    // same set of lines and costs more of the line to say it.
    return first;
}

/**
 * The anchor as it appears at the end of an index line.
 *
 * Every shape that carries text goes through the same prefix: `anchor`, then
 * ` (N)` only when the fragment was taken below the address, then the quoted
 * key. The count used to be spelled out here and it went stale the moment a
 * kind was added — a number nobody measures is a claim that rots. `where` is
 * computed once for exactly that reason: it
 * was added to two of three branches first, and `ambiguous` kept printing an
 * address-free anchor beside a line number it no longer matched.
 *
 * The quoting is `inlineCode` from `format.js`, not a local copy. The copy this
 * replaced was correct while the one there was not — it hard-coded a two-backtick
 * fence and closed early on a value with `` in it — which is precisely how two
 * implementations of one rule drift apart: only one of them gets the fix. The
 * output is byte-identical, so no consumer of this string sees a change.
 * @param {Anchor} anchor
 * @returns {string}
 */
export function anchorNote(anchor) {
    if (anchor.kind === 'missing') {
        return 'anchor ? (no source)';
    }
    if (anchor.kind === 'notext') {
        return 'anchor ? (no text)';
    }
    if (anchor.kind === 'outside') {
        return 'anchor ? (span outside source)';
    }

    const where = anchor.moved === undefined ? '' : ' (' + anchor.line + ')';
    const head = 'anchor' + where + ' ' + inlineCode(anchor.text);

    if (anchor.kind === 'line') {
        return head;
    }
    if (anchor.kind === 'pair') {
        return head + ' ⟵ after ' + inlineCode(anchor.neighbour);
    }

    const others = anchor.sites.filter(n => n !== anchor.line);

    return (
        head +
        ' · ambiguous (' +
        anchor.sites.length +
        ' in span)' +
        others.map(n => ' · also ' + n).join('')
    );
}