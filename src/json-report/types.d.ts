/**
 * Every shape the two renderers share.
 *
 * This file is `.d.ts` and not `.js` on purpose: the types must disappear from
 * the runtime entirely, and a `.js` file with only comments would ship. It sits
 * next to the modules that agree on these shapes, so a change here is a change
 * to the contract between `istanbul.js`, `files.js` and the two renderers.
 */

/** Inclusive span in istanbul's own shape: 1-based lines, 0-based columns. */
export interface Location {
    start: { line: number; column: number };
    end: { line: number; column: number };
}

/** One function span as read from `fnMap`. */
export interface FunctionSpan {
    name: string;
    startLine: number;
    endLine: number;
    declLine: number;
}

/** A function whose call counter is zero. */
export interface UncoveredFunction {
    name: string;
    line: number | null;
}

/** One counter pair. */
export interface Metric {
    covered: number;
    total: number;
}

/** The three counters of a file, or of the run. */
export interface Totals {
    statements: Metric;
    branches: Metric;
    functions: Metric;
}

/**
 * One branch, exactly as `branchMap` writes it.
 *
 * `locations` is the arm list; the analyser turns it into arms and decides
 * which of them never ran. `column` is not written by istanbul itself — some
 * reporters add it — so it is optional and may be absent.
 */
export interface BranchEntry {
    type: string;
    line: number;
    column?: number | null;
    loc?: SourceLocation | null;
    locations?: SourceLocation[];
}

/**
 * One arm of a branch, reduced to what the bullet needs.
 *
 * Deliberately not the same shape as `BranchEntry`: that is the raw
 * `branchMap` record with `locations`, this is one element of the `arms` array
 * this tool builds out of it. Two shapes because there are two ends — the
 * analyser reads one and writes the other — and typing both as one is what
 * broke `istanbul.js` before.
 */
export interface BranchArm {
    /** 1-based position in the arm list. */
    arm: number;
    /** Null when istanbul wrote no location for this arm. */
    line: number | null;
    column: number | null;
    endLine: number | null;
    endColumn: number | null;
    hits: number;
}

/** Uncovered consecutive statements. */
export interface BlockGap {
    kind: 'block';
    start: number;
    end: number;
    statements: number;
    /**
     * True when every line of the block is closing punctuation.
     *
     * Description only: set after the analysis, never read by it, and never
     * counted. It turns "you forgot a path" into "the brace v8 counts as its
     * own statement" — the difference between a test that can move the number
     * and one that cannot.
     */
    synthetic?: boolean;
}

/** A branch with at least one arm that never ran. */
export interface BranchGap {
    kind: 'branch';
    type: string;
    line: number;
    column: number | null;
    arms: BranchArm[];
    /** 1-based arm numbers, in order. */
    missingArms: number[];
}

/** Anything the document reports as a gap. */
export type Gap = BlockGap | BranchGap;

/**
 * One file's entry in `coverage-final.json`, typed as far as this tool reads
 * it.
 *
 * Six maps: three counters and the three metadata maps that say where the
 * counted thing sits. The index signature stays, so a key from a newer istanbul
 * or a plugin is carried rather than rejected.
 *
 * `statementMap`, `fnMap` and `branchMap` hold the **raw** istanbul shapes, not
 * the reduced ones this tool builds. `istanbul.js` is their only reader and it
 * converts them immediately; typing them as the reduced shape was what produced
 * nineteen errors in that file.
 */
export interface CoverageEntry {
    path?: string;
    statementMap?: Record<string, StatementEntry>;
    s?: Record<string, number>;
    fnMap?: Record<string, FunctionEntry>;
    f?: Record<string, number>;
    branchMap?: Record<string, BranchEntry>;
    b?: Record<string, number[]>;
    [key: string]: unknown;
}

/** The whole report: file path to entry. */
export type CoverageReport = Record<string, CoverageEntry>;

/** What `analyzeFile` returns. */
export interface Analysis {
    totals: Totals;
    gaps: Gap[];
    /**
     * Per-line notes for the snippet, joined with ` · ` in the margin.
     *
     * `UNCOVERED`, `BRANCH`, and — after `buildFileReport` — `ignored` or
     * `ignored (inferred)`. A line can hold several; a line with none is not a
     * gap and is absent from the map.
     */
    reasons: Map<number, string[]>;
    uncoveredFunctions: UncoveredFunction[];
    functions: FunctionSpan[];
    /**
     * Arms in `totals.branches` that produced no gap, because the `branchMap`
     * entry named no line. Counted in `analyzeFile` — the only place that can
     * tell this apart from an arm absorbed by an uncovered block.
     */
    orphanArms: number;
}

/** One file, ready to render. */
export interface FileReport {
    path: string;
    displayPath: string;
    sourceLines: string[] | null;
    sha256: string | null;
    mtimeMs: number | null;
    /** Lines covered by a `BlockGap`, for the "no second snippet" rule. */
    blockLines: Set<number>;
    droppedArms: number;
    orphanArms: number;
    totals: Totals;
    gaps: Gap[];
    reasons: Map<number, string[]>;
    ignores: IgnoreRange[];
    ignoreStatuses: IgnoreStatus[];
    uncoveredFunctions: UncoveredFunction[];
    functions: FunctionSpan[];
}

/** The decision a human recorded about a gap. */
export interface KnownDecision {
    reason: string;
    /** `accept` — the gap is deliberate; `test` — understood, still owed a test. */
    action: 'accept' | 'test';
    /** What claimed this gap: a glob, or `hash <prefix>`. */
    source: string;
}

/** A gap with its per-run label and no stable identity yet. */
export interface RawLabeledGap {
    label: string;
    file: FileReport;
    gap: Gap;
}

/** A gap with a label and, once decorated, a stable identity. */
export interface LabeledGap extends RawLabeledGap {
    /** `engine.js#emitStarted:catch` — file, owner and role, no line number. */
    slug?: string;
    /** Eight hex digits, unique within a run. */
    hash?: string;
}

/** A gap with its identity and, possibly, a recorded decision. */
export interface AnnotatedGap extends LabeledGap {
    known?: KnownDecision;
}

/** One compiled annotation, before it is matched against a gap. */
export interface AnnotationEntry {
    /** The glob, compiled once; matched against the slug. */
    regex: RegExp | null;
    /** Hash prefix, matched against the id. */
    hash: string | null;
    reason: string;
    action: 'accept' | 'test';
    source: string;
}

/** The annotation file after validation. */
export interface AnnotationFile {
    version: number;
    entries: AnnotationEntry[];
}

/** What `applyAnnotations` reports about the file as a whole. */
export interface AnnotationSummary {
    accepted: number;
    actionable: number;
    owed: number;
}

/** The window a region prints, and what it had to cut. */
export interface RegionWindow {
    from: number;
    to: number;
    before: { start: number; end: number } | null;
    after: { start: number; end: number } | null;
    /** The span short enough to be the window; null when there is none. */
    fn: FunctionSpan | null;
    /**
     * The enclosing function, regardless of length.
     *
     * Separate from `fn` because ownership and snippet-cutting answer different
     * questions: a three-line function is still the owner of a gap inside it,
     * and reading `fn === null` as "no function" made the heading lie.
     */
    owner: FunctionSpan | null;
    /** Whether the cut range is printed by a neighbouring section. */
    continues?: { above: boolean; below: boolean };
}

/** One heading, its gaps and its snippet. */
export interface Region {
    file: FileReport;
    gaps: LabeledGap[];
    win: RegionWindow;
    holes: Array<{ start: number; end: number }>;
}

/** A branch arm described in words for the bullet. */
export interface ArmDescriptor {
    role: string;
    operand: string | null;
}

/** How a snippet marks the lines of a gap. */
export type HighlightMode = 'none' | 'comment' | 'gutter';

/** Order of the per-file sections. */
export type SortMode = 'alpha' | 'gaps' | 'percent';

/** Git facts about the tree the report describes. */
export interface Provenance {
    revision: string | null;
    dirty: string[];
    generated: string | null;
}

/** Result of the staleness check. */
export interface Freshness {
    reportTime: string | null;
    stale: string[];
    checked: number;
}

/** Which tool wrote a directive. */
export type IgnoreTool = 'c8' | 'v8' | 'istanbul';

/** What a directive says to ignore. */
export type IgnoreKind = 'next' | 'start' | 'stop' | 'if' | 'else' | 'file';

/** One directive, as written in the source. */
export interface IgnoreDirective {
    tool: IgnoreTool;
    kind: IgnoreKind;
    line: number;
    count: number | null;
    text: string;
}

/**
 * A directive reduced to the lines it claims.
 *
 * `exact` separates the two kinds that matter: `start`/`stop` names its range,
 * `next N` counts statements and this tool reads the count as lines — right
 * often enough to be useful, wrong often enough that the difference has to be
 * visible in the snippet.
 */
export interface IgnoreRange {
    tool: IgnoreTool;
    kind: string;
    from: number;
    to: number;
    exact: boolean;
    text: string;
    startLine: number;
    endLine: number | null;
}

/** A directive judged against the gaps that were printed. */
export interface IgnoreStatus {
    range: IgnoreRange;
    /** Lines of gaps that fall inside the claimed range — proof it failed. */
    inside: string[];
    /** Lines of gaps just outside it — the comment is one line short. */
    near: string[];
    status: 'applied' | 'ineffective' | 'adjacent' | 'undetermined';
}

/** Counts for the `Ignore directives:` line. */
export interface IgnoreSummary {
    total: number;
    applied: number;
    ineffective: number;
    adjacent: number;
    undetermined: number;
}

/** One gap as a baseline remembers it. */
export interface BaselineEntry {
    file: string;
    label: string;
    kind: string;
    slug: string | null;
    hash: string | null;
    line: number | null;
}

/** A model read back for comparison. */
export interface Baseline {
    schema: number;
    generated: string | null;
    revision: string | null;
    files: unknown[];
}

/** How a comparison keyed its entries. */
export type DiffMode = 'stable' | 'line';

/** What changed between two runs. */
export interface DiffSummary {
    mode: DiffMode;
    baseline: { generated: string | null; revision: string | null; schema: number };
    new: Array<{
        file: string;
        label: string;
        slug: string | null;
        hash: string | null;
        line: number | null;
        known: boolean;
    }>;
    closed: Array<{
        file: string;
        label: string;
        slug: string | null;
        hash: string | null;
        line: number | null;
    }>;
    open: number;
    accepted: number;
}

/** Everything `buildReport` needs. */
export interface ReportOptions {
    title: string;
    reportDisplay: string;
    scopeText: string;
    files: FileReport[];
    labeled: AnnotatedGap[];
    totals: Totals;
    contextLines: number;
    maxLines: number;
    highlight: HighlightMode;
    provenance: Provenance;
    freshness?: Freshness;
    /** Null when no `--baseline` was given; the `Since last:` line is then absent. */
    diff?: DiffSummary | null;
    /** Annotations that matched no gap; printed as a warning, never silently dropped. */
    unusedAnnotations?: Array<{ source: string; reason: string }>;
}

/** What `labelGaps` returns: the whole chain in one call. */
export interface LabeledGaps {
    labeled: AnnotatedGap[];
    unused: Array<{ source: string; reason: string }>;
    summary: AnnotationSummary;
}

// --- restored after the schema-2 rewrite -------------------------------
//
// These seven names are exported by `index.d.ts` and were dropped when the
// file above was replaced wholesale. They are declarations of shapes that the
// modules already use; nothing in the runtime changed when they were missing,
// which is exactly why only `public-api.test.js` noticed.

/** A 1-based line and a 0-based column, as istanbul writes it. */
export interface Position {
    line: number;
    column: number;
}

/** A span between two positions. */
export interface SourceLocation {
    start: Position;
    end: Position;
}

/** An inclusive span of 1-based lines. */
export interface LineRange {
    start: number;
    end: number;
}

/**
 * One statement, exactly as `statementMap` writes it.
 *
 * `start` and `end` are both read: the pair becomes the line span of a block
 * gap, and the lines are what the snippet highlights.
 */
export interface StatementEntry {
    start: Position;
    end: Position;
}

/**
 * One function, exactly as `fnMap` writes it.
 *
 * `decl` is the declaration site and `loc` the body. istanbul writes one or the
 * other, sometimes both, and the analyser has a branch for the case where
 * neither is there — which is why both are nullable rather than required.
 */
export interface FunctionEntry {
    name: string;
    decl?: SourceLocation | null;
    loc?: SourceLocation | null;
    line?: number;
}

/**
 * The window one region prints.
 *
 * The same shape as `RegionWindow`, under the name the barrel exports. Both
 * names exist because the type is used from two directions: `regions.js` builds
 * it while grouping, `snippet.js` consumes it while rendering, and the
 * documented surface has always called it `SnippetWindow`.
 */
export type SnippetWindow = RegionWindow;
