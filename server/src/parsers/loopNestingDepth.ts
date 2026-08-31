/**
 * loopNestingDepth.ts
 *
 * Pure, deterministic utility for computing the maximum loop-nesting depth
 * inside a tree-sitter AST body node.
 *
 * Language-agnostic: recognises all loop node types used by tree-sitter-python
 * and tree-sitter-java, and stops descending into nested function/method bodies
 * so inner-function loops do not inflate the depth of the outer function.
 *
 * NO tree-sitter import needed here; TSNode is typed as `any` to keep the file
 * free of native-binding imports and safe to unit-test in isolation.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type TSNode = any;

/**
 * Node types that represent a loop statement in Python, Java, and JS/TS grammars.
 *
 *  Python: for_statement, while_statement, for_in_statement (alias in some grammars)
 *  Java:   for_statement, enhanced_for_statement, while_statement, do_statement
 *  JS/TS:  for_statement, while_statement, for_in_statement, for_of_statement, do_statement
 */
const LOOP_NODE_TYPES = new Set([
  'for_statement',
  'while_statement',
  'for_in_statement',
  'for_of_statement',
  'enhanced_for_statement',
  'do_statement',
]);

/**
 * Node types that represent a new function/method scope.
 * We stop descending into these so inner-function loop depth
 * is not counted toward the outer function.
 *
 *  Python: function_definition, async_function_definition, decorated_definition
 *  Java:   method_declaration, constructor_declaration, lambda_expression
 *  JS/TS:  function_declaration, function, arrow_function, function_expression,
 *          generator_function_declaration, generator_function, method_definition
 */
const FUNCTION_SCOPE_TYPES = new Set([
  'function_definition',
  'async_function_definition',
  'decorated_definition',
  'method_declaration',
  'constructor_declaration',
  'lambda_expression',
  // JavaScript / TypeScript
  'function_declaration',
  'function',
  'arrow_function',
  'function_expression',
  'generator_function_declaration',
  'generator_function',
  'method_definition',
]);

/**
 * Recursively walk `node`'s children, tracking current loop nesting depth.
 * Returns the maximum depth reached anywhere in the subtree.
 */
function walkForLoopDepth(node: TSNode, currentDepth: number): number {
  let max = currentDepth;

  for (const child of node.namedChildren) {
    // Stop descending into inner function scopes
    if (FUNCTION_SCOPE_TYPES.has(child.type)) continue;

    if (LOOP_NODE_TYPES.has(child.type)) {
      // Entering a loop — recurse with depth incremented
      const childMax = walkForLoopDepth(child, currentDepth + 1);
      if (childMax > max) max = childMax;
    } else {
      // Not a loop — recurse at the same depth
      const childMax = walkForLoopDepth(child, currentDepth);
      if (childMax > max) max = childMax;
    }
  }

  return max;
}

/**
 * Compute the maximum loop nesting depth inside a function body node.
 *
 * @param bodyNode  The tree-sitter node representing the function body
 *                  (e.g. a `block` in Python, or a block in Java).
 *                  Pass null/undefined to get 0.
 * @returns         0 = no loops, 1 = single loop, 2 = nested loop, etc.
 */
export function computeLoopNestingDepth(bodyNode: TSNode | null | undefined): number {
  if (!bodyNode) return 0;
  return walkForLoopDepth(bodyNode, 0);
}

module.exports = { computeLoopNestingDepth };
