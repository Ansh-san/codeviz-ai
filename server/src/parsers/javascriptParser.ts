/**
 * JavaScript / TypeScript AST Parser — tree-sitter based
 *
 * Uses the tree-sitter native Node bindings (tree-sitter + tree-sitter-typescript).
 * The tree-sitter-typescript package bundles two grammars:
 *   • 'typescript' — handles .ts and plain .js (no JSX)
 *   • 'tsx'        — superset that also handles JSX (.tsx, .jsx)
 *
 * Traverses the concrete syntax tree to extract:
 *   - Class declarations (including exported)
 *   - Function declarations (named, async, exported, default-exported)
 *   - Arrow functions assigned to const/let (e.g. `const foo = () => {}`)
 *   - Class methods (including async, static, get/set accessors)
 *   - Nested functions / closures (one level deep, containingParent set)
 *   - Generic type parameters in TypeScript (e.g. `function id<T>(x: T): T`)
 *   - Import edges: ESM `import` statements and CJS `require()` calls
 *
 * Output contract is identical to pythonParser / javaParser so the client
 * and all routes need zero changes to handle the returned nodes and edges.
 */

import type { ParseResult, GraphNode, GraphEdge } from '../types';
import { computeLoopNestingDepth } from './loopNestingDepth';

// tree-sitter types are not perfectly typed; use loose anys for the AST nodes.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type TSNode = any;

let Parser: any;              // eslint-disable-line @typescript-eslint/no-explicit-any
let TSLanguage: any;          // eslint-disable-line @typescript-eslint/no-explicit-any  (typescript grammar)
let TSXLanguage: any;         // eslint-disable-line @typescript-eslint/no-explicit-any  (tsx grammar)

/**
 * Lazy-load tree-sitter and the typescript grammars so the module can be
 * imported even when native bindings haven't been installed yet.
 */
function loadTreeSitter(): boolean {
  if (Parser) return true;
  try {
    Parser = require('tree-sitter');
    const tsGrammar = require('tree-sitter-typescript');
    // tree-sitter-typescript exports { typescript, tsx }
    TSLanguage  = tsGrammar.typescript;
    TSXLanguage = tsGrammar.tsx;
    return true;
  } catch {
    return false;
  }
}

let _nodeIdCounter = 0;
const getId = (prefix = 'js'): string => `${prefix}_node_${_nodeIdCounter++}`;

/** Extract the raw source text for a tree-sitter node from the original code string. */
function nodeText(tsNode: TSNode, code: string): string {
  return code.slice(tsNode.startIndex, tsNode.endIndex);
}

/** Extract the 1-based start line number of a tree-sitter node. */
function startLine(tsNode: TSNode): number {
  return tsNode.startPosition.row + 1;
}

/**
 * Walk named children of a tree-sitter node, calling visitor for each.
 * Returning false from visitor stops descent into that subtree.
 */
function walk(
  tsNode: TSNode,
  visitor: (child: TSNode, depth: number) => boolean | void,
  depth = 0
): void {
  for (const child of tsNode.namedChildren) {
    const descend = visitor(child, depth);
    if (descend !== false) {
      walk(child, visitor, depth + 1);
    }
  }
}

/**
 * Extract parameter names from a `formal_parameters` node (JS/TS functions).
 * Handles: plain identifiers, typed params, destructured params, rest params,
 * default-valued params, and TypeScript type_parameters (generics) — skipped.
 */
function parseParams(paramsNode: TSNode | null, code: string): string[] {
  if (!paramsNode) return [];
  const names: string[] = [];

  for (const child of paramsNode.namedChildren) {
    const t: string = child.type;

    if (t === 'identifier') {
      names.push(nodeText(child, code));
    } else if (t === 'required_parameter' || t === 'optional_parameter') {
      // TypeScript: pattern is the first child (identifier or destructuring)
      const pattern = child.namedChildren.find(
        (c: TSNode) => c.type === 'identifier' || c.type === 'shorthand_property_identifier_pattern'
      );
      if (pattern) names.push(nodeText(pattern, code));
    } else if (t === 'assignment_pattern') {
      // Default param: `x = 5` → take the left-hand side
      const lhs = child.namedChildren[0];
      if (lhs && lhs.type === 'identifier') names.push(nodeText(lhs, code));
    } else if (t === 'rest_pattern' || t === 'spread_element') {
      const inner = child.namedChildren.find((c: TSNode) => c.type === 'identifier');
      if (inner) names.push('...' + nodeText(inner, code));
    } else if (t === 'object_pattern' || t === 'array_pattern') {
      // Destructured param — represent as a placeholder
      names.push(nodeText(child, code).slice(0, 30));
    }
    // Skip: type_annotation, type_parameters (generics), this_type, etc.
  }
  return names;
}

/**
 * If `tsNode` is an `export_statement`, unwrap it to find the inner
 * function/class/variable declaration. Returns the inner node, or the
 * original node if it isn't an export wrapper.
 */
function unwrapExport(tsNode: TSNode): TSNode {
  if (tsNode.type !== 'export_statement') return tsNode;
  // export default function / export default class
  // export function foo / export class Foo / export const foo = ...
  for (const child of tsNode.namedChildren) {
    if (
      child.type === 'function_declaration' ||
      child.type === 'generator_function_declaration' ||
      child.type === 'class_declaration' ||
      child.type === 'lexical_declaration' ||
      child.type === 'variable_declaration'
    ) {
      return child;
    }
  }
  return tsNode;
}

/**
 * Collect all call expression callee names within the given tree-sitter node,
 * NOT descending into nested function bodies (passed as `nestedBodies` set).
 */
function collectCallees(
  tsNode: TSNode,
  code: string,
  nestedBodies: Set<TSNode> = new Set()
): Set<string> {
  const callees = new Set<string>();
  walk(tsNode, (child): boolean | void => {
    if (nestedBodies.has(child)) return false;
    if (child.type === 'call_expression') {
      const fn = child.namedChildren[0]; // first named child is the callee
      if (!fn) return;
      if (fn.type === 'identifier') {
        callees.add(nodeText(fn, code));
      } else if (fn.type === 'member_expression') {
        // e.g. this.foo() — take 'foo'
        const prop = fn.namedChildren.find(
          (c: TSNode) => c.type === 'property_identifier' || c.type === 'identifier'
        );
        if (prop) callees.add(nodeText(prop, code));
      }
    }
  });
  return callees;
}

// ── Node types that define a new function scope (stop nesting descent) ─────
const FN_SCOPE_TYPES = new Set([
  'function_declaration',
  'function',
  'arrow_function',
  'function_expression',
  'generator_function_declaration',
  'generator_function',
  'method_definition',
]);

/**
 * Given a function node (function_declaration, arrow_function, function,
 * generator_function_declaration, or method_definition), return its
 * statement_block / expression body, or null.
 */
function getBody(fnNode: TSNode): TSNode | null {
  return (
    fnNode.namedChildren.find(
      (c: TSNode) => c.type === 'statement_block'
    ) ?? null
  );
}

/**
 * Extract the name of a function from its node.
 * Handles: named function declarations, named function expressions,
 * export default function (unnamed → 'default'), method definitions.
 */
function getFunctionName(fnNode: TSNode, code: string): string | null {
  // function_declaration / generator_function_declaration have an `identifier` child
  const nameChild = fnNode.namedChildren.find(
    (c: TSNode) => c.type === 'identifier' || c.type === 'property_identifier'
  );
  if (nameChild) return nodeText(nameChild, code);
  if (fnNode.type === 'arrow_function') return null; // name comes from variable_declarator
  return null;
}

// ── Main entry point ───────────────────────────────────────────────────────

/**
 * Parse JavaScript or TypeScript source code and return { nodes, edges }.
 *
 * @param code    The source text to parse
 * @param grammar Which tree-sitter-typescript grammar to use:
 *                  'typescript' — for .ts / .js (no JSX)
 *                  'tsx'        — for .tsx / .jsx (JSX superset)
 */
export function parseJavaScript(
  code: string,
  grammar: 'typescript' | 'tsx' = 'typescript'
): ParseResult {
  _nodeIdCounter = 0;

  if (!loadTreeSitter()) {
    throw new Error(
      'tree-sitter native bindings not available. ' +
      'Run: npm install tree-sitter tree-sitter-typescript'
    );
  }

  const parser = new Parser();
  parser.setLanguage(grammar === 'tsx' ? TSXLanguage : TSLanguage);
  const tree = parser.parse(code, undefined, { bufferSize: 1024 * 1024 });

  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const classMap: Record<string, string> = {};    // className → nodeId
  const functionMap: Record<string, string> = {}; // funcName → nodeId
  const nodeAstMap: Record<string, TSNode> = {};  // nodeId → AST fn node
  const nodeBodyMap: Record<string, TSNode> = {}; // nodeId → body block node

  const prefix = grammar === 'tsx' ? 'jsx' : 'ts';

  // ── Pass 1: Extract class declarations ─────────────────────────────────────
  //
  // Handles: class declarations at the top level, and export_statement wrappers.

  function extractClass(rawNode: TSNode): void {
    const clsNode = rawNode.type === 'class_declaration' ? rawNode : null;
    if (!clsNode) return;

    const nameNode = clsNode.namedChildren.find((c: TSNode) => c.type === 'type_identifier' || c.type === 'identifier');
    if (!nameNode) return;

    const className = nodeText(nameNode, code);
    const nodeId = getId(`${prefix}_cls`);
    classMap[className] = nodeId;

    // extends clause
    const heritage = clsNode.namedChildren.find((c: TSNode) => c.type === 'class_heritage');
    let parentClass: string | null = null;
    if (heritage) {
      const extendsClause = heritage.namedChildren.find((c: TSNode) => c.type === 'extends_clause');
      if (extendsClause) {
        const baseId = extendsClause.namedChildren.find(
          (c: TSNode) => c.type === 'identifier' || c.type === 'type_identifier'
        );
        if (baseId) parentClass = nodeText(baseId, code);
      }
    }

    const bodyNode = clsNode.namedChildren.find((c: TSNode) => c.type === 'class_body');
    let methodCount = 0;
    if (bodyNode) {
      for (const stmt of bodyNode.namedChildren) {
        if (stmt.type === 'method_definition') methodCount++;
      }
    }

    const classCode = nodeText(clsNode, code).slice(0, 3000);

    nodes.push({
      id: nodeId,
      type: 'classNode',
      data: {
        label: className,
        nodeType: 'class',
        parentClass: parentClass || null,
        methodCount,
        lineNumber: startLine(clsNode),
        code: classCode,
        language: grammar === 'tsx' ? 'javascript' : 'typescript'
      },
      position: { x: 0, y: 0 }
    });

    if (parentClass && classMap[parentClass]) {
      edges.push({
        id: `edge_${classMap[parentClass]}_${nodeId}_inherits`,
        source: classMap[parentClass],
        target: nodeId,
        label: 'inherits',
        type: 'smoothstep',
        animated: false,
        style: { stroke: '#8b5cf6', strokeDasharray: '6 3' },
        markerEnd: { type: 'ArrowClosed', color: '#8b5cf6' },
        data: { edgeType: 'inheritance' }
      });
    }
  }

  // Top-level class declarations (and export_statement wrapping a class)
  for (const child of tree.rootNode.namedChildren) {
    if (child.type === 'class_declaration') {
      extractClass(child);
    } else if (child.type === 'export_statement') {
      const inner = unwrapExport(child);
      if (inner.type === 'class_declaration') extractClass(inner);
    }
  }

  // ── Pass 2: Extract functions and methods ───────────────────────────────────

  /**
   * Register a function/method node.
   * `rawNode`         — the raw AST node (may be export_statement wrapper)
   * `containingClass` — class name if this is a method
   * `containingParentId` — nodeId of enclosing function if nested
   * `overrideName`    — for arrow functions whose name comes from the declarator
   */
  function extractFunctionNode(
    rawNode: TSNode,
    containingClass: string | null,
    containingParentId: string | null,
    overrideName?: string
  ): void {
    // Unwrap export wrappers (export function foo, export default function)
    let fnNode = rawNode;
    if (fnNode.type === 'export_statement') {
      fnNode = unwrapExport(fnNode);
    }
    // Unwrap lexical/variable declarations for arrow functions handled below
    if (
      fnNode.type === 'lexical_declaration' ||
      fnNode.type === 'variable_declaration'
    ) {
      return; // handled separately via extractArrowFunctions
    }

    // For method_definition, the actual function body lives in the `function` child
    let actualFn = fnNode;

    const isAsync: boolean =
      actualFn.namedChildren.some((c: TSNode) => c.type === 'async') ||
      nodeText(actualFn, code).trimStart().startsWith('async ');

    const funcName: string =
      overrideName ??
      getFunctionName(actualFn, code) ??
      'anonymous';

    if (funcName === 'anonymous' && !overrideName) return;

    const nodeId = getId(`${prefix}_fn`);
    functionMap[funcName] = nodeId;

    // Params — for method_definition the `formal_parameters` is a direct child
    const paramsNode = actualFn.namedChildren.find(
      (c: TSNode) => c.type === 'formal_parameters'
    );
    const paramList = parseParams(paramsNode, code);

    // Return type (TypeScript type_annotation)
    const retTypeNode = actualFn.namedChildren.find(
      (c: TSNode) => c.type === 'type_annotation'
    );
    const returnType: string | null = retTypeNode
      ? nodeText(retTypeNode, code).replace(/^:\s*/, '').trim()
      : null;

    const bodyNode = getBody(actualFn);
    const loopNestingDepth = computeLoopNestingDepth(bodyNode);
    const fnCode = nodeText(rawNode, code).slice(0, 3000);
    const nodeType = containingClass ? 'method' : 'function';
    const lang = grammar === 'tsx' ? 'javascript' : 'typescript';

    nodes.push({
      id: nodeId,
      type: 'functionNode',
      data: {
        label: funcName,
        nodeType: nodeType as 'method' | 'function',
        containingClass: containingClass || null,
        containingParent: containingParentId || null,
        params: paramList,
        returnType,
        isAsync,
        lineNumber: startLine(rawNode),
        code: fnCode,
        language: lang,
        loopNestingDepth,
      },
      position: { x: 0, y: 0 }
    });

    nodeAstMap[nodeId] = actualFn;
    if (bodyNode) nodeBodyMap[nodeId] = bodyNode;

    // Membership: class → method
    if (containingClass && classMap[containingClass]) {
      edges.push({
        id: `edge_${classMap[containingClass]}_${nodeId}_member`,
        source: classMap[containingClass],
        target: nodeId,
        label: 'contains',
        type: 'smoothstep',
        style: { stroke: '#06b6d4', strokeWidth: 1.5 },
        markerEnd: { type: 'arrowclosed', color: '#06b6d4' },
        data: { edgeType: 'membership' }
      });
    }

    // Membership: parent function → nested function
    if (containingParentId) {
      edges.push({
        id: `edge_${containingParentId}_${nodeId}_nested`,
        source: containingParentId,
        target: nodeId,
        label: 'contains',
        type: 'smoothstep',
        style: { stroke: '#06b6d4', strokeWidth: 1.5, strokeDasharray: '4 2' },
        markerEnd: { type: 'arrowclosed', color: '#06b6d4' },
        data: { edgeType: 'membership' }
      });
    }

    // Recurse into nested function declarations inside this body (one level deep)
    if (bodyNode) {
      for (const stmt of bodyNode.namedChildren) {
        if (
          stmt.type === 'function_declaration' ||
          stmt.type === 'generator_function_declaration'
        ) {
          extractFunctionNode(stmt, containingClass, nodeId);
        } else if (
          stmt.type === 'lexical_declaration' ||
          stmt.type === 'variable_declaration'
        ) {
          extractArrowFunctions(stmt, containingClass, nodeId);
        }
      }
    }
  }

  /**
   * Extract arrow functions from a `lexical_declaration` / `variable_declaration`.
   * e.g. `const foo = (x) => x * 2;`
   *      `const bar = async (x) => { ... };`
   */
  function extractArrowFunctions(
    declNode: TSNode,
    containingClass: string | null,
    containingParentId: string | null
  ): void {
    for (const declarator of declNode.namedChildren) {
      if (declarator.type !== 'variable_declarator') continue;
      const nameNode = declarator.namedChildren.find(
        (c: TSNode) => c.type === 'identifier'
      );
      const valueNode = declarator.namedChildren.find(
        (c: TSNode) =>
          c.type === 'arrow_function' ||
          c.type === 'function' ||
          c.type === 'function_expression'
      );
      if (!nameNode || !valueNode) continue;
      const arrowName = nodeText(nameNode, code);
      extractArrowFunctionNode(valueNode, arrowName, containingClass, containingParentId, declNode);
    }
  }

  /**
   * Register an arrow_function / function_expression node.
   * `declNode` is the outer `const foo = ...` declaration for line number purposes.
   */
  function extractArrowFunctionNode(
    arrowNode: TSNode,
    funcName: string,
    containingClass: string | null,
    containingParentId: string | null,
    declNode: TSNode
  ): void {
    const nodeId = getId(`${prefix}_fn`);
    functionMap[funcName] = nodeId;

    const isAsync: boolean =
      arrowNode.namedChildren.some((c: TSNode) => c.type === 'async') ||
      nodeText(arrowNode, code).trimStart().startsWith('async ');

    // Arrow functions: params may be in `formal_parameters` or a plain `identifier`
    const paramsNode = arrowNode.namedChildren.find(
      (c: TSNode) => c.type === 'formal_parameters'
    );
    let paramList: string[] = [];
    if (paramsNode) {
      paramList = parseParams(paramsNode, code);
    } else {
      // Single bare param: `x => x * 2`
      const bareParam = arrowNode.namedChildren.find(
        (c: TSNode) => c.type === 'identifier'
      );
      if (bareParam) paramList = [nodeText(bareParam, code)];
    }

    // Return type annotation (TS)
    const retTypeNode = arrowNode.namedChildren.find(
      (c: TSNode) => c.type === 'type_annotation'
    );
    const returnType: string | null = retTypeNode
      ? nodeText(retTypeNode, code).replace(/^:\s*/, '').trim()
      : null;

    const bodyNode = getBody(arrowNode);
    const loopNestingDepth = computeLoopNestingDepth(bodyNode);
    const fnCode = nodeText(declNode, code).slice(0, 3000);
    const nodeType = containingClass ? 'method' : 'function';
    const lang = grammar === 'tsx' ? 'javascript' : 'typescript';

    nodes.push({
      id: nodeId,
      type: 'functionNode',
      data: {
        label: funcName,
        nodeType: nodeType as 'method' | 'function',
        containingClass: containingClass || null,
        containingParent: containingParentId || null,
        params: paramList,
        returnType,
        isAsync,
        lineNumber: startLine(declNode),
        code: fnCode,
        language: lang,
        loopNestingDepth,
      },
      position: { x: 0, y: 0 }
    });

    nodeAstMap[nodeId] = arrowNode;
    if (bodyNode) nodeBodyMap[nodeId] = bodyNode;

    // Membership edges
    if (containingClass && classMap[containingClass]) {
      edges.push({
        id: `edge_${classMap[containingClass]}_${nodeId}_member`,
        source: classMap[containingClass],
        target: nodeId,
        label: 'contains',
        type: 'smoothstep',
        style: { stroke: '#06b6d4', strokeWidth: 1.5 },
        markerEnd: { type: 'arrowclosed', color: '#06b6d4' },
        data: { edgeType: 'membership' }
      });
    }
    if (containingParentId) {
      edges.push({
        id: `edge_${containingParentId}_${nodeId}_nested`,
        source: containingParentId,
        target: nodeId,
        label: 'contains',
        type: 'smoothstep',
        style: { stroke: '#06b6d4', strokeWidth: 1.5, strokeDasharray: '4 2' },
        markerEnd: { type: 'arrowclosed', color: '#06b6d4' },
        data: { edgeType: 'membership' }
      });
    }

    // One-level-deep nested arrows inside the body
    if (bodyNode) {
      for (const stmt of bodyNode.namedChildren) {
        if (
          stmt.type === 'function_declaration' ||
          stmt.type === 'generator_function_declaration'
        ) {
          extractFunctionNode(stmt, containingClass, nodeId);
        } else if (
          stmt.type === 'lexical_declaration' ||
          stmt.type === 'variable_declaration'
        ) {
          extractArrowFunctions(stmt, containingClass, nodeId);
        }
      }
    }
  }

  // ── Walk the module root ──────────────────────────────────────────────────

  for (const child of tree.rootNode.namedChildren) {
    const inner = child.type === 'export_statement' ? unwrapExport(child) : child;

    if (
      inner.type === 'function_declaration' ||
      inner.type === 'generator_function_declaration'
    ) {
      extractFunctionNode(inner, null, null);
    } else if (
      inner.type === 'lexical_declaration' ||
      inner.type === 'variable_declaration'
    ) {
      extractArrowFunctions(inner, null, null);
    } else if (inner.type === 'class_declaration') {
      // Methods inside top-level classes
      const classNameNode = inner.namedChildren.find(
        (c: TSNode) => c.type === 'type_identifier' || c.type === 'identifier'
      );
      if (!classNameNode) continue;
      const className = nodeText(classNameNode, code);
      const bodyNode = inner.namedChildren.find((c: TSNode) => c.type === 'class_body');
      if (!bodyNode) continue;
      for (const stmt of bodyNode.namedChildren) {
        if (stmt.type !== 'method_definition') continue;

        // In tree-sitter-typescript, method_definition has formal_parameters
        // and statement_block as DIRECT children — no intermediate 'function' node.
        const methodNameNode = stmt.namedChildren.find(
          (c: TSNode) =>
            c.type === 'property_identifier' ||
            c.type === 'computed_property_name' ||
            c.type === 'identifier' ||
            c.type === 'private_property_identifier'
        );
        if (!methodNameNode) continue;
        const methodName = nodeText(methodNameNode, code);

        const nodeId = getId(`${prefix}_fn`);
        functionMap[methodName] = nodeId;

        // async modifier may be a non-named child token before the name
        const isAsync: boolean =
          stmt.children.some((c: TSNode) => c.type === 'async') ||
          nodeText(stmt, code).trimStart().startsWith('async ');

        // formal_parameters is a direct child of method_definition
        const paramsNode = stmt.namedChildren.find(
          (c: TSNode) => c.type === 'formal_parameters'
        );
        const paramList = parseParams(paramsNode, code);

        // Return type annotation (TypeScript)
        const retTypeNode = stmt.namedChildren.find(
          (c: TSNode) => c.type === 'type_annotation'
        );
        const returnType: string | null = retTypeNode
          ? nodeText(retTypeNode, code).replace(/^:\s*/, '').trim()
          : null;

        // statement_block is a direct child of method_definition
        const methodBodyNode = stmt.namedChildren.find(
          (c: TSNode) => c.type === 'statement_block'
        ) ?? null;
        const loopNestingDepth = computeLoopNestingDepth(methodBodyNode);
        const lang = grammar === 'tsx' ? 'javascript' : 'typescript';

        nodes.push({
          id: nodeId,
          type: 'functionNode',
          data: {
            label: methodName,
            nodeType: 'method',
            containingClass: className,
            containingParent: null,
            params: paramList,
            returnType,
            isAsync,
            lineNumber: startLine(stmt),
            code: nodeText(stmt, code).slice(0, 3000),
            language: lang,
            loopNestingDepth,
          },
          position: { x: 0, y: 0 }
        });

        nodeAstMap[nodeId] = stmt;
        if (methodBodyNode) nodeBodyMap[nodeId] = methodBodyNode;

        if (classMap[className]) {
          edges.push({
            id: `edge_${classMap[className]}_${nodeId}_member`,
            source: classMap[className],
            target: nodeId,
            label: 'contains',
            type: 'smoothstep',
            style: { stroke: '#06b6d4', strokeWidth: 1.5 },
            markerEnd: { type: 'arrowclosed', color: '#06b6d4' },
            data: { edgeType: 'membership' }
          });
        }

        // Nested functions inside methods
        if (methodBodyNode) {
          for (const mstmt of methodBodyNode.namedChildren) {
            if (
              mstmt.type === 'function_declaration' ||
              mstmt.type === 'generator_function_declaration'
            ) {
              extractFunctionNode(mstmt, className, nodeId);
            } else if (
              mstmt.type === 'lexical_declaration' ||
              mstmt.type === 'variable_declaration'
            ) {
              extractArrowFunctions(mstmt, className, nodeId);
            }
          }
        }
      }
    }
  }

  // ── Pass 3: Call edges + recursion detection ────────────────────────────────

  Object.entries(functionMap).forEach(([callerName, callerId]) => {
    const astNode = nodeAstMap[callerId];
    if (!astNode) return;

    // Build set of nested body nodes so we don't descend into them
    const ownBody = nodeBodyMap[callerId];
    const nestedBodies = new Set<TSNode>();
    if (ownBody) {
      for (const stmt of ownBody.namedChildren) {
        let body: TSNode | null = null;
        if (
          stmt.type === 'function_declaration' ||
          stmt.type === 'generator_function_declaration'
        ) {
          body = getBody(stmt);
        } else if (
          stmt.type === 'lexical_declaration' ||
          stmt.type === 'variable_declaration'
        ) {
          for (const decl of stmt.namedChildren) {
            if (decl.type !== 'variable_declarator') continue;
            const val = decl.namedChildren.find(
              (c: TSNode) =>
                c.type === 'arrow_function' ||
                c.type === 'function' ||
                c.type === 'function_expression'
            );
            if (val) body = getBody(val);
          }
        }
        if (body) nestedBodies.add(body);
      }
    }

    const callees = collectCallees(astNode, code, nestedBodies);
    const seen = new Set<string>();
    callees.forEach(callee => {
      if (seen.has(callee)) return;
      const calleeId = functionMap[callee];
      if (!calleeId) return;
      seen.add(callee);

      if (callee === callerName || calleeId === callerId) {
        // Direct recursion — flag the node
        const node = nodes.find(n => n.id === callerId);
        if (node) node.data.isRecursive = true;
      } else {
        edges.push({
          id: `edge_${callerId}_${calleeId}_call`,
          source: callerId,
          target: calleeId,
          label: 'calls',
          type: 'default',
          animated: true,
          style: { stroke: '#f59e0b', strokeWidth: 1.5 },
          markerEnd: { type: 'arrowclosed', color: '#f59e0b' },
          data: { edgeType: 'call' }
        });
      }
    });
  });

  // ── Pass 4: Import nodes ───────────────────────────────────────────────────
  //
  // ESM: import { x } from './y'  /  import y from './y'  /  import * as y from './y'
  // CJS: const x = require('./y')  /  require('./y')

  for (const child of tree.rootNode.namedChildren) {
    if (child.type === 'import_statement') {
      // Extract the module specifier (the string after `from`)
      const sourceNode = child.namedChildren.find(
        (c: TSNode) => c.type === 'string'
      );
      const modulePath = sourceNode
        ? nodeText(sourceNode, code).replace(/^['"]|['"]$/g, '')
        : '';

      // Find named imports
      const importClause = child.namedChildren.find(
        (c: TSNode) => c.type === 'import_clause'
      );
      const importedNames: string[] = [];
      if (importClause) {
        // Default import: `import Foo from '...'`
        const defId = importClause.namedChildren.find(
          (c: TSNode) => c.type === 'identifier'
        );
        if (defId) importedNames.push(nodeText(defId, code));

        // Named imports: `import { a, b } from '...'`
        const namedImports = importClause.namedChildren.find(
          (c: TSNode) => c.type === 'named_imports'
        );
        if (namedImports) {
          for (const spec of namedImports.namedChildren) {
            if (spec.type === 'import_specifier') {
              const specId = spec.namedChildren.find(
                (c: TSNode) => c.type === 'identifier'
              );
              if (specId) importedNames.push(nodeText(specId, code));
            }
          }
        }

        // Namespace import: `import * as ns from '...'`
        const nsImport = importClause.namedChildren.find(
          (c: TSNode) => c.type === 'namespace_import'
        );
        if (nsImport) {
          const nsId = nsImport.namedChildren.find(
            (c: TSNode) => c.type === 'identifier'
          );
          if (nsId) importedNames.push('* as ' + nodeText(nsId, code));
        }
      }

      // Build label: prefer module path stem for cross-file linking
      const stem = modulePath.split('/').pop()?.replace(/\.[jt]sx?$/, '') ?? modulePath;
      const label = importedNames.length > 0
        ? (modulePath ? `${stem}.${importedNames[0]}` : importedNames[0])
        : stem;

      const nid = getId(`${prefix}_imp`);
      nodes.push({
        id: nid,
        type: 'functionNode',
        data: {
          label,
          nodeType: 'import',
          params: [],
          lineNumber: startLine(child),
          code: nodeText(child, code),
          language: grammar === 'tsx' ? 'javascript' : 'typescript'
        },
        position: { x: 0, y: 0 }
      });
    }
  }

  // CJS require() calls at top level (e.g. `const x = require('./y')`)
  for (const child of tree.rootNode.namedChildren) {
    if (
      child.type !== 'lexical_declaration' &&
      child.type !== 'variable_declaration' &&
      child.type !== 'expression_statement'
    ) continue;

    walk(child, (node): boolean | void => {
      if (node.type !== 'call_expression') return;
      const callee = node.namedChildren[0];
      if (!callee || nodeText(callee, code) !== 'require') return false;
      const argsNode = node.namedChildren.find(
        (c: TSNode) => c.type === 'arguments'
      );
      if (!argsNode) return false;
      const strArg = argsNode.namedChildren.find(
        (c: TSNode) => c.type === 'string'
      );
      if (!strArg) return false;
      const modulePath = nodeText(strArg, code).replace(/^['"]|['"]$/g, '');
      const stem = modulePath.split('/').pop()?.replace(/\.[jt]sx?$/, '') ?? modulePath;
      const nid = getId(`${prefix}_req`);
      nodes.push({
        id: nid,
        type: 'functionNode',
        data: {
          label: stem,
          nodeType: 'import',
          params: [],
          lineNumber: startLine(child),
          code: nodeText(child, code),
          language: grammar === 'tsx' ? 'javascript' : 'typescript'
        },
        position: { x: 0, y: 0 }
      });
      return false; // don't recurse further into require() args
    });
  }

  return { nodes, edges };
}

module.exports = { parseJavaScript };
