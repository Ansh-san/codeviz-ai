import { Zap, Clock, HardDrive, ChevronRight, AlertCircle, Loader2 } from 'lucide-react';

// ── Pattern → colour-group mapping ──────────────────────────────────────────
const PATTERN_COLORS = {
  'Backtracking':    'pattern--violet',
  'DFS':             'pattern--violet',
  'BFS':             'pattern--violet',
  'Recursion':       'pattern--violet',
  'Divide & Conquer':'pattern--violet',
  'Dynamic Programming': 'pattern--amber',
  'Greedy':          'pattern--amber',
  'Binary Search':   'pattern--cyan',
  'Two Pointers':    'pattern--cyan',
  'Sliding Window':  'pattern--cyan',
  'Hash Map/Set':    'pattern--emerald',
  'Union Find':      'pattern--emerald',
  'Sorting':         'pattern--rose',
  'Brute Force':     'pattern--rose',
  'Unclassified':    'pattern--muted',
};

// ── Complexity Skyline mini-visualization ───────────────────────────────────
//
// Renders a small stacked-block tower: one block per loop-nesting level,
// plus a distinct amber block on top for recursive functions.
// Inspired by CodeCity: building height ≈ structural complexity at a glance.
//
// The tower is purely visual — the Gemini-based O(n²) text badge is kept
// alongside it since static nesting depth ≠ exact Big-O in all cases.

const BLOCK_W       = 30;   // px — block width
const BLOCK_H       = 10;   // px — block height
const BLOCK_GAP     = 3;    // px — gap between blocks
const BLOCK_RADIUS  = 3;    // px — corner radius
const MAX_BLOCKS    = 6;    // hard cap so extreme depth stays readable

// Colour stops for loop-depth blocks: deeper = warmer / more intense
const DEPTH_COLORS = [
  { fill: 'rgba(6,182,212,0.55)',  stroke: 'rgba(6,182,212,0.9)'  }, // depth 1 — cyan
  { fill: 'rgba(99,102,241,0.55)', stroke: 'rgba(99,102,241,0.9)' }, // depth 2 — indigo
  { fill: 'rgba(139,92,246,0.55)', stroke: 'rgba(139,92,246,0.9)' }, // depth 3 — violet
  { fill: 'rgba(217,70,239,0.55)', stroke: 'rgba(217,70,239,0.9)' }, // depth 4 — fuchsia
  { fill: 'rgba(244,63,94,0.55)',  stroke: 'rgba(244,63,94,0.9)'  }, // depth 5 — rose
  { fill: 'rgba(251,146,60,0.55)', stroke: 'rgba(251,146,60,0.9)' }, // depth 6+— amber
];

// Recursive block sits above the loop tower in a distinct amber style
const RECURSIVE_COLOR = { fill: 'rgba(251,146,60,0.35)', stroke: 'rgba(251,146,60,0.85)' };

function ComplexitySkyline({ loopNestingDepth = 0, isRecursive = false }) {
  const loopBlocks = Math.min(loopNestingDepth, MAX_BLOCKS);
  const totalBlocks = loopBlocks + (isRecursive ? 1 : 0);

  if (totalBlocks === 0) return null;

  // SVG is drawn bottom-to-top: block 0 is at the base (highest y), top block at y=0
  const svgH = totalBlocks * (BLOCK_H + BLOCK_GAP) + 4; // +4 top padding
  const svgW = BLOCK_W + 4;                              // +4 side padding

  // Build rects bottom-to-top
  const rects = [];

  // Loop-depth blocks (index 0 = bottom-most = depth 1)
  for (let i = 0; i < loopBlocks; i++) {
    const blockIndex = loopBlocks - 1 - i; // 0 = bottom
    const y = svgH - (i + 1) * (BLOCK_H + BLOCK_GAP) + (isRecursive ? 0 : 0);
    const color = DEPTH_COLORS[blockIndex] ?? DEPTH_COLORS[DEPTH_COLORS.length - 1];
    rects.push(
      <rect
        key={`loop-${i}`}
        x={2}
        y={y}
        width={BLOCK_W}
        height={BLOCK_H}
        rx={BLOCK_RADIUS}
        fill={color.fill}
        stroke={color.stroke}
        strokeWidth={0.8}
      />
    );
  }

  // Recursive block on top
  if (isRecursive) {
    const recY = svgH - (totalBlocks) * (BLOCK_H + BLOCK_GAP);
    rects.push(
      <g key="recursive">
        <rect
          x={2}
          y={recY}
          width={BLOCK_W}
          height={BLOCK_H}
          rx={BLOCK_RADIUS}
          fill={RECURSIVE_COLOR.fill}
          stroke={RECURSIVE_COLOR.stroke}
          strokeWidth={0.8}
          strokeDasharray="3 2"
        />
        {/* ↺ glyph centred in the recursive block */}
        <text
          x={2 + BLOCK_W / 2}
          y={recY + BLOCK_H / 2 + 3.5}
          textAnchor="middle"
          fontSize={7}
          fill="#fdba74"
          fontFamily="monospace"
        >
          ↺
        </text>
      </g>
    );
  }

  const depthLabel = loopNestingDepth === 0 ? 'recursive' : `nesting: ${loopNestingDepth}`;

  return (
    <div className="sm-skyline" aria-label={`Complexity skyline — ${depthLabel}`}>
      <svg
        className="sm-skyline__tower"
        width={svgW}
        height={svgH}
        viewBox={`0 0 ${svgW} ${svgH}`}
        aria-hidden="true"
      >
        {rects}
      </svg>
      <div className="sm-skyline__meta">
        <span className="sm-skyline__caption">{depthLabel}</span>
        {isRecursive && loopNestingDepth === 0 && (
          <span className="sm-skyline__rec-label">recursive</span>
        )}
      </div>
    </div>
  );
}

// ── Recursion Trace mini-diagram ─────────────────────────────────────────────
function RecursionTrace({ trace }) {
  if (!trace || trace.length === 0) return null;
  return (
    <div className="sm-trace" aria-label="Recursion call trace">
      <div className="sm-trace__label">
        <span className="recursive-icon">↺</span> Recursion Trace
      </div>
      <div className="sm-trace__steps">
        {trace.map((step, i) => (
          <div key={i} className="sm-trace__step">
            <div
              className="sm-trace__step-line"
              style={{ paddingLeft: `${i * 16}px` }}
            >
              {i > 0 && <span className="sm-trace__connector">↳ </span>}
              <code className="sm-trace__call">{step.call}</code>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Individual function card ──────────────────────────────────────────────────
function FunctionCard({ fn, isMain, onNodeClick, language, sourceCode }) {
  const patternColor = PATTERN_COLORS[fn.pattern] || 'pattern--muted';
  const hasComplexity = fn.complexity?.time || fn.complexity?.space;

  const handleClick = () => {
    if (!onNodeClick) return;
    // Build a synthetic node that matches what handleNodeClick + AIPanel expect.
    // Use the full sourceCode (whole snippet) so the AI has real code to analyse.
    const syntheticNode = {
      id: fn.name,
      type: 'functionNode',
      data: {
        label:    fn.name,
        nodeType: 'function',
        code:     sourceCode || fn.code || `// ${fn.name}`,
        params:   fn.params ? fn.params.split(',').map(p => p.trim()).filter(Boolean) : [],
        returnType: fn.returnType || null,
        language: language || 'python',
        isRecursive: fn.isRecursive || false,
      },
    };
    onNodeClick(syntheticNode);
  };

  return (
    <div
      className={`sm-card ${isMain ? 'sm-card--main' : 'sm-card--helper'} ${onNodeClick ? 'sm-card--clickable' : ''}`}
      onClick={handleClick}
      title={onNodeClick ? `Click to inspect ${fn.name} with AI` : undefined}
    >
      {/* Card role label */}
      <div className="sm-card__role">
        {isMain ? '⬡ Main Function' : '⬡ Helper Function'}
      </div>

      {/* Function name + signature */}
      <div className="sm-card__header">
        <h2 className="sm-card__name">{fn.name}</h2>
        {(fn.params || fn.returnType) && (
          <div className="sm-card__sig">
            {fn.params && <span className="sm-sig__params">({fn.params})</span>}
            {fn.returnType && (
              <>
                <span className="sm-sig__arrow"> → </span>
                <span className="sm-sig__return">{fn.returnType}</span>
              </>
            )}
          </div>
        )}
      </div>

      {/* Badges row */}
      <div className="sm-card__badges">
        <span className={`sm-pattern-badge ${patternColor}`}>
          <Zap size={10} />
          {fn.pattern}
        </span>

        {fn.isRecursive && (
          <span className="sm-pattern-badge pattern--recursive">
            <span className="recursive-icon">↺</span> Recursive
          </span>
        )}

        {hasComplexity && (
          <span className="sm-complexity-pill">
            {fn.complexity.time && (
              <>
                <Clock size={10} />
                <span>{fn.complexity.time}</span>
              </>
            )}
            {fn.complexity.time && fn.complexity.space && (
              <span className="sm-complexity-divider">·</span>
            )}
            {fn.complexity.space && (
              <>
                <HardDrive size={10} />
                <span>{fn.complexity.space}</span>
              </>
            )}
          </span>
        )}
      </div>

      {/* Complexity Skyline — nesting depth tower */}
      <ComplexitySkyline
        loopNestingDepth={fn.loopNestingDepth ?? 0}
        isRecursive={fn.isRecursive ?? false}
      />

      {/* Plain-English explanation — visible without clicking */}
      {fn.explanation && (
        <p className="sm-card__explanation">{fn.explanation}</p>
      )}

      {/* Recursion trace — only for recursive functions */}
      {fn.isRecursive && fn.exampleTrace && (
        <RecursionTrace trace={fn.exampleTrace} />
      )}
    </div>
  );
}

// ── "calls" arrow between cards ───────────────────────────────────────────────
function CallsArrow() {
  return (
    <div className="sm-arrow" aria-hidden="true">
      <div className="sm-arrow__line" />
      <div className="sm-arrow__label">calls</div>
      <ChevronRight size={14} className="sm-arrow__head" />
    </div>
  );
}

// ── Loading state ─────────────────────────────────────────────────────────────
function SimpleModeLoading() {
  return (
    <div className="sm-loading" aria-live="polite" aria-label="Analyzing snippet">
      <div className="sm-loading__inner">
        <Loader2 size={28} className="sm-loading__spinner" />
        <p className="sm-loading__text">Analyzing with CodeViz AI…</p>
        <p className="sm-loading__sub">Classifying pattern · estimating complexity · generating trace</p>
      </div>
    </div>
  );
}

// ── Error state ───────────────────────────────────────────────────────────────
function SimpleModeError({ error }) {
  return (
    <div className="sm-error" aria-live="polite">
      <AlertCircle size={20} />
      <p>{error}</p>
    </div>
  );
}

// ── Empty / prompt state ──────────────────────────────────────────────────────
function SimpleModeEmpty() {
  return (
    <div className="sm-empty">
      <div className="sm-empty__inner">
        <div className="sm-empty__icon">⬡</div>
        <h3 className="sm-empty__title">Simple Mode</h3>
        <p className="sm-empty__desc">
          Paste a LeetCode-style snippet and click{' '}
          <strong>Parse &amp; Analyze</strong> to see a clean,
          single-function breakdown — no container hierarchy.
        </p>
        <div className="sm-empty__examples">
          <span className="hint-chip hint-chip--fn">↺ Recursion trace</span>
          <span className="hint-chip hint-chip--call">⚡ DSA pattern</span>
          <span className="hint-chip hint-chip--cls">O(n) complexity</span>
        </div>
      </div>
    </div>
  );
}

// ── Mock banner ───────────────────────────────────────────────────────────────
function MockBanner({ warning }) {
  return (
    <div className="sm-mock-banner" role="alert">
      ⚠️ {warning || 'Mock analysis — Gemini AI unavailable or GEMINI_API_KEY not configured.'}
    </div>
  );
}

// ── Root component ────────────────────────────────────────────────────────────
/**
 * SimpleModeView — flat, two-card layout for LeetCode-style snippets.
 * Completely replaces the ReactFlow canvas in Simple Mode; zero dependency
 * on any ReactFlow API.
 *
 * Props:
 *   loading  — true while the Gemini call is in flight
 *   error    — error string from useSimpleAnalyzer, or null
 *   result   — { functions: FunctionAnalysis[] } or null
 *   isMock   — whether the result came from the mock fallback
 */
export default function SimpleModeView({ loading, error, result, isMock, mockWarning, onNodeClick, language, sourceCode }) {
  if (loading) return <SimpleModeLoading />;
  if (error)   return <SimpleModeError error={error} />;
  if (!result || result.functions.length === 0) return <SimpleModeEmpty />;

  const functions = result.functions;

  // Sort: main first, then helpers
  const sorted = [
    ...functions.filter(f => f.role === 'main'),
    ...functions.filter(f => f.role === 'helper'),
  ];

  return (
    <div className="simple-view" role="main" aria-label="Simple Mode visualization">
      {isMock && <MockBanner warning={mockWarning} />}

      <div className="simple-view__cards">
        {sorted.map((fn, idx) => (
          <div key={fn.name + idx} className="simple-view__card-slot">
            <FunctionCard fn={fn} isMain={fn.role === 'main'} onNodeClick={onNodeClick} language={language} sourceCode={sourceCode} />
            {/* Draw "calls" arrow between consecutive cards */}
            {idx < sorted.length - 1 && <CallsArrow />}
          </div>
        ))}
      </div>
    </div>
  );
}
