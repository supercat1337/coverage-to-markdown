// @ts-check

/**
 * `covmap` as a process: what it writes, what it refuses, and the one summary
 * line a script reads.
 *
 * These run the real binary under a throwaway directory rather than importing
 * `run()`, because the guards are about the file system — an existing output, a
 * directory that is not there, two flags naming one path — and a unit test that
 * mocks `existsSync` proves only that the mock works.
 */

import test from 'ava';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../src/covmap/cli.js', import.meta.url));

/**
 * @typedef {{ code: number, stdout: string, stderr: string }} Run
 */

/**
 * Run the CLI and keep the exit code instead of throwing on it.
 * @param {string[]} args
 * @param {string} cwd
 * @returns {Run}
 */
function run(args, cwd) {
    try {
        const stdout = execFileSync(process.execPath, [CLI, ...args], {
            cwd,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        return { code: 0, stdout, stderr: '' };
    } catch (error) {
        const failed = /** @type {any} */ (error);
        return {
            code: typeof failed.status === 'number' ? failed.status : 1,
            stdout: String(failed.stdout ?? ''),
            stderr: String(failed.stderr ?? ''),
        };
    }
}

/**
 * A directory with one source file, one uncovered statement in it, and a
 * matching report **at the default path**.
 *
 * `coverage/coverage-final.json`, not `coverage-final.json`: the CLI looks
 * where `DEFAULT_REPORT` says, and a fixture that writes the file one directory
 * up tests nothing but the "report not found" message. It cost nine false
 * failures, every one of them reported against a different assertion.
 * @param {import('ava').ExecutionContext} t
 * @returns {{ dir: string, report: string, source: string }}
 */
function project(t) {
    const dir = mkdtempSync(join(tmpdir(), 'covmap-'));
    t.teardown(() => rmSync(dir, { recursive: true, force: true }));

    mkdirSync(join(dir, 'src'), { recursive: true });
    mkdirSync(join(dir, 'coverage'), { recursive: true });

    const source = join(dir, 'src', 'k.js');
    writeFileSync(
        source,
        ['function run() {', '  safe();', '  risky();', '}', ''].join('\n'),
        'utf8'
    );

    const report = join(dir, 'coverage', 'coverage-final.json');
    writeFileSync(
        report,
        JSON.stringify({
            [source]: {
                path: source,
                statementMap: {
                    0: { start: { line: 2, column: 2 }, end: { line: 2, column: 10 } },
                    1: { start: { line: 3, column: 2 }, end: { line: 3, column: 13 } },
                },
                s: { 0: 1, 1: 0 },
                fnMap: {
                    0: {
                        name: 'run',
                        decl: { start: { line: 1, column: 0 }, end: { line: 1, column: 15 } },
                        loc: { start: { line: 1, column: 0 }, end: { line: 4, column: 1 } },
                    },
                },
                f: { 0: 1 },
                branchMap: {},
                b: {},
            },
        }),
        'utf8'
    );

    return { dir, report, source };
}

// --- what it writes -----------------------------------------------------

test('covmap: writes an index and says so', t => {
    const { dir } = project(t);

    const result = run([], dir);

    t.is(result.code, 0);
    t.true(result.stdout.includes('covmap: wrote index'));
    t.regex(result.stdout, /gaps:\s+1/);
    t.regex(result.stdout, /scope:\s+1 file\(s\)/);

    const written = readFileSync(join(dir, 'covmap.md'), 'utf8');
    t.true(written.startsWith('# covmap schema 1'));
    t.true(written.includes('## src/k.js · 1 gap'));
});

test('covmap: the gap line carries the address and the owning function', t => {
    const { dir } = project(t);

    run([], dir);

    const written = readFileSync(join(dir, 'covmap.md'), 'utf8');
    const line = written.split('\n').find(text => text.startsWith('- '));

    t.truthy(line);
    t.true(/** @type {string} */ (line).includes('in `run` 1–4'));
    t.true(/** @type {string} */ (line).includes('block 1 stmt'));
});

test('covmap: --no-anchor drops the column and says so in the header', t => {
    const { dir } = project(t);

    const result = run(['--no-anchor'], dir);

    t.is(result.code, 0);

    const written = readFileSync(join(dir, 'covmap.md'), 'utf8');
    t.false(written.includes('anchor `'));
    t.true(written.split('\n')[0].endsWith('one gap per line'));
});

test('covmap: --source narrows the run to one file', t => {
    const { dir } = project(t);

    const result = run(['-s', 'src/k.js'], dir);

    t.is(result.code, 0);
    t.regex(result.stdout, /scope:\s+1 file\(s\)/);
    t.true(readFileSync(join(dir, 'covmap.md'), 'utf8').includes('## src/k.js'));
});

// --- what it refuses ----------------------------------------------------

test('covmap: an existing output is left alone without --force', t => {
    const { dir } = project(t);
    writeFileSync(join(dir, 'covmap.md'), 'hand-written\n', 'utf8');

    const result = run([], dir);

    t.is(result.code, 1);
    t.true(result.stderr.includes('already exists'));
    t.true(result.stderr.includes('--force'));
    // The file the user wrote by hand is still theirs.
    t.is(readFileSync(join(dir, 'covmap.md'), 'utf8'), 'hand-written\n');
});

test('covmap: --force overwrites on purpose', t => {
    const { dir } = project(t);
    writeFileSync(join(dir, 'covmap.md'), 'stale\n', 'utf8');

    const result = run(['--force'], dir);

    t.is(result.code, 0);
    t.true(readFileSync(join(dir, 'covmap.md'), 'utf8').includes('# covmap schema 1'));
});

test('covmap: an output directory that does not exist is named, not an ENOENT', t => {
    const { dir } = project(t);

    const result = run(['-o', 'nowhere/covmap.md'], dir);

    t.is(result.code, 1);
    t.true(result.stderr.includes('Output directory does not exist'));
});

test('covmap: the output may not be the report', t => {
    const { dir } = project(t);

    // The real collision: the default report path, named as the output. With
    // the fixture writing the report one directory up this compared two
    // different files and could never collide.
    const result = run(['-o', 'coverage/coverage-final.json', '--force'], dir);

    t.is(result.code, 1);
    t.true(result.stderr.includes('must differ from the coverage report path'));
});

test('covmap: the default report path is where the tool looks', t => {
    const { dir } = project(t);

    // Guards nothing. It pins the constant: `DEFAULT_REPORT` and the fixture
    // must agree, and a mismatch is silent — every other test in this file then
    // fails on an assertion about something else.
    const result = run([], dir);

    t.is(result.code, 0);
    t.true(readFileSync(join(dir, 'covmap.md'), 'utf8').includes('## src/k.js'));
});

test('covmap: a missing report is a sentence about the flag, not a stack', t => {
    const { dir } = project(t);

    const result = run(['-i', 'nope.json'], dir);

    t.is(result.code, 1);
    t.true(result.stderr.includes('Coverage report not found'));
    t.false(result.stderr.includes('at Object'));
});

test('covmap: --max-anchor below the floor is refused with the flag named', t => {
    const { dir } = project(t);

    const result = run(['--max-anchor', '3'], dir);

    t.is(result.code, 1);
    t.true(result.stderr.includes('--max-anchor'));
    t.true(result.stderr.includes('at least 8'));
});

test('covmap: a positional report and --input at once is refused', t => {
    const { dir, report } = project(t);

    const result = run([report, '-i', report], dir);

    t.is(result.code, 1);
    t.true(result.stderr.includes('not both'));
});

// --- paths that had no test when the report was taken --------------------

test('covmap: --help prints usage and writes no file', t => {
    const { dir } = project(t);

    const result = run(['--help'], dir);

    t.is(result.code, 0);
    t.regex(result.stdout, /--output/);
    t.false(existsSync(join(dir, 'covmap.md')));
});

test('covmap: --version prints a version and writes no file', t => {
    const { dir } = project(t);

    const result = run(['--version'], dir);

    t.is(result.code, 0);
    t.regex(result.stdout, /\d+\.\d+\.\d+/);
    t.false(existsSync(join(dir, 'covmap.md')));
});

test('covmap: --quiet writes the file and prints nothing', t => {
    const { dir } = project(t);

    const result = run(['--quiet'], dir);

    t.is(result.code, 0);
    t.is(result.stdout, '');
    t.true(existsSync(join(dir, 'covmap.md')));
});

test('covmap: two positional reports are refused', t => {
    const { dir, report } = project(t);

    const result = run([report, report], dir);

    t.is(result.code, 1);
    t.not(result.stderr, '');
});

test('covmap: a report path that is a directory is named', t => {
    const { dir } = project(t);

    // `existsSync` passes, `isFile()` does not — the one case the existence
    // check cannot catch, and the reason both checks exist.
    const result = run(['-i', 'coverage'], dir);

    t.is(result.code, 1);
    t.regex(result.stderr, /regular file/);
});

test('covmap: an unknown --sort value is refused with the flag named', t => {
    const { dir } = project(t);

    const result = run(['--sort', 'nonsense'], dir);

    t.is(result.code, 1);
    t.true(result.stderr.includes('--sort'));
});

test('covmap: a missing --baseline file is named', t => {
    const { dir } = project(t);

    const result = run(['--baseline', 'gone.json'], dir);

    t.is(result.code, 1);
    t.regex(result.stderr, /baseline/i);
});

test('covmap: --no-git reports the tree as clean', t => {
    const { dir } = project(t);

    const result = run(['--no-git'], dir);

    t.is(result.code, 0);
    t.true(readFileSync(join(dir, 'covmap.md'), 'utf8').includes('clean'));
});

test('covmap: a missing --annotations file is tolerated', t => {
    const { dir } = project(t);

    const result = run(['--annotations', 'gone.json'], dir);

    // The same contract as `covgaps`, pinned there by
    // `tests/cli/compare.test.js`. A CI script passes the flag unconditionally
    // and a fresh checkout has no decisions file, so an absent file is a state
    // the document describes (`known 0`), not a refusal.
    //
    // `--baseline` is the opposite case and has its own test above: naming a
    // baseline is asking for a comparison, and its absence means the comparison
    // cannot happen at all.
    t.is(result.code, 0);
    t.true(existsSync(join(dir, 'covmap.md')));
    t.false(result.stderr.includes('error'));
});