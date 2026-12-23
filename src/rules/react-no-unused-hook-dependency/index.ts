import { createRule } from '@/utils/create-eslint-rule';
import { getImportSource, isGlobalReference, unwrapExpression } from '@/utils/ast';
import { getAllScopeRefs, getHookCalleeName, isHookName } from '@/utils/react-hooks';
import type { EffectCallback, FunctionNode } from '@/utils/react-hooks';
import { AST_NODE_TYPES } from '@typescript-eslint/types';
import type { TSESTree } from '@typescript-eslint/types';
import { TSESLint, ASTUtils } from '@typescript-eslint/utils';

type PathSegment =
  | { readonly kind: 'static', readonly key: string }
  | { readonly kind: 'dynamic' };

interface DepTarget {
  readonly reportNode: TSESTree.Node,
  readonly root: TSESTree.Identifier,
  readonly segments: readonly PathSegment[]
}

interface HookCallParts {
  readonly hookName: string,
  readonly isEffect: boolean,
  readonly callback: EffectCallback,
  readonly deps: TSESTree.ArrayExpression
}

const PURE_COERCION_GLOBALS = new Set(['Boolean', 'String', 'Number']);

function getHookCallParts(node: TSESTree.CallExpression): HookCallParts | null {
  const hookName = getHookCalleeName(node);
  if (hookName == null || !isHookName(hookName)) return null;

  let callbackIndex: number;
  let depsIndex: number;
  let isEffect = false;

  if (hookName.endsWith('Effect')) {
    callbackIndex = 0;
    depsIndex = 1;
    isEffect = true;
  } else if (hookName.endsWith('Memo') || hookName.endsWith('Callback')) {
    callbackIndex = 0;
    depsIndex = 1;
  } else if (hookName === 'useImperativeHandle') {
    callbackIndex = 1;
    depsIndex = 2;
  } else {
    return null;
  }

  if (node.arguments.length <= depsIndex) return null;
  const callbackArg = node.arguments[callbackIndex];
  const depsArg = node.arguments[depsIndex];

  if (!ASTUtils.isFunction(callbackArg) || depsArg.type !== AST_NODE_TYPES.ArrayExpression) {
    return null;
  }

  return { hookName, isEffect, callback: callbackArg, deps: depsArg };
}

function getFunctionScope(
  sourceCode: TSESLint.SourceCode,
  fnNode: FunctionNode
): TSESLint.Scope.Scope | null {
  const acquired = sourceCode.scopeManager?.acquire(fnNode);
  if (acquired != null) return acquired;
  const scope = sourceCode.getScope(fnNode);
  if (scope.block === fnNode) return scope;
  return scope.childScopes.find((s) => s.block === fnNode) ?? null;
}

function isDeclaredInside(
  variable: TSESLint.Scope.Variable,
  outerScope: TSESLint.Scope.Scope
): boolean {
  let current: TSESLint.Scope.Scope | null = variable.scope;
  while (current != null) {
    if (current === outerScope) return true;
    current = current.upper;
  }
  return false;
}

function extractMemberPath(
  node: TSESTree.Expression
): { root: TSESTree.Identifier, segments: PathSegment[] } | null {
  const segments: PathSegment[] = [];
  let current = unwrapExpression(node);

  while (current.type === AST_NODE_TYPES.MemberExpression) {
    const propName = ASTUtils.getPropertyName(current);
    segments.push(
      propName == null
        ? { kind: 'dynamic' }
        : { kind: 'static', key: propName }
    );
    current = unwrapExpression(current.object);
  }

  if (current.type !== AST_NODE_TYPES.Identifier) return null;
  segments.reverse();
  return { root: current, segments };
}

function getMemberRootExpression(node: TSESTree.Expression): TSESTree.Expression {
  let current = unwrapExpression(node);
  while (current.type === AST_NODE_TYPES.MemberExpression) {
    current = unwrapExpression(current.object);
  }
  return current;
}

function collectDepTargets(
  sourceCode: TSESLint.SourceCode,
  node: TSESTree.Expression,
  targets: DepTarget[]
): void {
  const expr = unwrapExpression(node);

  switch (expr.type) {
    case AST_NODE_TYPES.Identifier: {
      targets.push({ reportNode: expr, root: expr, segments: [] });
      return;
    }
    case AST_NODE_TYPES.MemberExpression: {
      const path = extractMemberPath(expr);
      if (path == null) {
        collectDepTargets(sourceCode, getMemberRootExpression(expr), targets);
      } else {
        targets.push({ reportNode: expr, root: path.root, segments: path.segments });
      }
      return;
    }
    case AST_NODE_TYPES.CallExpression:
    case AST_NODE_TYPES.NewExpression: {
      for (let i = 0, len = expr.arguments.length; i < len; i++) {
        const arg = expr.arguments[i];
        collectDepTargets(
          sourceCode,
          arg.type === AST_NODE_TYPES.SpreadElement ? arg.argument : arg,
          targets
        );
      }
      const callee = unwrapExpression(expr.callee);
      if (callee.type === AST_NODE_TYPES.MemberExpression) {
        const receiver = unwrapExpression(callee.object);
        const receiverRoot = getMemberRootExpression(receiver);
        const isStaticNamespace = receiverRoot.type === AST_NODE_TYPES.Identifier
          && (isGlobalReference(sourceCode, receiverRoot) || getImportSource(sourceCode, receiverRoot) != null);
        if (!isStaticNamespace) {
          collectDepTargets(sourceCode, receiver, targets);
        }
      } else if (expr.arguments.length === 0 && !isGlobalReference(sourceCode, callee)) {
        collectDepTargets(sourceCode, callee, targets);
      }
      return;
    }
    case AST_NODE_TYPES.UnaryExpression:
    case AST_NODE_TYPES.AwaitExpression: {
      collectDepTargets(sourceCode, expr.argument, targets);
      return;
    }
    case AST_NODE_TYPES.BinaryExpression:
    case AST_NODE_TYPES.LogicalExpression:
    case AST_NODE_TYPES.AssignmentExpression: {
      if (expr.left.type !== AST_NODE_TYPES.PrivateIdentifier) {
        collectDepTargets(sourceCode, expr.left, targets);
      }
      collectDepTargets(sourceCode, expr.right, targets);
      return;
    }
    case AST_NODE_TYPES.ConditionalExpression: {
      collectDepTargets(sourceCode, expr.test, targets);
      collectDepTargets(sourceCode, expr.consequent, targets);
      collectDepTargets(sourceCode, expr.alternate, targets);
      return;
    }
    case AST_NODE_TYPES.TemplateLiteral:
    case AST_NODE_TYPES.SequenceExpression: {
      for (let i = 0, len = expr.expressions.length; i < len; i++) {
        collectDepTargets(sourceCode, expr.expressions[i], targets);
      }
      return;
    }
    case AST_NODE_TYPES.TaggedTemplateExpression: {
      for (let i = 0, len = expr.quasi.expressions.length; i < len; i++) {
        collectDepTargets(sourceCode, expr.quasi.expressions[i], targets);
      }
      return;
    }
    case AST_NODE_TYPES.ArrayExpression: {
      for (let i = 0, len = expr.elements.length; i < len; i++) {
        const el = expr.elements[i];
        if (el == null) continue;
        collectDepTargets(
          sourceCode,
          el.type === AST_NODE_TYPES.SpreadElement ? el.argument : el,
          targets
        );
      }
      return;
    }
    case AST_NODE_TYPES.ObjectExpression: {
      for (let i = 0, len = expr.properties.length; i < len; i++) {
        const prop = expr.properties[i];
        if (prop.type === AST_NODE_TYPES.SpreadElement) {
          collectDepTargets(sourceCode, prop.argument, targets);
          continue;
        }
        if (prop.computed) {
          collectDepTargets(sourceCode, prop.key, targets);
        }
        if (
          prop.value.type !== AST_NODE_TYPES.AssignmentPattern
          && prop.value.type !== AST_NODE_TYPES.TSEmptyBodyFunctionExpression
        ) {
          collectDepTargets(sourceCode, prop.value, targets);
        }
      }
      break;
    }
    default:
      break;
  }
}

function isWrapperParent(node: TSESTree.Node): boolean {
  return node.type === AST_NODE_TYPES.TSAsExpression
    || node.type === AST_NODE_TYPES.TSNonNullExpression
    || node.type === AST_NODE_TYPES.TSTypeAssertion
    || node.type === AST_NODE_TYPES.TSSatisfiesExpression
    || node.type === AST_NODE_TYPES.ChainExpression;
}

function isInTypeQuery(node: TSESTree.Node): boolean {
  let current: TSESTree.Node | undefined = node.parent;
  while (current != null) {
    if (current.type === AST_NODE_TYPES.TSTypeQuery) return true;
    if (current.type === AST_NODE_TYPES.TSQualifiedName) {
      current = current.parent;
      continue;
    }
    return false;
  }
  return false;
}

// `eslint-scope` (plain JS) omits `isValueReference`, leaving it `undefined`,
// whereas `@typescript-eslint/scope-manager` sets it to `false` for type-only refs.
function isRuntimeReadRef(ref: TSESLint.Scope.Reference): boolean {
  return (ref as { isValueReference?: boolean }).isValueReference !== false
    && ref.isRead()
    && !isInTypeQuery(ref.identifier);
}

function isPureUnaryOperator(operator: string): boolean {
  return operator === '!'
    || operator === '+'
    || operator === '-'
    || operator === '~'
    || operator === 'typeof';
}

function isDirectlyDiscarded(node: TSESTree.Node): boolean {
  let expr = node;
  while (expr.parent != null) {
    const parent = expr.parent;
    if (isWrapperParent(parent)) {
      expr = parent;
      continue;
    }
    if (parent.type === AST_NODE_TYPES.UnaryExpression && parent.operator === 'void') {
      return true;
    }
    if (parent.type === AST_NODE_TYPES.SequenceExpression) {
      if (expr !== parent.expressions.at(-1)) return true;
      expr = parent;
      continue;
    }
    return parent.type === AST_NODE_TYPES.ExpressionStatement && parent.expression === expr;
  }
  return false;
}

function resolvePlainLocalFunction(
  variable: TSESLint.Scope.Variable
): FunctionNode | null {
  if (variable.defs.length !== 1) return null;
  const def = variable.defs[0];

  let fnNode: FunctionNode | null = null;
  if (def.type === TSESLint.Scope.DefinitionType.FunctionName) {
    fnNode = def.node as FunctionNode;
  } else if (def.type === TSESLint.Scope.DefinitionType.Variable && def.node.init != null) {
    const init = unwrapExpression(def.node.init);
    if (ASTUtils.isFunction(init)) {
      fnNode = init;
    }
  }

  if (fnNode == null) return null;

  for (let i = 0, len = variable.references.length; i < len; i++) {
    const ref = variable.references[i];
    if (ref.isWrite() && ref.identifier !== def.name) return null;
  }

  return fnNode;
}

interface ReachableRefs {
  readonly byVar: Map<TSESLint.Scope.Variable, TSESLint.Scope.Reference[]>,
  readonly unresolvedByName: Map<string, TSESLint.Scope.Reference[]>,
  readonly rootScopes: Set<TSESLint.Scope.Scope>
}

function collectReachableRefs(
  sourceCode: TSESLint.SourceCode,
  callback: EffectCallback,
  callbackScope: TSESLint.Scope.Scope
): ReachableRefs {
  const byVar = new Map<TSESLint.Scope.Variable, TSESLint.Scope.Reference[]>();
  const unresolvedByName = new Map<string, TSESLint.Scope.Reference[]>();
  const rootScopes = new Set<TSESLint.Scope.Scope>([callbackScope]);
  const visitedFunctions = new Set<FunctionNode>([callback]);
  const stack: TSESLint.Scope.Scope[] = [callbackScope];

  while (stack.length > 0) {
    const currentScope = stack.pop()!;
    for (const ref of getAllScopeRefs(currentScope)) {
      if (ref.resolved == null) {
        const name = ref.identifier.name;
        let list = unresolvedByName.get(name);
        if (list == null) {
          list = [];
          unresolvedByName.set(name, list);
        }
        list.push(ref);
      } else {
        let list = byVar.get(ref.resolved);
        if (list == null) {
          list = [];
          byVar.set(ref.resolved, list);
        }
        list.push(ref);

        if (isRuntimeReadRef(ref) && !isDirectlyDiscarded(ref.identifier)) {
          const localFn = resolvePlainLocalFunction(ref.resolved);
          if (localFn != null && !visitedFunctions.has(localFn)) {
            visitedFunctions.add(localFn);
            const fnScope = getFunctionScope(sourceCode, localFn);
            if (fnScope != null) {
              rootScopes.add(fnScope);
              stack.push(fnScope);
            }
          }
        }
      }
    }
  }

  return { byVar, unresolvedByName, rootScopes };
}

function createUsageChecker(
  sourceCode: TSESLint.SourceCode,
  reachable: ReachableRefs
) {
  function isLocalToReachableScopes(variable: TSESLint.Scope.Variable): boolean {
    for (const rootScope of reachable.rootScopes) {
      if (isDeclaredInside(variable, rootScope)) return true;
    }
    return false;
  }

  function isResultDiscarded(
    node: TSESTree.Node,
    visitedVars: Set<TSESLint.Scope.Variable>
  ): boolean {
    let expr = node;
    while (expr.parent != null) {
      const parent = expr.parent;
      if (isWrapperParent(parent)) {
        expr = parent;
        continue;
      }
      if (parent.type === AST_NODE_TYPES.UnaryExpression) {
        if (parent.operator === 'void') return true;
        if (isPureUnaryOperator(parent.operator)) {
          expr = parent;
          continue;
        }
        return false;
      }
      if (parent.type === AST_NODE_TYPES.BinaryExpression) {
        expr = parent;
        continue;
      }
      if (
        parent.type === AST_NODE_TYPES.CallExpression
        && parent.arguments.length === 1
        && parent.arguments[0] === expr
        && parent.callee.type === AST_NODE_TYPES.Identifier
        && PURE_COERCION_GLOBALS.has(parent.callee.name)
        && isGlobalReference(sourceCode, parent.callee)
      ) {
        expr = parent;
        continue;
      }
      if (parent.type === AST_NODE_TYPES.SequenceExpression) {
        if (expr !== parent.expressions.at(-1)) return true;
        expr = parent;
        continue;
      }
      if (parent.type === AST_NODE_TYPES.ExpressionStatement && parent.expression === expr) {
        return true;
      }
      if (parent.type === AST_NODE_TYPES.VariableDeclarator && parent.init === expr) {
        return !isPatternCovering(parent.id, [], visitedVars);
      }
      if (
        parent.type === AST_NODE_TYPES.AssignmentExpression
        && parent.operator === '='
        && parent.right === expr
        && parent.left.type === AST_NODE_TYPES.Identifier
      ) {
        const targetVar = ASTUtils.findVariable(sourceCode.getScope(parent.left), parent.left.name);
        if (targetVar != null && isLocalToReachableScopes(targetVar)) {
          return !isVariableUsed(targetVar, parent.left.name, [], visitedVars);
        }
        return false;
      }
      return false;
    }
    return false;
  }

  function isPatternCovering(
    initialPattern: TSESTree.Node,
    initialSegments: readonly PathSegment[],
    visitedVars: Set<TSESLint.Scope.Variable>
  ): boolean {
    let pattern = initialPattern;
    let remainingSegments = initialSegments;

    while (true) {
      switch (pattern.type) {
        case AST_NODE_TYPES.Identifier: {
          const variable = ASTUtils.findVariable(sourceCode.getScope(pattern), pattern.name);
          if (variable == null) return false;
          return isVariableUsed(variable, pattern.name, remainingSegments, visitedVars);
        }
        case AST_NODE_TYPES.AssignmentPattern:
          pattern = pattern.left;
          continue;
        case AST_NODE_TYPES.RestElement:
          pattern = pattern.argument;
          continue;
        case AST_NODE_TYPES.ObjectPattern: {
          const first = remainingSegments.at(0);
          if (first == null || first.kind === 'dynamic') {
            const nextSegments = first == null ? [] : remainingSegments.slice(1);
            for (let i = 0, len = pattern.properties.length; i < len; i++) {
              const prop = pattern.properties[i];
              if (prop.type === AST_NODE_TYPES.RestElement) {
                if (isPatternCovering(prop.argument, remainingSegments, visitedVars)) return true;
              } else if (isPatternCovering(prop.value, nextSegments, visitedVars)) {
                return true;
              }
            }
            return false;
          }

          const targetKey = first.key;
          const nextSegments = remainingSegments.slice(1);
          let matchedStatic = false;
          let restElement: TSESTree.RestElement | null = null;

          for (let i = 0, len = pattern.properties.length; i < len; i++) {
            const prop = pattern.properties[i];
            if (prop.type === AST_NODE_TYPES.RestElement) {
              restElement = prop;
              continue;
            }
            const propName = ASTUtils.getPropertyName(prop);
            if (propName === targetKey) {
              matchedStatic = true;
              if (isPatternCovering(prop.value, nextSegments, visitedVars)) return true;
            } else if (propName == null && isPatternCovering(prop.value, nextSegments, visitedVars)) {
              return true;
            }
          }

          if (!matchedStatic && restElement != null) {
            pattern = restElement.argument;
            continue;
          }
          return false;
        }
        case AST_NODE_TYPES.ArrayPattern: {
          const first = remainingSegments.at(0);
          if (first == null || first.kind === 'dynamic') {
            const nextSegments = first == null ? [] : remainingSegments.slice(1);
            for (let i = 0, len = pattern.elements.length; i < len; i++) {
              const el = pattern.elements[i];
              if (el == null) continue;
              if (el.type === AST_NODE_TYPES.RestElement) {
                if (isPatternCovering(el.argument, remainingSegments, visitedVars)) return true;
              } else if (isPatternCovering(el, nextSegments, visitedVars)) {
                return true;
              }
            }
            return false;
          }

          const idx = Number(first.key);
          if (!Number.isSafeInteger(idx) || idx < 0 || String(idx) !== first.key) {
            return false;
          }

          let matchedEl: TSESTree.DestructuringPattern | null = null;
          let matchedNextSegments = remainingSegments;
          for (let i = 0, len = pattern.elements.length; i < len; i++) {
            const el = pattern.elements[i];
            if (el == null) continue;
            if (el.type === AST_NODE_TYPES.RestElement) {
              if (i <= idx) {
                matchedEl = el.argument;
              }
              break;
            }
            if (i === idx) {
              matchedEl = el;
              matchedNextSegments = remainingSegments.slice(1);
              break;
            }
          }
          if (matchedEl != null) {
            pattern = matchedEl;
            remainingSegments = matchedNextSegments;
            continue;
          }
          return false;
        }
        default:
          return false;
      }
    }
  }

  function isRefCovering(
    idNode: TSESTree.Identifier | TSESTree.JSXIdentifier,
    depSegments: readonly PathSegment[],
    visitedVars: Set<TSESLint.Scope.Variable>
  ): boolean {
    const refSegments: PathSegment[] = [];
    let current: TSESTree.Node = idNode;

    while (current.parent != null) {
      const parent: TSESTree.Node = current.parent;
      if (isWrapperParent(parent)) {
        current = parent;
        continue;
      }
      if (parent.type === AST_NODE_TYPES.MemberExpression && parent.object === current) {
        const propName = ASTUtils.getPropertyName(parent);
        refSegments.push(
          propName == null
            ? { kind: 'dynamic' }
            : { kind: 'static', key: propName }
        );
        current = parent;
        continue;
      }
      if (parent.type === AST_NODE_TYPES.JSXMemberExpression && parent.object === current) {
        refSegments.push({ kind: 'static', key: parent.property.name });
        current = parent;
        continue;
      }
      break;
    }

    const minLen = Math.min(depSegments.length, refSegments.length);
    for (let i = 0; i < minLen; i++) {
      const depSeg = depSegments[i];
      const refSeg = refSegments[i];
      if (depSeg.kind === 'static' && refSeg.kind === 'static' && depSeg.key !== refSeg.key) {
        return false;
      }
    }

    const remainingSegments = refSegments.length < depSegments.length
      ? depSegments.slice(refSegments.length)
      : [];

    // Write-only assignment to the member path itself (`obj.prop = 1` does not read `obj.prop`)
    if (
      depSegments.length > 0
      && refSegments.length <= depSegments.length
      && current.parent?.type === AST_NODE_TYPES.AssignmentExpression
      && current.parent.operator === '='
      && current.parent.left === current
    ) {
      return false;
    }

    let expr: TSESTree.Node = current;
    while (expr.parent != null) {
      const parent = expr.parent;
      if (isWrapperParent(parent)) {
        expr = parent;
        continue;
      }
      if (parent.type === AST_NODE_TYPES.UnaryExpression) {
        if (parent.operator === 'void') return false;
        if (isPureUnaryOperator(parent.operator)) {
          return !isResultDiscarded(parent, visitedVars);
        }
        break;
      }
      if (parent.type === AST_NODE_TYPES.BinaryExpression) {
        return !isResultDiscarded(parent, visitedVars);
      }
      if (
        parent.type === AST_NODE_TYPES.CallExpression
        && parent.arguments.length === 1
        && parent.arguments[0] === expr
        && parent.callee.type === AST_NODE_TYPES.Identifier
        && PURE_COERCION_GLOBALS.has(parent.callee.name)
        && isGlobalReference(sourceCode, parent.callee)
      ) {
        return !isResultDiscarded(parent, visitedVars);
      }
      if (parent.type === AST_NODE_TYPES.SequenceExpression) {
        if (expr !== parent.expressions.at(-1)) return false;
        expr = parent;
        continue;
      }
      if (parent.type === AST_NODE_TYPES.ExpressionStatement && parent.expression === expr) {
        return false;
      }
      if (parent.type === AST_NODE_TYPES.VariableDeclarator && parent.init === expr) {
        return isPatternCovering(parent.id, remainingSegments, visitedVars);
      }
      if (
        parent.type === AST_NODE_TYPES.AssignmentExpression
        && parent.operator === '='
        && parent.right === expr
        && parent.left.type === AST_NODE_TYPES.Identifier
      ) {
        const targetVar = ASTUtils.findVariable(sourceCode.getScope(parent.left), parent.left.name);
        if (targetVar != null && isLocalToReachableScopes(targetVar)) {
          return isVariableUsed(targetVar, parent.left.name, remainingSegments, visitedVars);
        }
        return true;
      }
      break;
    }

    return true;
  }

  function isVariableUsed(
    variable: TSESLint.Scope.Variable | null,
    name: string,
    depSegments: readonly PathSegment[],
    visitedVars: Set<TSESLint.Scope.Variable>
  ): boolean {
    if (variable != null) {
      if (visitedVars.has(variable)) return false;
      const refs = reachable.byVar.get(variable);
      if (refs == null) return false;

      visitedVars.add(variable);
      for (let i = 0, len = refs.length; i < len; i++) {
        const ref = refs[i];
        if (!isRuntimeReadRef(ref)) continue;
        if (isRefCovering(ref.identifier, depSegments, visitedVars)) {
          visitedVars.delete(variable);
          return true;
        }
      }
      visitedVars.delete(variable);
      return false;
    }

    const refs = reachable.unresolvedByName.get(name);
    if (refs == null) return false;

    for (let i = 0, len = refs.length; i < len; i++) {
      const ref = refs[i];
      if (!isRuntimeReadRef(ref)) continue;
      if (isRefCovering(ref.identifier, depSegments, visitedVars)) {
        return true;
      }
    }
    return false;
  }

  return isVariableUsed;
}

export type MessageId = 'unusedEffectDependency' | 'unusedHookDependency';

export default createRule({
  name: 'react-no-unused-hook-dependency',
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow unused variables in React hook dependency arrays.'
    },
    messages: {
      unusedEffectDependency:
        '\'{{name}}\' is listed in the dependency array of \'{{hookName}}\' but is never used in the effect callback. Do not re-run an effect by watching an unused trigger or key — invoke the callback directly in the event listener or handler at the source of the change instead.',
      unusedHookDependency:
        '\'{{name}}\' is listed in the dependency array of \'{{hookName}}\' but is never used in the callback. Remove it from the dependency array, or move side-effect logic to the event listener or handler at the source of the change instead of watching.'
    },
    schema: []
  },
  create(context) {
    const { sourceCode } = context;

    return {
      CallExpression(node) {
        const parts = getHookCallParts(node);
        if (parts == null || parts.deps.elements.length === 0) return;

        const callbackScope = getFunctionScope(sourceCode, parts.callback);
        if (callbackScope == null) return;

        const reachable = collectReachableRefs(sourceCode, parts.callback, callbackScope);
        const isVariableUsed = createUsageChecker(sourceCode, reachable);
        const messageId: MessageId = parts.isEffect
          ? 'unusedEffectDependency'
          : 'unusedHookDependency';

        for (let i = 0, len = parts.deps.elements.length; i < len; i++) {
          const element = parts.deps.elements[i];
          if (element == null || element.type === AST_NODE_TYPES.SpreadElement) continue;

          const targets: DepTarget[] = [];
          collectDepTargets(sourceCode, element, targets);

          for (let j = 0, targetsLen = targets.length; j < targetsLen; j++) {
            const target = targets[j];
            const variable = ASTUtils.findVariable(sourceCode.getScope(target.root), target.root.name);
            if (!isVariableUsed(variable, target.root.name, target.segments, new Set())) {
              context.report({
                node: target.reportNode,
                messageId,
                data: {
                  name: sourceCode.getText(target.reportNode),
                  hookName: parts.hookName
                }
              });
            }
          }
        }
      }
    };
  }
});
