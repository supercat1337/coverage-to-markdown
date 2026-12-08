// @ts-check

/**
 * Rendering one group of gaps as a Markdown section: heading, a compact list of
 * the gaps, and the code they share printed once.
 *
 * A section is a *region*, not a gap. Four uncovered branches inside one
 * function used to produce four identical sixty-line snippets; now they produce
 * one heading, four bullets and one snippet — which is also the shape in which
 * they get fixed: together.
 */

import { isPhantomLine } from './branches.js';
import { BT, code, inlineCode, locationLabel, truncate } from './format.js';
import { describeBranch } from './kind.js';
import { labelRange } from './regions.js';
import { foldSpan, renderWindowBlock } from './snippet.js';
import { enclosingClause, firstLiteral, isBlankOnly } from './source.js';

/** @typedef {import('./types.js').HighlightMode} HighlightMode */
/** @typedef {import('./types.js').LabeledGap} LabeledGap */
/** @typedef {import('./types.js').LineRange} LineRange */
/** @typedef {import('./types.js').Region} Region */

/** How far from a region window an ignore directive may sit and still be noted. */
const IGNORE_NOTE_DISTANCE = 3;

/**
 * `line 12` for a one-line span, `lines 12–34` otherwise.
 * @param {number} from
 * @param {number} to
 * @returns {string}
 */
function linesLabel(from, to) {
    return from === to ? 'line ' + from : 'lines ' + from + '–' + to;
}

/**
 * `line 5`, `lines 5 and 8`, `lines 5, 7 and 9`.
 *
 * No empty case: both callers pass a list that is non-empty by construction —
 * `ineffective` means the report lists a gap inside the claimed range, and
 * `adjacent` means one sits just outside it. A `'no line'` branch sat here and
 * could only have produced a sentence about nothing.
 * 
 * @param {string[]} numbers
 * @returns {string}
 */
function lineList(numbers) {
    if (numbers.length === 1) {
        return 'line ' + numbers[0];
    }
    return (
        'lines ' + numbers.slice(0, -1).join(', ') + ' and ' + numbers[numbers.length - 1]
    );
}

/**
 * `role (operand)`, or the bare role when the source text is unavailable.
 *
 * `arm N of M` is what the analyser reports when it cannot name the operator.
 * Repeated next to the code it reads as "arm 1 of 1 (`: String(error)`)", which
 * says nothing the bullet does not already say, so the operand stands alone.
 *
 * Takes facts, not a descriptor: the role and the operand now arrive from
 * `describeBranch`, which is also what the index reads. A missing `role` is the
 * hand-written-model case.
 * @param {{ role: string | null, operand: string | null }} arm
 * @returns {string}
 */
function armPhrase(arm) {
    // A hand-written or third-party report can name a missing arm that has no
    // descriptor. One broken bullet must not take the whole document down.
    if (arm.role === null) {
        return 'the arm';
    }

    const generic = /^arm \d+ of \d+$/.test(arm.role);

    if (arm.operand === null) {
        return generic ? 'the arm' : arm.role;
    }

    const quoted = '(' + BT + arm.operand + BT + ')';
    return generic ? quoted : arm.role + ' ' + quoted;
}

/**
 * ` · in `catch`` when the gap sits inside a `catch` or `finally`, empty
 * otherwise.
 *
 * These two clauses are the single most useful classification in the document:
 * they make up about four gaps in ten in real code, and they split cleanly into
 * "a negative test is missing" and "unreachable by contract, mark it skipped" —
 * two different actions that look identical without this note.
 * @param {LabeledGap} item
 * @param {number} line 1-based line inside the block.
 * @returns {string}
 */
function clauseNote(item, line) {
    const sourceLines = item.file.sourceLines;
    if (sourceLines === null) {
        return '';
    }
    const clause = enclosingClause(sourceLines, line);
    return clause === null ? '' : ' · in ' + code(clause);
}

/**
 * ` · known: …` or ` · owed a test: …`, empty when no decision is recorded.
 *
 * Two words rather than one flag, because the two states lead to different
 * actions: `known` means stop looking at this gap, `owed a test` means the
 * reason is understood and the test is still missing. Collapsing them would
 * make the second disappear from the reader's list while leaving it in the
 * codebase.
 * @param {import('./types.js').AnnotatedGap} item
 * @returns {string}
 */
function knownNote(item) {
    const known = item.known;
    if (known === undefined || known === null || typeof known.reason !== 'string') {
        return '';
    }
    const prefix = known.action === 'test' ? 'owed a test: ' : 'known: ';
    return ' · ' + prefix + known.reason;
}

/**
 * ` · id `a1b2c3d4``, empty for a gap built without one.
 *
 * At the end of the bullet, not the start. The start is where the eye lands
 * first and it belongs to `G1` and the line number, which are what a reader
 * scans for; the id is what they copy once they have decided this gap is worth
 * a ticket.
 * @param {LabeledGap} item
 * @returns {string}
 */
function idNote(item) {
    const hash = item.hash;
    if (typeof hash !== 'string' || hash.length === 0) {
        return '';
    }
    return ' · id ' + code(hash);
}

/**
 * Heading of one region: `G13–G16 · in selectFiles · lines 21–80 (excerpt)`.
 * @param {Region} region
 * @returns {string}
 */
export function regionHeading(region) {
    const cut = region.win.before !== null || region.win.after !== null || region.holes.length > 0;

    // `owner`, not `fn`: `fn` is null for a function too short to cut a window
    // to, and saying `no enclosing function` there was a false statement that
    // the legend then upgraded into advice ("needs a decision rather than a
    // test"). Only a genuinely missing `fnMap` span may print this label.
    const span = region.win.owner;
    const owner = span === null ? 'no enclosing function' : code(span.name);

    return (
        '### ' +
        labelRange(region.gaps.map(item => item.label)) +
        ' · in ' +
        owner +
        ' · ' +
        linesLabel(region.win.from, region.win.to) +
        (cut ? ' (excerpt)' : '')
    );
}

/**
 * One bullet per gap. Nested bullets appear only when a branch has several
 * missing arms out of more than one; the single-arm case, which is the vast
 * majority, stays one line.
 *
 * The order of the three cases is load-bearing. `missing.length === 1` comes
 * first so a one-armed branch — `if (x)`, `catch`, a `?.` — keeps its operand
 * phrase; an "every arm" check placed before it swallows that phrase and
 * leaves the reader with nothing but "the branch never ran".
 * @param {LabeledGap} item
 * @param {Set<number>} [sharedLines] Lines that carry more than one branch gap
 * in this region; the column is printed only there.
 * @returns {string[]}
 */
export function renderGapLine(item, sharedLines = new Set()) {
    const gap = item.gap;
    const tail = knownNote(item) + idNote(item);

    if (gap.kind === 'block') {
        const noun = gap.statements === 1 ? 'statement' : 'statements';

        // An uncovered block is usually an error path, and an error path's whole
        // identity is its message. `'cache.init failed'` tells the reader what
        // the code does and what to grep for in `tests/`; `lines 624–626` tells
        // them only where to look.
        const sourceLines = item.file.sourceLines;
        const literal = sourceLines === null ? null : firstLiteral(sourceLines, gap.start, gap.end);

        // A block of one blank line is a v8 range boundary and nothing else:
        // `v8-to-istanbul` writes it as a statement, c8 counts it, and there is
        // no code on the line. "1 statement never executed" about an empty line
        // sends the reader looking for a path that does not exist — and when it
        // is the only gap in the file, it is the whole document.
        const blank = sourceLines !== null && isBlankOnly(sourceLines, gap.start, gap.end);

        return [
            '- **' +
                item.label +
                '** ' +
                linesLabel(gap.start, gap.end) +
                ' · block · ' +
                gap.statements +
                ' ' +
                noun +
                ' never executed' +
                (blank
                    ? ' · blank line, no code'
                    : gap.synthetic === true
                      ? ' · closing punctuation only'
                      : '') +
                (literal === null ? '' : ' · says ' + inlineCode(literal)) +
                clauseNote(item, gap.start) +
                tail,
        ];
    }

    const kind = describeBranch(item.file, gap);
    const where = sharedLines.has(gap.line) ? locationLabel(gap) : 'line ' + gap.line;
    const clause = clauseNote(item, gap.line);
    const head =
        '- **' +
        item.label +
        '** ' +
        where +
        ' · ' +
        (gap.type === 'branch' ? 'branch' : code(gap.type)) +
        ' · ';

    // A hand-written model can report a gap with nothing missing. The old code
    // summed that up as "no arm ever executed", because with both lists empty
    // `missing.length === gap.arms.length` is true — the one case where the
    // summary says the exact opposite of the data.
    if (kind.kind === 'no-arm-missing') {
        return [head + 'no arm is missing' + clause + tail];
    }

    // No "only arm" prefix: with one arm it adds nothing, and next to a
    // recovered operator it read as "only arm right operand of ?? ".
    if (kind.kind === 'one-arm') {
        return [head + armPhrase(kind.arm) + ' never executed' + clause + tail];
    }

    const summary =
        kind.kind === 'all-arms-dead'
            ? 'no arm ever executed'
            : 'arms ' +
              kind.arms.map(arm => arm.index).join(', ') +
              ' of ' +
              kind.total +
              ' never executed';

    /** @type {string[]} */
    const lines = [head + summary + clause + tail];
    for (const arm of kind.arms) {
        lines.push('  - arm ' + arm.index + ' of ' + kind.total + ' — ' + armPhrase(arm));
    }
    return lines;
}

/**
 * Warning that a reported line holds no code, collected once per region.
 * @param {Region} region
 * @returns {string[]}
 */
function phantomNote(region) {
    const labels = region.gaps
        .filter(item => item.gap.kind === 'branch' && isPhantomLine(region.file, item.gap.line))
        .map(item => item.label);

    if (labels.length === 0) {
        return [];
    }

    return [
        '> ' +
            labelRange(labels) +
            ': the reported line holds no code. This is most likely a v8-to-istanbul ' +
            'artefact around an implicit `else`, `default` or class field; ' +
            'treat it as noise before writing a test.',
        '',
    ];
}

/**
 * The directive as one searchable line.
 *
 * A wrapped comment now arrives flattened, but it may quote identifiers with
 * backticks of its own — `every role `armDescriptors` produces` — and a single
 * `code()` span around that closes at the first inner backtick, turning the
 * rest of the sentence into prose. `inlineCode` picks the fence width, and the
 * cut keeps a five-line explanation from pushing the advice off the line.
 * @param {import('./types.js').IgnoreRange} range
 * @returns {string}
 */
function directiveLabel(range) {
    return inlineCode(truncate(range.text, 72));
}

/**
 * `> `/* c8 ignore start * /` on line 452 covers lines 453–456, but …`, empty
 * when no directive near this window is worth a word.
 *
 * Two statuses are printed, and they are different problems:
 *
 *   `ineffective` — the report still lists a gap *inside* the claimed range.
 *                   That is not a suspicion, it is the report contradicting the
 *                   comment; the directive has to move outward or go away.
 *   `adjacent`    — the range worked, and a gap sits just outside it. The
 *                   comment is one or two lines short of what the author meant,
 *                   and the fix is to widen it, not to doubt it.
 *
 * `applied` is silent. A directive that did its job needs no paragraph, and
 * printing one for each of them would bury the two that matter.
 * @param {Region} region
 * @returns {string[]}
 */
function ignoreNote(region) {
    const statuses = region.file.ignoreStatuses;
    if (!Array.isArray(statuses) || statuses.length === 0) {
        return [];
    }

    /** @type {string[]} */
    const out = [];

    for (const status of statuses) {
        if (status.status !== 'ineffective' && status.status !== 'adjacent') {
            continue;
        }

        // Only the directives the reader can see. A note about a range forty
        // lines above the printed one names a comment that is not on screen.
        // A status built by hand may carry no range at all — the header counts
        // it as `undetermined` and says nothing more, and the same file then
        // reaches this loop. A missing range is not a directive to describe.
        const range = status.range;
        if (range === undefined || range === null) {
            continue;
        }
        if (
            range.to < region.win.from - IGNORE_NOTE_DISTANCE ||
            range.from > region.win.to + IGNORE_NOTE_DISTANCE
        ) {
            continue;
        }

        const directive = directiveLabel(range);
        const span = linesLabel(range.from, range.to);

        if (status.status === 'ineffective') {
            out.push(
                '> ' +
                    directive +
                    ' on line ' +
                    range.startLine +
                    ' claims ' +
                    span +
                    ', but the report still lists a gap on ' +
                    lineList(status.inside) +
                    ' inside it. The directive is not taking effect: v8 attributes the ' +
                    'enclosing body to a line above the comment, so widening it will not ' +
                    'help. Either wrap the whole region in `start`/`stop` or write the test.'
            );
            continue;
        }

        out.push(
            '> ' +
                directive +
                ' on line ' +
                range.startLine +
                ' covers ' +
                span +
                ', but a gap on ' +
                lineList(status.near) +
                ' sits just outside it. The directive works and is one line short — move ' +
                'or widen it so the brace is inside the range.'
        );
    }

    if (out.length === 0) {
        return [];
    }
    out.push('');
    return out;
}

/**
 * Whether this region needs its own snippet.
 *
 * A branch that sits on a line already shown as an uncovered block adds nothing
 * by repeating the code; when it shares the block's window the two merge and
 * the question does not arise, but it can sit in a different function.
 * @param {Region} region
 * @returns {boolean}
 */
function regionOwnsSnippet(region) {
    return region.gaps.some(
        item => item.gap.kind === 'block' || !region.file.blockLines.has(item.gap.line)
    );
}

/**
 * Lines that hold more than one branch gap in this region.
 *
 * The column exists to tell two gaps on one line apart. Everywhere else it
 * repeated `col 0` and `col 22` on millions of bullets and cost the reader a
 * token per line for no information.
 * @param {Region} region
 * @returns {Set<number>}
 */
function sharedLineSet(region) {
    /** @type {Map<number, number>} */
    const counts = new Map();

    for (const item of region.gaps) {
        if (item.gap.kind !== 'branch') {
            continue;
        }
        counts.set(item.gap.line, (counts.get(item.gap.line) ?? 0) + 1);
    }

    /** @type {Set<number>} */
    const shared = new Set();
    for (const [line, count] of counts) {
        if (count > 1) {
            shared.add(line);
        }
    }
    return shared;
}

/**
 * Ranges to collapse inside this region's window: one per block gap long enough
 * to be worth folding.
 *
 * Derived from the gaps rather than from the window, because the fold belongs
 * to the gap: the snippet may carry a JSDoc climb and context lines above and
 * below, and those are exactly the lines worth keeping.
 *
 * Branch gaps never contribute — they are one line by construction, and
 * `foldSpan` answers `null` for them anyway. Keeping the filter here only makes
 * the intent readable at the call site.
 * @param {Region} region
 * @returns {LineRange[]}
 */
function regionFolds(region) {
    /** @type {LineRange[]} */
    const folds = [];

    for (const item of region.gaps) {
        if (item.gap.kind !== 'block') {
            continue;
        }
        const fold = foldSpan(item.gap.start, item.gap.end);
        if (fold !== null) {
            folds.push(fold);
        }
    }

    return folds;
}

/**
 * One region: heading, the list of its gaps, then the code they share.
 * @param {Region} region
 * @param {HighlightMode} highlight
 * @returns {string[]}
 */
export function renderRegion(region, highlight) {
    /** @type {string[]} */
    const lines = [regionHeading(region), ''];
    const shared = sharedLineSet(region);

    for (const item of region.gaps) {
        lines.push(...renderGapLine(item, shared));
    }
    lines.push('');

    lines.push(...ignoreNote(region));
    lines.push(...phantomNote(region));

    if (regionOwnsSnippet(region)) {
        lines.push(
            ...renderWindowBlock(
                region.file,
                region.win,
                highlight,
                region.holes,
                regionFolds(region)
            )
        );
    }

    return lines;
}