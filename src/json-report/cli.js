#!/usr/bin/env node
// @ts-check

/**
 * `coverage-json-to-markdown` — the command-line front end.
 *
 * One `try` around everything, one error prefix on stderr, no stack frames: a
 * refusal is a sentence about the flags, and the user asked for a document, not
 * for a trace through the analyser.
 */

import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import {
    CLI_OPTIONS,
    DEFAULT_ANNOTATIONS,
    DEFAULT_CONTEXT,
    DEFAULT_MAX_LINES,
    DEFAULT_OUTPUT,
    DEFAULT_REPORT,
    parseContextOption,
    parseHighlightOption,
    parseMaxLinesOption,
    parsePathOption,
    parseSortOption,
} from './args.js';
import { emptyAnnotations, readAnnotations } from './annotations.js';
import { diffAgainst, readBaseline } from './diff.js';
import { buildFileReport, labelGaps, selectFiles, sortFiles, sumTotals } from './files.js';
import { code, toDisplayPath } from './format.js';
import { checkFreshness } from './freshness.js';
import { readReport } from './istanbul.js';
import { buildModel, SCHEMA_VERSION, writeModel } from './jsonout.js';
import { readProvenance } from './provenance.js';
import { buildReport } from './report.js';

const COMMAND = 'coverage-json-to-markdown';

const VERSION = JSON.parse(
    readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
).version;

const USAGE = [
    COMMAND + ' — list uncovered lines, branches and functions',
    '',
    'Usage:',
    '  ' + COMMAND + ' [coverage/coverage-final.json] [options]',
    '',
    'Options:',
    '  -i, --input <path>          Coverage report. Default: ' + DEFAULT_REPORT,
    '  -s, --source <path>         Only this file, or the single file this suffix names',
    '  -o, --output <path>         Document to write. Default: ' + DEFAULT_OUTPUT,
    '      --json <path>           Write the same gaps as JSON (schema ' + SCHEMA_VERSION + ')',
    '      --baseline <path>       Compare with a model written by --json earlier',
    '      --write-baseline <path> Write this model out for the next comparison',
    '      --annotations <path>    Recorded decisions. Default: ' + DEFAULT_ANNOTATIONS,
    '  -c, --context <n>           Context lines without a function. Default: ' + DEFAULT_CONTEXT,
    '      --max-lines <n>         Snippet cap. Default: ' + DEFAULT_MAX_LINES,
    '      --sort <mode>           alpha (default), gaps, percent',
    '  -t, --title <text>          Document title',
    '      --highlight <mode>      comment (default), gutter, none',
    '      --absolute-path         Print absolute paths',
    '      --no-git                Skip the revision and the dirty list',
    '      --no-timestamp          Skip the generation time',
    '  -f, --force                 Overwrite existing output files',
    '  -q, --quiet                 Print nothing on success',
    '  -h, --help                  Print this text',
    '  -v, --version               Print the version',
    '',
    'All arguments must be named. The report may also be given positionally,',
    'but not together with --input.',
].join('\n');

/**
 * `parseArgs` config built from the flag table.
 *
 * The `no-` entries are declared here on purpose. `parseArgs` does not derive
 * them: `--no-git` is an unknown option unless `no-git` is a declared key, and
 * relying on `allowNegative` would make the flag work on some Node versions and
 * not others. The cost is that the negation is read twice — once as
 * `no-git === true`, once as `git === false` — which the reader below handles.
 * @returns {Record<string, { type: 'string' | 'boolean', short?: string }>}
 */
function parserOptions() {
    /** @type {Record<string, { type: 'string' | 'boolean', short?: string }>} */
    const options = {};

    for (const [name, spec] of Object.entries(CLI_OPTIONS)) {
        const typed = /** @type {{ type: 'string' | 'boolean', short?: string }} */ (spec);
        options[name] =
            typed.short === undefined
                ? { type: typed.type }
                : { type: typed.type, short: typed.short };
    }

    return options;
}

/**
 * `2 block(s)`, `1 branch`.
 *
 * The parenthetical plural is the shape the summary line has always used and
 * scripts grep for; the singular drops it because `1 block(s)` reads as a
 * template that was never filled in.
 * @param {number} count
 * @param {string} one
 * @param {string} many
 * @returns {string}
 */
function counted(count, one, many) {
    return count + ' ' + (count === 1 ? one : many);
}

/**
 * The `gaps:` line of the success summary.
 *
 * Counts gaps only. Never-called functions are reportable items and they are in
 * the document's `Gaps:` line, but this line is what a shell script greps to
 * decide whether the run produced work, and a function with no uncovered
 * statement in its body is not work — it is a note.
 * @param {import('./types.js').FileReport[]} files
 * @returns {string}
 */
function gapsSummary(files) {
    let blocks = 0;
    let branches = 0;

    for (const file of files) {
        for (const gap of file.gaps) {
            if (gap.kind === 'block') {
                blocks += 1;
            } else {
                branches += 1;
            }
        }
    }

    return (
        blocks +
        branches +
        ' (' +
        counted(blocks, 'block', 'block(s)') +
        ', ' +
        counted(branches, 'branch', 'branch(es)') +
        ')'
    );
}

const LABEL_WIDTH = 8;

/**
 * One aligned line of the summary block.
 *
 * `padEnd` pads only *up to* the width, so a label one character longer — and
 * `baseline:` is exactly that — comes back unchanged and runs straight into
 * its value. The explicit separator is not style: without it the line reads as
 * `baseline:/abs/path`, which looks like a scheme rather than a field.
 * @param {string} label Already includes the colon.
 * @param {string} value
 * @returns {string}
 */
function summaryLine(label, value) {
    const padded = label.length >= LABEL_WIDTH ? label + ' ' : label.padEnd(LABEL_WIDTH);
    return '  ' + padded + value;
}

/**
 * Refuse to write over a file the user did not ask to replace.
 * @param {string} path
 * @param {string} message
 * @param {boolean} force
 * @returns {void}
 */
function guardExisting(path, message, force) {
    if (existsSync(path) && !force) {
        throw new Error(message + ' Pass --force to overwrite it.');
    }
}

/**
 * Refuse an output path whose directory does not exist: `writeFileSync` would
 * throw `ENOENT`, which reads like a missing report rather than a missing
 * folder.
 *
 * The message is per flag and starts with the flag for the two optional
 * outputs: with three paths in play, `Output directory does not exist: no/such`
 * leaves the reader guessing which one produced it.
 * @param {string} path
 * @param {string} message
 * @returns {void}
 */
function guardDirectory(path, message) {
    const directory = dirname(path);
    if (!existsSync(directory) || !statSync(directory).isDirectory()) {
        throw new Error(message + ': ' + directory);
    }
}

/**
 * @param {import('./types.js').CoverageReport} report
 * @param {string[]} paths
 * @param {boolean} absolutePath
 * @returns {import('./types.js').FileReport[]}
 */
function readFiles(report, paths, absolutePath) {
    return paths.map(path => buildFileReport(path, report[path], absolutePath));
}

/**
 * @param {string[]} argv
 * @returns {void}
 */
function run(argv) {
    const parsed = parseArgs({ args: argv, options: parserOptions(), allowPositionals: true });
    const values = parsed.values;
    const positionals = parsed.positionals;

    if (values.help === true) {
        process.stdout.write(USAGE + '\n');
        return;
    }
    if (values.version === true) {
        process.stdout.write(VERSION + '\n');
        return;
    }

    if (positionals.length > 1) {
        throw new Error(
            'Expected at most one positional argument, got ' +
                positionals.length +
                '. Pass the report once.'
        );
    }
    if (positionals.length === 1 && values.input !== undefined) {
        throw new Error('Pass either a positional report path or --input, not both.');
    }

    const reportArg = positionals.length === 1 ? positionals[0] : values.input;
    const reportPath =
        reportArg === undefined ? DEFAULT_REPORT : parsePathOption(String(reportArg), '--input');

    if (!existsSync(reportPath)) {
        throw new Error(
            'Coverage report not found: ' + reportPath + '. Generate one with --reporter=json.'
        );
    }
    if (!statSync(reportPath).isFile()) {
        throw new Error('Coverage report is not a regular file: ' + reportPath);
    }

    const outputPath =
        values.output === undefined
            ? DEFAULT_OUTPUT
            : parsePathOption(String(values.output), '--output');
    const jsonPath =
        values.json === undefined ? null : parsePathOption(String(values.json), '--json');
    const baselinePath =
        values.baseline === undefined
            ? null
            : parsePathOption(String(values.baseline), '--baseline');
    const writeBaselinePath =
        values['write-baseline'] === undefined
            ? null
            : parsePathOption(String(values['write-baseline']), '--write-baseline');

    // --- guards, all of them before anything is read or written ---------
    if (resolve(outputPath) === resolve(reportPath)) {
        throw new Error('--output must differ from the coverage report path.');
    }
    if (jsonPath !== null && resolve(jsonPath) === resolve(outputPath)) {
        throw new Error('--json must point at a path different from --output.');
    }
    if (
        writeBaselinePath !== null &&
        jsonPath !== null &&
        resolve(writeBaselinePath) === resolve(jsonPath)
    ) {
        throw new Error('--write-baseline must differ from --json; one path, one file.');
    }
    if (writeBaselinePath !== null && resolve(writeBaselinePath) === resolve(outputPath)) {
        throw new Error('--write-baseline must point at a path different from --output.');
    }
    if (jsonPath !== null && resolve(jsonPath) === resolve(reportPath)) {
        throw new Error('--json must differ from the coverage report path.');
    }
    if (writeBaselinePath !== null && resolve(writeBaselinePath) === resolve(reportPath)) {
        throw new Error('--write-baseline must differ from the coverage report path.');
    }

    guardExisting(
        outputPath,
        'Output file already exists: ' + outputPath + '.',
        values.force === true
    );
    guardDirectory(outputPath, 'Output directory does not exist');

    if (jsonPath !== null) {
        guardExisting(
            jsonPath,
            'JSON file already exists: ' + jsonPath + '.',
            values.force === true
        );
        guardDirectory(jsonPath, '--json directory does not exist');
    }
    if (writeBaselinePath !== null) {
        guardExisting(
            writeBaselinePath,
            'Baseline file already exists: ' + writeBaselinePath + '.',
            values.force === true
        );
        guardDirectory(writeBaselinePath, '--write-baseline directory does not exist');
    }

    // --- options that only affect rendering -----------------------------
    const contextLines =
        values.context === undefined ? DEFAULT_CONTEXT : parseContextOption(String(values.context));
    const maxLines =
        values['max-lines'] === undefined
            ? DEFAULT_MAX_LINES
            : parseMaxLinesOption(String(values['max-lines']));
    const sortMode =
        values.sort === undefined
            ? /** @type {const} */ ('alpha')
            : parseSortOption(String(values.sort));
    const highlight =
        values.highlight === undefined
            ? /** @type {const} */ ('comment')
            : parseHighlightOption(String(values.highlight));
    const title =
        values.title === undefined
            ? 'Coverage gaps'
            : String(values.title)
                  .replace(/[\r\n]+/g, ' ')
                  .trim() || 'Coverage gaps';
    const absolutePath = values['absolute-path'] === true;

    // Read from both spellings. `--no-git` lands in `values['no-git']` because
    // that key is declared, and `git: false` would be what a future
    // `allowNegative` produced; a reader that honours both cannot be broken by
    // a Node upgrade in either direction.
    const git = values['no-git'] === true ? false : values.git !== false;
    const timestamp = values['no-timestamp'] === true ? false : values.timestamp !== false;
    const quiet = values.quiet === true;

    // --- read -----------------------------------------------------------
    const report = readReport(reportPath);

    const annotationsPath =
        values.annotations === undefined
            ? DEFAULT_ANNOTATIONS
            : parsePathOption(String(values.annotations), '--annotations');

    // An absent annotations file is not an error, and `--annotations` may name
    // one that is not there. A CI script passes the flag unconditionally, and a
    // fresh checkout has no decisions file; `emptyAnnotations()` is the intended
    // outcome. Pinned by `tests/cli/compare.test.js`.
    //
    // `--baseline` deliberately differs: naming a baseline is asking for a
    // comparison, and its absence means the comparison silently does not happen.
    // Annotations are advisory data on top of the analysis, so their absence is
    // a state the document can describe — a missing baseline is a request
    // that cannot be honoured.
    const annotations = existsSync(annotationsPath)
        ? readAnnotations(annotationsPath)
        : emptyAnnotations();

    const sourceFilter = values.source === undefined ? undefined : String(values.source);

    const selectedPaths = selectFiles(report, sourceFilter);
    const files = sortFiles(readFiles(report, selectedPaths, absolutePath), sortMode);

    const totals = sumTotals(files);
    const { labeled, unused } = labelGaps(files, annotations);

    const baseline = baselinePath === null ? null : readBaseline(baselinePath);
    const diff = baseline === null ? null : diffAgainst(labeled, files, baseline);

    const provenance = readProvenance(git, timestamp);
    const freshness = checkFreshness(reportPath, files);

    const scopeText =
        sourceFilter === undefined
            ? 'all files · ' + counted(files.length, 'file', 'files')
            : code(sourceFilter) + ' · 1 file';

    // --- build ----------------------------------------------------------
    //
    // `resolve()`, not the raw argument: with `--absolute-path` the document
    // claims absolute paths, and `Report: coverage/coverage-final.json` would
    // then be the one place where it does not. Without the flag `toDisplayPath`
    // turns the same absolute path back into a `cwd`-relative one, so both
    // branches start from the same string.
    const displayReport = absolutePath ? resolve(reportPath) : toDisplayPath(reportPath);

    const markdown = buildReport({
        title,
        reportDisplay: displayReport,
        scopeText,
        files,
        labeled,
        totals,
        contextLines,
        maxLines,
        highlight,
        provenance,
        freshness,
        diff,
        unusedAnnotations: unused,
    });

    const model = buildModel({
        report: displayReport,
        scope: scopeText,
        provenance,
        totals,
        files,
        labeled,
        diff,
        unusedAnnotations: unused,
        annotationsPath: existsSync(annotationsPath) ? annotationsPath : null,
    });

    // --- write ----------------------------------------------------------
    writeFileSync(outputPath, markdown, 'utf8');
    if (jsonPath !== null) {
        writeModel(model, jsonPath);
    }
    if (writeBaselinePath !== null) {
        writeModel(model, writeBaselinePath);
    }

    if (quiet) {
        return;
    }

    // Every path in the summary is absolute, though the flags were not.
    // The block is written to a CI log and read from somewhere else — next to a
    // failed job, in a chat, in a ticket — and `gaps.json` there names a file in
    // whatever directory the reader happens to be in. The document keeps
    // relative paths, because it travels with the repository; the summary does
    // not, because it travels without it.
    process.stdout.write(
        [
            COMMAND + ': wrote report',
            summaryLine('input:', resolve(reportPath)),
            summaryLine('output:', resolve(outputPath)),
            summaryLine('scope:', files.length + ' of ' + selectedPaths.length + ' file(s)'),
            summaryLine('gaps:', gapsSummary(files)),
            ...(jsonPath === null ? [] : [summaryLine('json:', resolve(jsonPath))]),
            ...(writeBaselinePath === null
                ? []
                : [summaryLine('baseline:', resolve(writeBaselinePath))]),
        ].join('\n') + '\n'
    );

    // The diff is the one result a caller cannot see in the file without
    // reading it, and in CI it is the only number that matters.
    if (diff !== null) {
        process.stdout.write(
            summaryLine(
                'since:',
                diff.closed.length +
                    ' closed · ' +
                    diff.new.length +
                    ' new · ' +
                    diff.open +
                    ' open'
            ) + '\n'
        );
    }
}

try {
    run(process.argv.slice(2));
} catch (error) {
    // c8 ignore next -- run() throws Error objects; String() is the guard for a
    // dependency throwing something else, which no test can provoke.
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(COMMAND + ': error: ' + message + '\n');
    process.exitCode = 1;
}
