// @ts-check

/**
 * The flags that turn one run into a comparison with another: `--baseline`,
 * `--write-baseline`, `--annotations`.
 *
 * All three are paths that may point at a file which does not exist yet, so all
 * three are also a question about absence: `--write-baseline` creates the file,
 * `--baseline` requires it, `--annotations` tolerates its absence. The tests
 * follow that order.
 *
 * `covgaps.test.js` covers the surface and the refusals. This file covers the
 * round trip, because that is the only way to see the one invariant the design
 * rests on: the model written by one run is byte-for-byte the model the next
 * one reads.
 */

import test from 'ava';
import { cpSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { FIXTURES, runCli, tmpDir, writeFile } from '../_helpers.js';

const COMMAND = 'coverage-json-to-markdown';
const REPORT = 'coverage/coverage-final.json';

/**
 * The checked-in demo project, copied into a fresh temporary directory.
 * @param {import('ava').ExecutionContext} t
 * @returns {string}
 */
function demo(t) {
    const dir = tmpDir(t);
    cpSync(join(FIXTURES, 'demo'), dir, { recursive: true });
    return dir;
}

/**
 * A model one run wrote, for the tests that need a hash or a count out of it.
 * @param {string} dir
 * @param {string} name
 * @returns {any}
 */
function modelAt(dir, name) {
    return JSON.parse(readFileSync(join(dir, name), 'utf8'));
}

// --- writing a baseline -------------------------------------------------

test(`${COMMAND}: --write-baseline writes a model beside --json`, async t => {
    // Both flags at once, pointing at different files: this is the only shape
    // that exercises the guard between them without tripping it.
    const dir = demo(t);

    const result = await runCli(
        'covgaps',
        [REPORT, '--write-baseline', 'next.json', '--json', 'gaps.json'],
        dir
    );

    t.is(result.code, 0);
    t.is(result.stderr, '');
    t.true(result.stdout.includes('  json:   ' + join(dir, 'gaps.json')));
    t.true(result.stdout.includes('  baseline: ' + join(dir, 'next.json')));
    t.true(existsSync(join(dir, 'next.json')));

    const model = modelAt(dir, 'next.json');
    t.is(model.schema, 2);
    t.is(model.files[0].gaps.length, 4);
    t.is(model.files[0].gaps[0].label, 'G1');

    // The same model object goes to both paths, so the bytes must match. If
    // they ever diverge, the baseline a later run reads is not the document
    // this run printed, and every delta is suspect.
    t.is(
        readFileSync(join(dir, 'next.json'), 'utf8'),
        readFileSync(join(dir, 'gaps.json'), 'utf8')
    );

    // No baseline was read, so there is nothing to compare: printing
    // `0 closed · 0 new · 5 open` would claim a comparison happened.
    t.false(readFileSync(join(dir, 'cov.md'), 'utf8').includes('Since last:'));
});

test(`${COMMAND}: --write-baseline equal to --json is refused`, async t => {
    const dir = demo(t);

    const result = await runCli(
        'covgaps',
        [REPORT, '--write-baseline', 'same.json', '--json', 'same.json'],
        dir
    );

    t.is(result.code, 1);
    t.regex(result.stderr, /--write-baseline must differ from --json; one path, one file\./);
    t.false(result.stderr.includes('    at '), 'no stack frames on stderr');

    // Every guard runs before anything is read or written, so the refusal
    // leaves no half-written output behind.
    t.false(existsSync(join(dir, 'same.json')));
    t.false(existsSync(join(dir, 'cov.md')));
});

test(`${COMMAND}: an existing --write-baseline file needs --force`, async t => {
    const dir = demo(t);
    writeFile(dir, 'next.json', '{"keep":true}');

    const result = await runCli('covgaps', [REPORT, '--write-baseline', 'next.json'], dir);

    t.is(result.code, 1);
    t.regex(result.stderr, /Baseline file already exists[\s\S]*Pass --force to overwrite it\./);
    t.is(readFileSync(join(dir, 'next.json'), 'utf8'), '{"keep":true}');
});

// --- reading one ---------------------------------------------------------

test(`${COMMAND}: --baseline compares and --write-baseline refreshes in one run`, async t => {
    // The CI shape: compare with yesterday, then write today's baseline from
    // the same analysis. One analysis, two files, and the numbers agree
    // because they come from one `diffAgainst` call.
    const dir = demo(t);
    await runCli('covgaps', [REPORT, '--json', 'old.json', '-q'], dir);

    const result = await runCli(
        'covgaps',
        [REPORT, '--baseline', 'old.json', '--write-baseline', 'new.json', '--force'],
        dir
    );

    t.is(result.code, 0);
    t.is(result.stderr, '');
    t.true(result.stdout.includes('  baseline: ' + join(dir, 'new.json')));
    t.regex(result.stdout, /since:\s+0 closed · 0 new · 5 open/);
    t.true(existsSync(join(dir, 'new.json')));

    // Four gaps plus one never-called function: five reportable items that
    // were in the baseline and are still here.
    t.true(readFileSync(join(dir, 'cov.md'), 'utf8').includes('Since last: 0 closed · 0 new · 5 open'));
});

test(`${COMMAND}: a closed gap shows up as closed`, async t => {
    // Written by hand rather than by an earlier run, so the delta is not
    // trivially zero: this baseline knows a gap the report no longer has.
    const dir = demo(t);
    await runCli('covgaps', [REPORT, '--json', 'gaps.json', '-q'], dir);

    const model = modelAt(dir, 'gaps.json');
    const baseline = JSON.parse(JSON.stringify(model));
    baseline.files[0].gaps.push({
        label: 'G99',
        kind: 'block',
        startLine: 99,
        endLine: 99,
        statements: 1,
        hash: 'deadbeefdeadbeef',
    });
    writeFile(dir, 'old.json', JSON.stringify(baseline));

    const result = await runCli(
        'covgaps',
        [REPORT, '--baseline', 'old.json', '--force'],
        dir
    );

    t.is(result.code, 0);
    t.regex(result.stdout, /since:\s+1 closed · 0 new · 5 open/);
    t.true(readFileSync(join(dir, 'cov.md'), 'utf8').includes('1 closed'));
});

// --- annotations ---------------------------------------------------------

test(`${COMMAND}: --annotations records a decision in both outputs`, async t => {
    // The hash has to come out of a real model: it is computed from the gap's
    // code and its enclosing function, so a hand-written one would claim
    // nothing and the test would pass while proving the opposite.
    const dir = demo(t);
    await runCli('covgaps', [REPORT, '--json', 'gaps.json', '-q'], dir);

    const first = modelAt(dir, 'gaps.json').files[0].gaps[0];
    t.is(typeof first.hash, 'string', 'a gap in the model carries its stable hash');

    writeFile(
        dir,
        '.coverage-gaps.json',
        JSON.stringify({
            version: 1,
            accepted: [{ hash: first.hash.slice(0, 8), reason: 'defensive' }],
        })
    );

    const result = await runCli(
        'covgaps',
        [REPORT, '--annotations', '.coverage-gaps.json', '--json', 'gaps.json', '--force'],
        dir
    );

    t.is(result.code, 0);
    t.is(result.stderr, '');

    const md = readFileSync(join(dir, 'cov.md'), 'utf8');
    t.true(md.includes('Accepted: 1 known-intentional · 3 actionable'));
    t.true(md.includes('known: defensive'));

    const annotated = modelAt(dir, 'gaps.json');
    t.is(annotated.annotations.path, '.coverage-gaps.json');
    // The entry claimed a gap, so it is not stale. One unused entry would mean
    // the decision had silently stopped applying.
    t.deepEqual(annotated.annotations.unused, []);

    const claimed = annotated.files[0].gaps.find(gap => gap.label === first.label);
    t.deepEqual(claimed.known, { reason: 'defensive', action: 'accept' });
});

test(`${COMMAND}: a missing annotation file is not an error`, async t => {
    // A file the tool looks for and does not find is the normal first run.
    // Reporting it as a refusal would make the flag unusable until the file
    // already exists, which is backwards.
    const dir = demo(t);

    const result = await runCli(
        'covgaps',
        [REPORT, '--annotations', 'no/such.json', '--json', 'gaps.json'],
        dir
    );

    t.is(result.code, 0);
    t.is(result.stderr, '');
    t.false(readFileSync(join(dir, 'cov.md'), 'utf8').includes('Accepted:'));
    t.false(Object.hasOwn(modelAt(dir, 'gaps.json'), 'annotations'));
});

// --- an empty path -------------------------------------------------------

for (const flag of ['--baseline', '--write-baseline', '--annotations']) {
    test(`${COMMAND}: refuses an empty ${flag}`, async t => {
        // `''` is not `undefined`, so the option is parsed and the path is
        // rejected there. Without the check it would reach `resolve()` and
        // become the working directory, which exists.
        const dir = demo(t);
        const result = await runCli('covgaps', [REPORT, flag, ''], dir);

        t.is(result.code, 1);
        t.regex(result.stderr, new RegExp('Invalid ' + flag + ' value: the path is empty\\.'));
    });
}

// --- the title -----------------------------------------------------------

test(`${COMMAND}: --title folds a line break into a space`, async t => {
    // A one-line `# heading` is the only shape the rest of the document can
    // follow; a newline in the title breaks the header block silently.
    const dir = demo(t);

    await runCli('covgaps', [REPORT, '-t', 'Coverage\r\nfor the demo'], dir);

    t.true(readFileSync(join(dir, 'cov.md'), 'utf8').startsWith('# Coverage for the demo\n'));
});

test(`${COMMAND}: a --title of spaces falls back to the default`, async t => {
    const dir = demo(t);

    await runCli('covgaps', [REPORT, '-t', '   '], dir);

    t.true(readFileSync(join(dir, 'cov.md'), 'utf8').startsWith('# Coverage gaps\n'));
});