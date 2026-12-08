// @ts-check

/**
 * Ignore directives: finding them, turning them into ranges, and saying whether
 * they worked.
 *
 * The three functions are separate questions and the tests keep them apart.
 * `scanDirectives` answers "is this line a directive at all", `readIgnores`
 * answers "which lines does it claim", and `judgeIgnores` answers "did the
 * report contradict it". A bug in any one of them produces a different kind of
 * wrong statement in the document, so a test that exercises all three at once
 * would hide which one moved.
 */

import test from 'ava';

import {
    NEAR_DISTANCE,
    judgeIgnores,
    readIgnores,
    scanDirectives,
    summarizeIgnores,
} from '../src/json-report/ignore.js';

/**
 * A range as `readIgnores` returns it, for the judge tests.
 * @param {string} kind
 * @param {number} from
 * @param {number} to
 * @returns {any}
 */
function rangeOf(kind, from, to) {
    return {
        tool: 'c8',
        kind,
        from,
        to,
        exact: true,
        text: '/* c8 ignore ' + kind + ' */',
        startLine: from - 1,
        endLine: null,
    };
}

/**
 * @param {string} label
 * @param {number} start
 * @param {number} end
 * @returns {{ label: string, start: number, end: number }}
 */
function gapOf(label, start, end) {
    return { label, start, end };
}

// --- scanDirectives -----------------------------------------------------

test('scanDirectives finds the block form and keeps the whole comment', t => {
    // The tail is free-form: a directive with an explanation used to be
    // invisible to the scanner while its lines stayed uncovered.
    const [directive] = scanDirectives(['/* c8 ignore next -- why it is fine */']);

    t.is(directive.tool, 'c8');
    t.is(directive.kind, 'next');
    t.is(directive.line, 1);
    t.is(directive.count, null);
    t.is(directive.text, '/* c8 ignore next -- why it is fine */');
});

test('scanDirectives finds the line form', t => {
    const [directive] = scanDirectives(['  // c8 ignore stop']);

    t.is(directive.kind, 'stop');
    t.is(directive.text, '// c8 ignore stop');
});

test('scanDirectives reads a count when there is one', t => {
    const [directive] = scanDirectives(['/* c8 ignore next 3 */']);

    t.is(directive.count, 3);
});

test('scanDirectives reads a one-line `next` without a count as null', t => {
    t.is(scanDirectives(['// c8 ignore next'])[0].count, null);
});

test('scanDirectives treats an absurdly long count as no count', t => {
    // 309 nines overflow to Infinity, and an unbounded range is worse than the
    // default. The guard is reachable from a file, which is why it is kept.
    const [directive] = scanDirectives(['/* c8 ignore next ' + '9'.repeat(400) + ' */']);

    t.is(directive.count, null);
});

test('scanDirectives does not match a longer word that starts with the keyword', t => {
    t.deepEqual(scanDirectives(['// c8 ignore nexted']), []);
});

test('scanDirectives accepts all three tools and all six kinds', t => {
    const source = [
        '/* c8 ignore start */',
        '/* v8 ignore stop */',
        '/* istanbul ignore if */',
        '// istanbul ignore else',
        '// v8 ignore file',
        '// c8 ignore next',
    ];

    t.deepEqual(
        scanDirectives(source).map(item => [item.tool, item.kind]),
        [
            ['c8', 'start'],
            ['v8', 'stop'],
            ['istanbul', 'if'],
            ['istanbul', 'else'],
            ['v8', 'file'],
            ['c8', 'next'],
        ]
    );
});

test('scanDirectives reports the real line number, not the array index', t => {
    const source = ['const a = 1;', '', '/* c8 ignore next */'];

    t.is(scanDirectives(source)[0].line, 3);
});

test('scanDirectives reads ordinary comments as nothing', t => {
    t.deepEqual(scanDirectives(['// a note', '/* a block note */', '']), []);
});

test('scanDirectives treats a hole in the array as a blank line', t => {
    // `sourceLines[n - 1] ?? ''`. A hole is `undefined`, and the guard turns it
    // into an empty line rather than throwing on `.length`.
    const source = ['/* c8 ignore next */', 'code', 'code'];
    delete source[1];

    t.is(scanDirectives(source).length, 1);
});

// --- readIgnores: start / stop -----------------------------------------

test('readIgnores: a start/stop pair claims the lines between them, exactly', t => {
    const source = [
        'catch (error) {', // 1
        '/* c8 ignore start */', // 2
        '  log(error);', // 3
        '  keep();', // 4
        '/* c8 ignore stop */', // 5
        '}', // 6
    ];

    const [range] = readIgnores(source);

    t.is(range.kind, 'start-stop');
    t.is(range.from, 3);
    t.is(range.to, 4);
    t.is(range.exact, true);
    t.is(range.startLine, 2);
    t.is(range.endLine, 5);
    t.is(range.text, '/* c8 ignore start */');
});

test('readIgnores: a pair with nothing between it claims one line', t => {
    // `Math.max(open.line + 1, stop.line - 1)` — the floor keeps `from <= to`
    // so `from` can never exceed `to` by an edit that closed the gap.
    const [range] = readIgnores(['/* c8 ignore start */', '/* c8 ignore stop */']);

    t.is(range.from, 2);
    t.is(range.to, 2);
    t.is(range.exact, true);
});

test('readIgnores: a second start closes the first one where it starts', t => {
    // c8 would ignore to EOF. Saying that would attribute every later gap to
    // this directive, so the range stops at the next `start` and is flagged.
    const source = [
        '/* c8 ignore start */', // 1
        'a', // 2
        '/* c8 ignore start */', // 3
        'b', // 4
        '/* c8 ignore stop */', // 5
    ];

    const ranges = readIgnores(source);

    t.is(ranges.length, 2);
    t.is(ranges[0].kind, 'start-unterminated');
    t.is(ranges[0].from, 2);
    t.is(ranges[0].to, 2);
    t.is(ranges[0].endLine, 3);
    t.is(ranges[1].kind, 'start-stop');
    t.is(ranges[1].from, 4);
    t.is(ranges[1].to, 4);
});

test('readIgnores: a start with no stop runs to the end of the file', t => {
    const ranges = readIgnores(['/* c8 ignore start */', 'a', 'b']);

    t.is(ranges[0].kind, 'start-unterminated');
    t.is(ranges[0].from, 2);
    t.is(ranges[0].to, 3);
    t.is(ranges[0].exact, false);
    t.is(ranges[0].endLine, null);
});

test('readIgnores: a stray stop is kept as its own entry', t => {
    // Dropping it would make the tool complicit in the mistake.
    const [range] = readIgnores(['// c8 ignore stop']);

    t.is(range.kind, 'stop');
    t.is(range.from, 1);
    t.is(range.to, 1);
    t.is(range.exact, false);
    t.is(range.endLine, null);
});

// --- readIgnores: next --------------------------------------------------

test('readIgnores: `next` claims the line after it', t => {
    const [range] = readIgnores(['/* c8 ignore next */', 'a', 'b']);

    t.is(range.kind, 'next');
    t.is(range.from, 2);
    t.is(range.to, 2);
    t.is(range.exact, false);
});

test('readIgnores: `next N` claims N lines and is not exact', t => {
    // Statements are not lines, so the extent is inferred; the flag says so.
    const [range] = readIgnores(['// c8 ignore next 3', 'a', 'b', 'c', 'd']);

    t.is(range.from, 2);
    t.is(range.to, 4);
    t.is(range.exact, false);
});

// --- readIgnores: the kinds without an extent ---------------------------

test('readIgnores keeps `if`, `else` and `file` as one-line ranges', t => {
    const ranges = readIgnores([
        '/* istanbul ignore if */',
        '/* istanbul ignore else */',
        '/* istanbul ignore file */',
    ]);

    t.deepEqual(
        ranges.map(range => [range.kind, range.from, range.to, range.exact]),
        [
            ['if', 1, 1, false],
            ['else', 2, 2, false],
            ['file', 3, 3, false],
        ]
    );
});

test('readIgnores on a file with no directives answers nothing', t => {
    t.deepEqual(readIgnores(['const a = 1;', 'const b = 2;']), []);
});

// --- judgeIgnores -------------------------------------------------------

test('judgeIgnores calls a kind without an extent undetermined', t => {
    for (const kind of ['if', 'else', 'file', 'stop']) {
        const [verdict] = judgeIgnores([rangeOf(kind, 3, 3)], [gapOf('G1', 3, 3)]);
        t.is(verdict.status, 'undetermined', kind);
        t.deepEqual(verdict.inside, []);
        t.deepEqual(verdict.near, []);
    }
});

test('judgeIgnores calls a range holding a gap ineffective', t => {
    // Proof, not suspicion: the report still lists a line the directive claims.
    const [verdict] = judgeIgnores([rangeOf('next', 5, 5)], [gapOf('G3', 5, 5)]);

    t.is(verdict.status, 'ineffective');
    t.deepEqual(verdict.inside, ['G3']);
    t.deepEqual(verdict.near, []);
});

test('judgeIgnores counts a partially overlapping gap as inside', t => {
    const [verdict] = judgeIgnores([rangeOf('start-stop', 5, 8)], [gapOf('G3', 2, 6)]);

    t.is(verdict.status, 'ineffective');
    t.deepEqual(verdict.inside, ['G3']);
});

test('judgeIgnores calls a gap just below the range adjacent', t => {
    // The shape the number is chosen for: `start` sits after `catch (...) {`,
    // `stop` sits above the closing brace, so the gaps that escaped are two
    // lines below the claimed range.
    const [one] = judgeIgnores([rangeOf('start-stop', 2, 4)], [gapOf('G2', 5, 5)]);
    const [two] = judgeIgnores([rangeOf('start-stop', 2, 4)], [gapOf('G2', 6, 6)]);

    t.is(one.status, 'adjacent');
    t.is(two.status, 'adjacent');
});

test('judgeIgnores calls a gap further down applied', t => {
    const [verdict] = judgeIgnores([rangeOf('start-stop', 2, 4)], [
        gapOf('G2', 4 + NEAR_DISTANCE + 1, 9),
    ]);

    t.is(verdict.status, 'applied');
    t.deepEqual(verdict.near, []);
});

test('judgeIgnores never calls a gap above the range adjacent', t => {
    // A directive sits above the code it silences. Counting the gap above made
    // one note name a thirteen-line block and a one-line `throw` in the same
    // breath, while the advice ("one line short") only applied to the second.
    const [verdict] = judgeIgnores([rangeOf('start-stop', 10, 12)], [gapOf('G1', 8, 9)]);

    t.is(verdict.status, 'applied');
    t.deepEqual(verdict.near, []);
});

test('judgeIgnores prefers `inside` over `near` on the same range', t => {
    const [verdict] = judgeIgnores([rangeOf('start-stop', 5, 8)], [
        gapOf('G1', 6, 6),
        gapOf('G2', 9, 9),
    ]);

    t.is(verdict.status, 'ineffective');
    t.deepEqual(verdict.inside, ['G1']);
    t.deepEqual(verdict.near, ['G2']);
});

test('judgeIgnores with no gaps at all calls everything applied', t => {
    const [verdict] = judgeIgnores([rangeOf('next', 5, 5)], []);

    t.is(verdict.status, 'applied');
});

test('judgeIgnores keeps the range it was given', t => {
    const range = rangeOf('next', 5, 5);
    const [verdict] = judgeIgnores([range], []);

    t.is(verdict.range, range);
});

test('a wrapped `start` is paired, so the header stops calling it undetermined', t => {
    const source = [
        'function f(role) {',        // 1
        '/* c8 ignore start -- why', // 2
        '   it cannot run. */',      // 3
        'return role;',              // 4
        '/* c8 ignore stop */',      // 5
        '}',                         // 6
    ];

    const [range] = readIgnores(source);

    t.is(range.kind, 'start-stop');
    // The comment's own tail line is claimed too: c8 counts comment lines as
    // statements, so `from` is the first line after the opener, whatever it holds.
    t.is(range.from, 3);
    t.is(range.to, 4);
    t.is(range.exact, true);
    t.is(range.startLine, 2);
    t.is(range.endLine, 5);

    t.deepEqual(summarizeIgnores(judgeIgnores([range], [])), {
        total: 1,
        applied: 1,
        ineffective: 0,
        adjacent: 0,
        undetermined: 0,
    });
});

// --- summarizeIgnores ---------------------------------------------------

test('summarizeIgnores counts every status and the total', t => {
    const statuses = /** @type {any} */ ([
        { status: 'applied' },
        { status: 'applied' },
        { status: 'adjacent' },
        { status: 'ineffective' },
        { status: 'undetermined' },
    ]);

    t.deepEqual(summarizeIgnores(statuses), {
        total: 5,
        applied: 2,
        adjacent: 1,
        ineffective: 1,
        undetermined: 1,
    });
});

test('summarizeIgnores on an empty list is all zeros', t => {
    t.deepEqual(summarizeIgnores([]), {
        total: 0,
        applied: 0,
        adjacent: 0,
        ineffective: 0,
        undetermined: 0,
    });
});

test('scanDirectives reads a block directive that closes on a later line', t => {
    const source = [
        '/* c8 ignore start -- the tail is unreachable',
        '   because every role is matched above. */',
        'return 1;',
        '/* c8 ignore stop */',
    ];

    const [start, stop] = scanDirectives(source);

    t.is(start.kind, 'start');
    t.is(start.line, 1);
    t.is(start.count, null);
    t.is(stop.kind, 'stop');
    t.is(stop.line, 4);
});

test('scanDirectives flattens a wrapped directive into one line of text', t => {
    const [directive] = scanDirectives([
        '/* c8 ignore next 2 --',
        '   the branch is unreachable. */',
    ]);

    t.is(directive.text, '/* c8 ignore next 2 -- the branch is unreachable. */');
    t.is(directive.count, 2);
});

test('scanDirectives does not rescan the body of a wrapped comment', t => {
    const source = [
        '/* c8 ignore start',
        '   note: // c8 ignore stop used to sit here',
        '*/',
        'code();',
    ];

    t.deepEqual(scanDirectives(source).map(item => item.kind), ['start']);
});

test('scanDirectives ignores a directive described inside a doc comment', t => {
    // This is the shape in `ignore.js` itself: the closing sequence is spelled
    // out in prose, so the line starts with `*` and is continuation, not code.
    const source = [
        '/**',
        ' * The spelling `/* c8 ignore next */` below is prose.',
        ' */',
        'const a = 1;',
    ];

    t.deepEqual(scanDirectives(source), []);
});

