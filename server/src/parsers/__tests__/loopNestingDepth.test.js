/**
 * Unit tests for computeLoopNestingDepth.
 *
 * We test the utility indirectly through the full parsePython / parseJava
 * pipeline (same strategy as the existing parser tests) so that tree-sitter
 * is exercised and we verify the field actually lands on the emitted node.
 *
 * Test cases (Python unless otherwise noted):
 *   1. No loops               → depth 0
 *   2. Single for loop        → depth 1
 *   3. Single while loop      → depth 1
 *   4. Nested for loop        → depth 2  (O(n²))
 *   5. Triple-nested for loop → depth 3  (O(n³))
 *   6. Recursive, no loops    → depth 0  (recursion tracked separately)
 *   7. Loop inside recursive  → depth 1  (loop + recursive independent)
 *   8. Java single for loop   → depth 1
 *   9. Java nested for loop   → depth 2
 *   10. Inner function loops don't pollute outer → outer=1, inner=2
 */

import { describe, it, expect } from 'vitest';
import { parsePython } from '../pythonParser.ts';
import { parseJava }   from '../javaParser.ts';

// ── helpers ───────────────────────────────────────────────────────────────────

const getFn = (result, name) =>
  result.nodes.find(n => n.type === 'functionNode' && n.data.label === name);

const depth = (result, name) => getFn(result, name)?.data.loopNestingDepth;

// ── 1. No loops ───────────────────────────────────────────────────────────────

describe('loopNestingDepth: no loops', () => {
  const code = `
def greet(name):
    return "Hello, " + name
`.trim();

  it('returns 0 for a loop-free function', () => {
    expect(depth(parsePython(code), 'greet')).toBe(0);
  });
});

// ── 2. Single for loop ────────────────────────────────────────────────────────

describe('loopNestingDepth: single for loop', () => {
  const code = `
def sum_list(nums):
    total = 0
    for n in nums:
        total += n
    return total
`.trim();

  it('returns 1 for a single for loop', () => {
    expect(depth(parsePython(code), 'sum_list')).toBe(1);
  });
});

// ── 3. Single while loop ──────────────────────────────────────────────────────

describe('loopNestingDepth: single while loop', () => {
  const code = `
def count_down(n):
    while n > 0:
        n -= 1
    return n
`.trim();

  it('returns 1 for a single while loop', () => {
    expect(depth(parsePython(code), 'count_down')).toBe(1);
  });
});

// ── 4. Nested for loop (O(n²)) ────────────────────────────────────────────────

describe('loopNestingDepth: nested for loop', () => {
  const code = `
def brute_force(arr):
    result = []
    for i in range(len(arr)):
        for j in range(i + 1, len(arr)):
            result.append((arr[i], arr[j]))
    return result
`.trim();

  it('returns 2 for a double-nested for loop', () => {
    expect(depth(parsePython(code), 'brute_force')).toBe(2);
  });
});

// ── 5. Triple-nested for loop (O(n³)) ────────────────────────────────────────

describe('loopNestingDepth: triple-nested for loop', () => {
  const code = `
def three_sum_brute(arr):
    n = len(arr)
    result = []
    for i in range(n):
        for j in range(i + 1, n):
            for k in range(j + 1, n):
                if arr[i] + arr[j] + arr[k] == 0:
                    result.append([arr[i], arr[j], arr[k]])
    return result
`.trim();

  it('returns 3 for a triple-nested for loop', () => {
    expect(depth(parsePython(code), 'three_sum_brute')).toBe(3);
  });
});

// ── 6. Recursive, no loops ────────────────────────────────────────────────────

describe('loopNestingDepth: recursive function with no loops', () => {
  const code = `
def factorial(n):
    if n <= 1:
        return 1
    return n * factorial(n - 1)
`.trim();

  it('returns 0 for a recursive function with no loops', () => {
    expect(depth(parsePython(code), 'factorial')).toBe(0);
  });

  it('isRecursive is true on the node', () => {
    const r = parsePython(code);
    expect(getFn(r, 'factorial')?.data.isRecursive).toBe(true);
  });
});

// ── 7. Loop inside a recursive function ───────────────────────────────────────

describe('loopNestingDepth: loop inside a recursive DFS', () => {
  const code = `
def dfs(graph, node, visited):
    visited.add(node)
    for neighbor in graph[node]:
        if neighbor not in visited:
            dfs(graph, neighbor, visited)
`.trim();

  it('returns 1 for a single loop in a recursive function', () => {
    expect(depth(parsePython(code), 'dfs')).toBe(1);
  });
});

// ── 8. Java: single for loop ──────────────────────────────────────────────────

describe('loopNestingDepth: Java single for loop', () => {
  const code = `
public class Solution {
    public int sumArray(int[] arr) {
        int total = 0;
        for (int x : arr) {
            total += x;
        }
        return total;
    }
}
`.trim();

  it('returns 1 for a single Java enhanced-for loop', () => {
    expect(depth(parseJava(code), 'sumArray')).toBe(1);
  });
});

// ── 9. Java: nested for loops ─────────────────────────────────────────────────

describe('loopNestingDepth: Java nested for loops', () => {
  const code = `
public class Solution {
    public int[][] matMul(int[][] a, int[][] b, int n) {
        int[][] c = new int[n][n];
        for (int i = 0; i < n; i++) {
            for (int j = 0; j < n; j++) {
                for (int k = 0; k < n; k++) {
                    c[i][j] += a[i][k] * b[k][j];
                }
            }
        }
        return c;
    }
}
`.trim();

  it('returns 3 for triple-nested Java for loops', () => {
    expect(depth(parseJava(code), 'matMul')).toBe(3);
  });
});

// ── 10. Inner function loops do NOT pollute the outer function ────────────────

describe('loopNestingDepth: inner function loops isolated from outer', () => {
  const code = `
def outer(data):
    for item in data:
        pass

    def inner(sub):
        for x in sub:
            for y in sub:
                pass

    return inner
`.trim();

  it('outer function has depth 1 (its own single loop)', () => {
    expect(depth(parsePython(code), 'outer')).toBe(1);
  });

  it('inner function has depth 2 (its own nested loops)', () => {
    expect(depth(parsePython(code), 'inner')).toBe(2);
  });
});
