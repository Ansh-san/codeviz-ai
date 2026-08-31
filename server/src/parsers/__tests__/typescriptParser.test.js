/**
 * Vitest fixture-based tests for the TypeScript-specific grammar path.
 *
 * Uses the 'typescript' grammar via parseJavaScript(code, 'typescript').
 * Focused on TS-specific constructs: type annotations, interfaces, generics,
 * access modifiers, enums, and async/await.
 */

import { describe, it, expect } from 'vitest';
import { parseJavaScript } from '../javascriptParser.ts';

const parse = (code) => parseJavaScript(code, 'typescript');

// ── helpers ──────────────────────────────────────────────────────────────────

const getFnNodes = (r) =>
  r.nodes.filter((n) => n.type === 'functionNode' && n.data.nodeType !== 'import');

const getClassNodes = (r) =>
  r.nodes.filter((n) => n.type === 'classNode');

const getEdgesByType = (r, et) =>
  r.edges.filter((e) => e.data?.edgeType === et);

// ── 1. Typed function with return annotation ──────────────────────────────────

describe('typed function', () => {
  const code = `
function add(a: number, b: number): number {
  return a + b;
}
`.trim();

  it('extracts the function', () => {
    const r = parse(code);
    expect(getFnNodes(r)).toHaveLength(1);
    expect(getFnNodes(r)[0].data.label).toBe('add');
  });

  it('extracts params (strips type annotations from names)', () => {
    const r = parse(code);
    // params should have 'a' and 'b' (identifier names, not 'a: number')
    const params = getFnNodes(r)[0].data.params;
    expect(params).toContain('a');
    expect(params).toContain('b');
  });
});

// ── 2. Generic function <T> ───────────────────────────────────────────────────

describe('generic function', () => {
  const code = `
function identity<T>(x: T): T {
  return x;
}

function pair<A, B>(a: A, b: B): [A, B] {
  return [a, b];
}
`.trim();

  it('extracts identity', () => {
    const r = parse(code);
    const fn = getFnNodes(r).find((f) => f.data.label === 'identity');
    expect(fn).toBeDefined();
  });

  it('extracts pair', () => {
    const r = parse(code);
    const fn = getFnNodes(r).find((f) => f.data.label === 'pair');
    expect(fn).toBeDefined();
  });

  it('does not produce extra nodes from type params', () => {
    const r = parse(code);
    // Only 2 real functions — generic type params should not create extra nodes
    expect(getFnNodes(r)).toHaveLength(2);
  });
});

// ── 3. Async function with typed params ──────────────────────────────────────

describe('async typed function', () => {
  const code = `
async function fetchUser(id: string): Promise<User> {
  const res = await fetch('/api/users/' + id);
  return res.json() as User;
}
`.trim();

  it('marks the function async', () => {
    const r = parse(code);
    const fn = getFnNodes(r).find((f) => f.data.label === 'fetchUser');
    expect(fn).toBeDefined();
    expect(fn.data.isAsync).toBe(true);
  });
});

// ── 4. Typed class with access modifiers ─────────────────────────────────────

describe('typed class with access modifiers', () => {
  const code = `
class Counter {
  private count: number = 0;

  increment(): void { this.count++; }
  decrement(): void { this.count--; }
  getCount(): number { return this.count; }
}
`.trim();

  it('produces a classNode', () => {
    const r = parse(code);
    expect(getClassNodes(r)).toHaveLength(1);
    expect(getClassNodes(r)[0].data.label).toBe('Counter');
  });

  it('extracts all methods', () => {
    const r = parse(code);
    const fns = getFnNodes(r);
    expect(fns.find((f) => f.data.label === 'increment')).toBeDefined();
    expect(fns.find((f) => f.data.label === 'decrement')).toBeDefined();
    expect(fns.find((f) => f.data.label === 'getCount')).toBeDefined();
  });

  it('emits membership edges', () => {
    const r = parse(code);
    const edges = getEdgesByType(r, 'membership');
    expect(edges.length).toBeGreaterThanOrEqual(3);
  });
});

// ── 5. Typed arrow function ───────────────────────────────────────────────────

describe('typed arrow function', () => {
  const code = `
const multiply = (a: number, b: number): number => a * b;
`.trim();

  it('extracts the arrow function', () => {
    const r = parse(code);
    const fn = getFnNodes(r).find((f) => f.data.label === 'multiply');
    expect(fn).toBeDefined();
    expect(fn.data.params).toContain('a');
    expect(fn.data.params).toContain('b');
  });
});

// ── 6. Recursive TypeScript function ─────────────────────────────────────────

describe('recursive TypeScript function', () => {
  const code = `
function fibonacci(n: number): number {
  if (n <= 1) return n;
  return fibonacci(n - 1) + fibonacci(n - 2);
}
`.trim();

  it('flags the function as recursive', () => {
    const r = parse(code);
    const fn = getFnNodes(r).find((f) => f.data.label === 'fibonacci');
    expect(fn).toBeDefined();
    expect(fn.data.isRecursive).toBe(true);
  });
});

// ── 7. Loop nesting depth with for-of ────────────────────────────────────────

describe('loop nesting depth', () => {
  const code = `
function sumMatrix(matrix: number[][]): number {
  let total = 0;
  for (const row of matrix) {
    for (const val of row) {
      total += val;
    }
  }
  return total;
}
`.trim();

  it('computes loopNestingDepth = 2 for nested for-of', () => {
    const r = parse(code);
    const fn = getFnNodes(r).find((f) => f.data.label === 'sumMatrix');
    expect(fn).toBeDefined();
    expect(fn.data.loopNestingDepth).toBe(2);
  });
});

// ── 8. ESM import nodes ───────────────────────────────────────────────────────

describe('TypeScript import statement', () => {
  const code = `
import type { ParseResult } from './types';
import { parsePython } from './pythonParser';

export function dispatch(code: string, lang: string): ParseResult {
  return parsePython(code);
}
`.trim();

  it('emits import nodes', () => {
    const r = parse(code);
    const imports = r.nodes.filter((n) => n.data.nodeType === 'import');
    expect(imports.length).toBeGreaterThanOrEqual(1);
  });

  it('extracts the exported function', () => {
    const r = parse(code);
    const fn = getFnNodes(r).find((f) => f.data.label === 'dispatch');
    expect(fn).toBeDefined();
  });
});

// ── 9. Class inheritance in TypeScript ───────────────────────────────────────

describe('TypeScript class extends', () => {
  const code = `
class Shape {
  area(): number { return 0; }
}
class Circle extends Shape {
  constructor(private radius: number) { super(); }
  area(): number { return Math.PI * this.radius ** 2; }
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
    const shapeNode = getClassNodes(r).find((n) => n.data.label === 'Shape');
    const circleNode = getClassNodes(r).find((n) => n.data.label === 'Circle');
    expect(edges[0].source).toBe(shapeNode.id);
    expect(edges[0].target).toBe(circleNode.id);
  });
});

// ── 10. Nested arrow inside function ─────────────────────────────────────────

describe('nested arrow function inside regular function', () => {
  const code = `
function processItems(items: string[]): string[] {
  const transform = (item: string) => item.toUpperCase();
  return items.map(transform);
}
`.trim();

  it('emits processItems as a functionNode', () => {
    const r = parse(code);
    const fn = getFnNodes(r).find((f) => f.data.label === 'processItems');
    expect(fn).toBeDefined();
  });

  it('emits the nested transform arrow with containingParent', () => {
    const r = parse(code);
    const fns = getFnNodes(r);
    const outer = fns.find((f) => f.data.label === 'processItems');
    const inner = fns.find((f) => f.data.label === 'transform');
    expect(inner).toBeDefined();
    expect(inner.data.containingParent).toBe(outer.id);
  });
});
