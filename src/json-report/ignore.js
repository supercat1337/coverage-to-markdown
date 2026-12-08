// @ts-check

/**
 * Reading ignore directives out of a source file and judging them.
 *
 * Two different questions, deliberately answered separately:
 *
 *   1. what is marked ignored — needs line ranges, and only `start`/`stop`
 *      gives them exactly;
 *   2. whether the directive worked — answered from the other side: a gap that
 *      is reported *inside* a range the directive claims is proof that the
 *      directive did not exclude it. That is not a guess, it is the report
 *      contradicting the comment.
 *
 * The second question is what the reviewers needed. `/* c8 ignore next *\/`
 * before a `console.error` inside an arrow leaves the gap in place, because
 * v8 reports the whole arrow body starting above the comment: the directive is
 * syntactically fine and semantically useless, and nothing in the report used
 * to say so.
 *
 * Extents are honest about their precision. `start`/`stop` are exact. `next N`
 * is not: c8 means "the next N statements", and statements are not lines, so
 * the range is inferred and marked `exact: false`. `istanbul ignore if` /
 * `else` / `file` do not describe lines at all and are reported as
 * `undetermined` instead of being forced into a range that would look precise.
 *
 * A directive is a comment, not a line. c8 reads comment nodes, so a `start`
 * whose explanation runs onto a second line is a real directive that silences
 * real code — and it used to be invisible here, which made its `stop` look
 * stray and the pair look like a directive "without a line extent".
 */

/** @typedef {'c8' | 'v8' | 'istanbul'} IgnoreTool */
/** @typedef {'next' | 'start' | 'stop' | 'if' | 'else' | 'file'} IgnoreKind */

/**
 * One directive, as the scanner found it.
 * @typedef {{ tool: IgnoreTool, kind: IgnoreKind, line: number, count: number | null, text: string }} Directive
 */

/**
 * How far outside a claimed range a gap may sit and still be called adjacent.
 *
 * One line is not enough. The shape this is built for puts the start directive
 * on the line after `catch (err) {` and the stop directive before the closing
 * `}` — so the two gaps the directive failed to silence are two lines away, not
 * one.
 */
export const NEAR_DISTANCE = 2;

/** Kinds that do not describe a line range, however much one would like them to. */
const UNDETERMINED_KINDS = new Set(['if', 'else', 'file', 'stop']);

/**
 * Block-comment form, the documented one.
 *
 * A directive has to sit on one line; a comment wrapped across two is not read.
 *
 * The tail is free-form on purpose. `/* c8 ignore next -- why *\/` is the
 * documented spelling, and the previous version required the comment to end
 * right after the keyword or the count — so every directive that carried an
 * explanation was invisible to the scanner while its lines stayed uncovered.
 * Four of seven directives were found, and both of the ones whose lines the
 * report actually prints were among the missing.
 *
 * `(?!\w)` after the kind keeps `nexted` from matching `next`; `[\s\S]*?\*\/`
 * then swallows the explanation and the terminator, so `match[0]` is the whole
 * comment and travels into `readIgnores` as `text` unchanged.
 */
const BLOCK_FORM =
    /\/\*\s*(c8|v8|istanbul)\s+ignore\s+(next|start|stop|if|else|file)(?:\s+(\d+))?(?!\w)[\s\S]*?\*\//;

/**
 * Line-comment form, accepted because some codebases use it. No `$`: the
 * explanation, if any, runs to the end of the line.
 */
const LINE_FORM =
    /\/\/\s*(c8|v8|istanbul)\s+ignore\s+(next|start|stop|if|else|file)(?:\s+(\d+))?(?!\w)/;

/**
 * The head of a block directive whose comment does **not** close on the same
 * line, as in:
 *
 *     /* c8 ignore start -- unreachable tail: every role produced by
 *        `armDescriptors` is matched above. *\/
 *
 * The same head as `BLOCK_FORM` without the terminator. A one-line-at-a-time
 * scanner cannot see this shape at all, because the terminator belongs to a
 * later array element — and the cost of not seeing it was not a cosmetic one:
 * the `start` vanished, its `stop` was reported as stray, and the directory
 * header said `1 without a line extent` about a pair that claims an exact
 * range. c8 reads comment nodes, not lines, so this is a real directive.
 *
 * The body is never rescanned: `start`/`stop`/`next` written as prose inside a
 * comment are words in a sentence, not directives.
 */
const BLOCK_OPEN =
    /\/\*\s*(c8|v8|istanbul)\s+ignore\s+(next|start|stop|if|else|file)(?:\s+(\d+))?(?!\w)/;

/**
 * 1-based line holding the terminator of the comment opened on `fromLine`, or
 * null when the file ends first.
 *
 * The terminator is searched rather than assumed because a doc comment may
 * spell the closing sequence out in prose — this file and `render.js` both do —
 * and an assumed position would end the comment in the middle of a sentence.
 * @param {string[]} sourceLines
 * @param {number} fromLine 1-based line the comment opens on.
 * @returns {number | null}
 */
function closeOf(sourceLines, fromLine) {
    for (let n = fromLine; n <= sourceLines.length; n += 1) {
        if ((sourceLines[n - 1] ?? '').includes('*/')) {
            return n;
        }
    }
    return null;
}

/**
 * @param {RegExpExecArray} match
 * @param {number} line 1-based line the directive starts on.
 * @param {string} text Whole comment, flattened to one line.
 * @returns {Directive}
 */
function directiveOf(match, line, text) {
    const count = match[3] === undefined ? null : Number(match[3]);
    return {
        tool: /** @type {IgnoreTool} */ (match[1]),
        kind: /** @type {IgnoreKind} */ (match[2]),
        line,
        count: count === null || !Number.isFinite(count) ? null : count,
        text,
    };
}

/**
 * Every directive in the file, in source order.
 * @param {string[]} sourceLines
 * @returns {Directive[]}
 */
export function scanDirectives(sourceLines) {
    /** @type {Directive[]} */
    const found = [];

    for (let n = 1; n <= sourceLines.length; n += 1) {
        const line = sourceLines[n - 1] ?? '';

        // A line that continues a block comment describes directives; it does
        // not write one. Without this guard the scanner reads its own JSDoc —
        // this file spells the closing sequence out in prose on purpose — and
        // reports a directive c8 never saw. A real directive never begins with
        // `*`: the block form starts with `/*` and the line form with `//`.
        if (line.trimStart().startsWith('*')) {
            continue;
        }

        const oneLine = BLOCK_FORM.exec(line) ?? LINE_FORM.exec(line);
        if (oneLine !== null) {
            found.push(directiveOf(oneLine, n, oneLine[0].trim()));
            continue;
        }

        const open = BLOCK_OPEN.exec(line);
        if (open === null) {
            continue;
        }

        const close = closeOf(sourceLines, n);
        const text =
            close === null
                ? line.trim()
                : sourceLines
                      .slice(n - 1, close)
                      .join(' ')
                      .replace(/\s+/g, ' ')
                      .trim();

        found.push(directiveOf(open, n, text));

        if (close !== null) {
            // Skip the body: it is comment text. Rescanning it would report a
            // `stop` mentioned in the explanation as a directive of its own,
            // which is the same class of wrong as the missing `start` itself.
            n = close;
        }
    }

    return found;
}

/**
 * Turn directives into the line ranges they claim to silence.
 *
 * A stray `stop` and a nested `start` are kept as their own entries rather than
 * dropped: a directive that is malformed is exactly the kind of thing a reader
 * needs to see, and silence would make the tool complicit in the mistake.
 * @param {string[]} sourceLines
 * @returns {Array<{ tool: IgnoreTool, kind: string, from: number, to: number, exact: boolean, text: string, startLine: number, endLine: number | null }>}
 */
export function readIgnores(sourceLines) {
    const directives = scanDirectives(sourceLines);
    /** @type {Array<{ tool: IgnoreTool, kind: string, from: number, to: number, exact: boolean, text: string, startLine: number, endLine: number | null }>} */
    const ranges = [];

    /** @type {{ tool: IgnoreTool, kind: IgnoreKind, line: number, count: number | null, text: string } | null} */
    let open = null;

    for (const directive of directives) {
        if (directive.kind === 'start') {
            // A second `start` before a `stop`: the first one ends here. c8
            // would ignore to EOF, but saying that would attribute every later
            // gap to this directive, which is worse than flagging it.
            if (open !== null) {
                ranges.push({
                    tool: open.tool,
                    kind: 'start-unterminated',
                    from: open.line + 1,
                    to: directive.line - 1,
                    exact: false,
                    text: open.text,
                    startLine: open.line,
                    endLine: directive.line,
                });
            }
            open = directive;
            continue;
        }

        if (directive.kind === 'stop') {
            if (open === null) {
                ranges.push({
                    tool: directive.tool,
                    kind: 'stop',
                    from: directive.line,
                    to: directive.line,
                    exact: false,
                    text: directive.text,
                    startLine: directive.line,
                    endLine: null,
                });
                continue;
            }
            ranges.push({
                tool: open.tool,
                kind: 'start-stop',
                from: open.line + 1,
                to: Math.max(open.line + 1, directive.line - 1),
                exact: true,
                text: open.text,
                startLine: open.line,
                endLine: directive.line,
            });
            open = null;
            continue;
        }

        if (directive.kind === 'next') {
            const count = Math.max(1, directive.count ?? 1);
            ranges.push({
                tool: directive.tool,
                kind: 'next',
                from: directive.line + 1,
                to: directive.line + count,
                exact: false,
                text: directive.text,
                startLine: directive.line,
                endLine: null,
            });
            continue;
        }

        // `if`, `else`, `file`: a real directive with no line extent.
        ranges.push({
            tool: directive.tool,
            kind: directive.kind,
            from: directive.line,
            to: directive.line,
            exact: false,
            text: directive.text,
            startLine: directive.line,
            endLine: null,
        });
    }

    if (open !== null) {
        ranges.push({
            tool: open.tool,
            kind: 'start-unterminated',
            from: open.line + 1,
            to: sourceLines.length,
            exact: false,
            text: open.text,
            startLine: open.line,
            endLine: null,
        });
    }

    return ranges;
}

/**
 * Judge every range against the gaps actually reported.
 *
 * `ineffective` is proof, not suspicion: the directive claims lines the report
 * still lists. `adjacent` is weaker — the range worked, but a gap sits just
 * outside it, which in practice means the comment is one line short of what the
 * author meant. Telling the two apart matters, because the fixes differ: the
 * first needs the directive moved, the second needs it widened.
 * @param {ReturnType<typeof readIgnores>} ranges
 * @param {Array<{ label: string, start: number, end: number }>} gaps Span of every reported gap, in any order.
 * @returns {Array<{ range: ReturnType<typeof readIgnores>[number], inside: string[], near: string[], status: 'applied' | 'ineffective' | 'adjacent' | 'undetermined' }>}
 */
export function judgeIgnores(ranges, gaps) {
    return ranges.map(range => {
        if (UNDETERMINED_KINDS.has(range.kind)) {
            return { range, inside: [], near: [], status: /** @type {const} */ ('undetermined') };
        }

        /** @type {string[]} */
        const inside = [];
        /** @type {string[]} */
        const near = [];

        for (const gap of gaps) {
            if (gap.start <= range.to && gap.end >= range.from) {
                inside.push(gap.label);
                continue;
            }
            // Only downwards, and this is the whole point of the number. A
            // directive sits above the code it silences: a gap that ends one or
            // two lines *above* the range is not what its author was aiming at,
            // and counting it made the adjacent note name a thirteen-line block
            // ending at 189 and a one-line `throw` starting at 192 in the same
            // breath — while the advice ("one line short") only ever applied to
            // the second. The gap above is a different problem, if it is one.
            const distance = gap.start - range.to;
            if (distance > 0 && distance <= NEAR_DISTANCE) {
                near.push(gap.label);
            }
        }

        /** @type {'applied' | 'ineffective' | 'adjacent'} */
        const status = inside.length > 0 ? 'ineffective' : near.length > 0 ? 'adjacent' : 'applied';
        return { range, inside, near, status };
    });
}

/**
 * Counts for the header line.
 * @param {ReturnType<typeof judgeIgnores>} statuses
 * @returns {{ total: number, applied: number, ineffective: number, adjacent: number, undetermined: number }}
 */
export function summarizeIgnores(statuses) {
    const summary = { total: 0, applied: 0, ineffective: 0, adjacent: 0, undetermined: 0 };

    for (const item of statuses) {
        summary.total += 1;
        summary[item.status] += 1;
    }

    return summary;
}