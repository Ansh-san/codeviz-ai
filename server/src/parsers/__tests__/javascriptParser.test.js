/**
 * Vitest fixture-based tests for the tree-sitter JavaScript/JSX parser.
 *
 * Uses the 'tsx' grammar (JSX superset) via parseJavaScript(code, 'tsx').
 * Tests assert on the *shape* of the output rather than exact object equality.
 */

import { describe, it, expect } from 'vitest';
import { parseJavaScript } from '../javascriptParser.ts';

const parse = (code) => parseJavaScript(code, 'tsx');

// ── helpers ──────────────────────────────────────────────────────────────────

const getFnNodes = (r) =>
  r.nodes.filter((n) => n.type === 'functionNode' && n.data.nodeType !== 'import');

const getClassNodes = (r) =>
  r.nodes.filter((n) => n.type === 'classNode');

const getEdgesByType = (r, et) =>
  r.edges.filter((e) => e.data?.edgeType === et);

// ── 1. Plain function declaration ─────────────────────────────────────────────

describe('plain function declaration', () => {
  const code = `
function greet(name, greeting) {
  return greeting + ' ' + name;
}
`.trim();

  it('produces one functionNode', () => {
    const r = parse(code);
    expect(getFnNodes(r)).toHaveLength(1);
  });

  it('has correct label and nodeType', () => {
    const r = parse(code);
    const fn = getFnNodes(r)[0];
    expect(fn.data.label).toBe('greet');
    expect(fn.data.nodeType).toBe('function');
  });

  it('extracts params', () => {
    const r = parse(code);
    const fn = getFnNodes(r)[0];
    expect(fn.data.params).toContain('name');
    expect(fn.data.params).toContain('greeting');
  });

  it('has a lineNumber > 0', () => {
    const r = parse(code);
    expect(getFnNodes(r)[0].data.lineNumber).toBeGreaterThan(0);
  });

  it('loopNestingDepth is 0', () => {
    const r = parse(code);
    expect(getFnNodes(r)[0].data.loopNestingDepth).toBe(0);
  });
});

// ── 2. Arrow function (const assignment) ─────────────────────────────────────

describe('arrow function const assignment', () => {
  const code = `
const double = (x) => {
  return x * 2;
};
`.trim();

  it('produces one functionNode', () => {
    const r = parse(code);
    expect(getFnNodes(r)).toHaveLength(1);
  });

  it('has correct label', () => {
    const r = parse(code);
    expect(getFnNodes(r)[0].data.label).toBe('double');
  });

  it('extracts the param', () => {
    const r = parse(code);
    expect(getFnNodes(r)[0].data.params).toContain('x');
  });
});

// ── 3. Async function and async arrow function ────────────────────────────────

describe('async function', () => {
  const code = `
async function fetchData(url, timeout) {
  const res = await fetch(url);
  return res.json();
}
`.trim();

  it('produces one functionNode', () => {
    const r = parse(code);
    expect(getFnNodes(r)).toHaveLength(1);
  });

  it('marks the function as async', () => {
    const r = parse(code);
    expect(getFnNodes(r)[0].data.isAsync).toBe(true);
  });

  it('extracts params', () => {
    const r = parse(code);
    expect(getFnNodes(r)[0].data.params).toContain('url');
    expect(getFnNodes(r)[0].data.params).toContain('timeout');
  });
});

describe('async arrow function', () => {
  const code = `
const loadUser = async (id) => {
  const data = await fetch('/api/user/' + id);
  return data.json();
};
`.trim();

  it('produces one functionNode', () => {
    const r = parse(code);
    expect(getFnNodes(r)).toHaveLength(1);
  });

  it('has correct label and marks async', () => {
    const r = parse(code);
    const fn = getFnNodes(r)[0];
    expect(fn.data.label).toBe('loadUser');
    expect(fn.data.isAsync).toBe(true);
  });
});

// ── 4. Class with methods ─────────────────────────────────────────────────────

describe('class with methods', () => {
  const code = `
class Calculator {
  add(a, b) { return a + b; }
  subtract(a, b) { return a - b; }
  multiply(a, b) { return a * b; }
}
`.trim();

  it('produces one classNode', () => {
    const r = parse(code);
    expect(getClassNodes(r)).toHaveLength(1);
    expect(getClassNodes(r)[0].data.label).toBe('Calculator');
  });

  it('produces method functionNodes', () => {
    const r = parse(code);
    const methods = getFnNodes(r);
    expect(methods.find((m) => m.data.label === 'add')).toBeDefined();
    expect(methods.find((m) => m.data.label === 'subtract')).toBeDefined();
    expect(methods.find((m) => m.data.label === 'multiply')).toBeDefined();
  });

  it('methods have nodeType "method" and containingClass set', () => {
    const r = parse(code);
    const methods = getFnNodes(r).filter((n) => n.data.containingClass === 'Calculator');
    expect(methods.length).toBeGreaterThanOrEqual(3);
    methods.forEach((m) => expect(m.data.nodeType).toBe('method'));
  });

  it('emits membership edges', () => {
    const r = parse(code);
    const edges = getEdgesByType(r, 'membership');
    expect(edges.length).toBeGreaterThanOrEqual(3);
  });
});

// ── 5. Nested function ────────────────────────────────────────────────────────

describe('nested function', () => {
  const code = `
function outer(x) {
  function inner(y) {
    return y * 2;
  }
  return inner(x);
}
`.trim();

  it('emits outer as a functionNode', () => {
    const r = parse(code);
    expect(getFnNodes(r).find((f) => f.data.label === 'outer')).toBeDefined();
  });

  it('emits inner as a functionNode with containingParent', () => {
    const r = parse(code);
    const fns = getFnNodes(r);
    const outer = fns.find((f) => f.data.label === 'outer');
    const inner = fns.find((f) => f.data.label === 'inner');
    expect(inner).toBeDefined();
    expect(inner.data.containingParent).toBe(outer.id);
  });

  it('emits a membership edge from outer to inner', () => {
    const r = parse(code);
    const fns = getFnNodes(r);
    const outer = fns.find((f) => f.data.label === 'outer');
    const inner = fns.find((f) => f.data.label === 'inner');
    const membership = getEdgesByType(r, 'membership');
    expect(membership.find((e) => e.source === outer.id && e.target === inner.id)).toBeDefined();
  });
});

// ── 6. Recursive function ─────────────────────────────────────────────────────

describe('recursive function', () => {
  const code = `
function factorial(n) {
  if (n <= 1) return 1;
  return n * factorial(n - 1);
}
`.trim();

  it('flags the function as recursive', () => {
    const r = parse(code);
    const fn = getFnNodes(r).find((f) => f.data.label === 'factorial');
    expect(fn).toBeDefined();
    expect(fn.data.isRecursive).toBe(true);
  });
});

// ── 7. Loop nesting depth — triple nested ─────────────────────────────────────

describe('triple-nested loop (complexity skyline)', () => {
  const code = `
function tripleNested(n) {
  let count = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      for (let k = 0; k < n; k++) {
        count++;
      }
    }
  }
  return count;
}
`.trim();

  it('computes loopNestingDepth = 3', () => {
    const r = parse(code);
    const fn = getFnNodes(r).find((f) => f.data.label === 'tripleNested');
    expect(fn).toBeDefined();
    expect(fn.data.loopNestingDepth).toBe(3);
  });
});

// ── 8. for-of loop depth ──────────────────────────────────────────────────────

describe('for-of loop depth', () => {
  const code = `
function processMatrix(matrix) {
  for (const row of matrix) {
    for (const cell of row) {
      console.log(cell);
    }
  }
}
`.trim();

  it('computes loopNestingDepth = 2 for nested for-of', () => {
    const r = parse(code);
    const fn = getFnNodes(r).find((f) => f.data.label === 'processMatrix');
    expect(fn).toBeDefined();
    expect(fn.data.loopNestingDepth).toBe(2);
  });
});

// ── 9. Export handling ────────────────────────────────────────────────────────

describe('named export function', () => {
  const code = `
export function add(a, b) {
  return a + b;
}
`.trim();

  it('extracts the exported function', () => {
    const r = parse(code);
    const fn = getFnNodes(r).find((f) => f.data.label === 'add');
    expect(fn).toBeDefined();
    expect(fn.data.nodeType).toBe('function');
  });
});

describe('export default function', () => {
  const code = `
export default function handler(req, res) {
  res.send('ok');
}
`.trim();

  it('extracts the default-exported function', () => {
    const r = parse(code);
    // 'handler' is the name; anonymous defaults are skipped
    const fn = getFnNodes(r).find((f) => f.data.label === 'handler');
    expect(fn).toBeDefined();
  });
});

// ── 10. Import nodes (ESM) ────────────────────────────────────────────────────

describe('ESM import statement', () => {
  const code = `
import { readFile, writeFile } from 'fs/promises';
import path from 'path';

export function loadConfig(file) {
  return readFile(file, 'utf8');
}
`.trim();

  it('emits import nodes', () => {
    const r = parse(code);
    const imports = r.nodes.filter((n) => n.data.nodeType === 'import');
    expect(imports.length).toBeGreaterThanOrEqual(1);
  });
});

// ── 11. Class with extends ────────────────────────────────────────────────────

describe('class extends', () => {
  const code = `
class Animal {
  speak() { return 'generic'; }
}
class Dog extends Animal {
  speak() { return 'woof'; }
}
`.trim();

  it('produces two classNodes', () => {
    const r = parse(code);
    expect(getClassNodes(r)).toHaveLength(2);
  });

  it('emits an inheritance edge', () => {
    const r = parse(code);
    const edges = getEdgesByType(r, 'inheritance');
    expect(edges).toHaveLength(1);
    const animalNode = getClassNodes(r).find((n) => n.data.label === 'Animal');
    const dogNode = getClassNodes(r).find((n) => n.data.label === 'Dog');
    expect(edges[0].source).toBe(animalNode.id);
    expect(edges[0].target).toBe(dogNode.id);
  });
});

// ── 12. JSX — parsing must not crash ─────────────────────────────────────────

describe('JSX component', () => {
  const code = `
import React from 'react';

export default function Welcome({ name }) {
  return <h1>Hello, {name}!</h1>;
}

const Greeting = ({ message }) => (
  <div className="greeting">{message}</div>
);
`.trim();

  it('does not throw on JSX syntax', () => {
    expect(() => parse(code)).not.toThrow();
  });

  it('finds the Welcome function', () => {
    const r = parse(code);
    const fn = getFnNodes(r).find((f) => f.data.label === 'Welcome');
    expect(fn).toBeDefined();
  });

  it('finds the Greeting arrow function', () => {
    const r = parse(code);
    const fn = getFnNodes(r).find((f) => f.data.label === 'Greeting');
    expect(fn).toBeDefined();
  });
});

// ── 13. Call edges between sibling functions ──────────────────────────────────

describe('call edges between sibling functions', () => {
  const code = `
function helper(x) {
  return x * 2;
}
function main(data) {
  return helper(data) + 1;
}
`.trim();

  it('emits a call edge from main to helper', () => {
    const r = parse(code);
    const helperNode = getFnNodes(r).find((n) => n.data.label === 'helper');
    const mainNode = getFnNodes(r).find((n) => n.data.label === 'main');
    const callEdges = getEdgesByType(r, 'call');
    const edge = callEdges.find(
      (e) => e.source === mainNode.id && e.target === helperNode.id
    );
    expect(edge).toBeDefined();
  });

  it('does not flag either function as recursive', () => {
    const r = parse(code);
    expect(r.nodes.some((n) => n.data.isRecursive)).toBe(false);
  });
});

// ── 14. Large input (>100 KB) regression test ─────────────────────────────────

describe('large inputs', () => {
  it('parses a >100KB JavaScript file without throwing', () => {
    const src = Array.from(
      { length: 3000 },
      (_, i) => `function f${i}(x) { return x + ${i}; }`
    ).join('\n');
    expect(src.length).toBeGreaterThan(100_000);
    expect(parse(src).nodes.length).toBeGreaterThan(2500);
  });
});
