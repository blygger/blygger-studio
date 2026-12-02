import ts from 'typescript';

const unknown = Symbol('unresolved configuration');
const programWrites = new WeakMap();
const pollingFields = ['refetchInterval', 'refetchOnWindowFocus', 'refetchIntervalInBackground'];
const configurationFields = new Set([...pollingFields, 'queryClient', 'defaultOptions', 'queries']);
const unknownPolling = () => pollingFields.map(name => [name, unknown]);
const unknownConfiguration = () => [...configurationFields].map(name => [name, unknown]);
const unwrap = node => {
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isTypeAssertionExpression(node))) node = node.expression;
  return node;
};

/** Resolve configuration data, never execute application code. Later spreads
 * and properties win, just as they do at the collection's receiving call. */
export default {
  meta: { type: 'problem', schema: [], messages: {
    focus: 'Polling collections must refresh on focus (refetchOnWindowFocus: true or "always") and must not enable refetchIntervalInBackground. Make shared defaults and overrides statically verifiable.',
  } },
  create(context) {
    return { Program() {
      const text = context.sourceCode.text;
      const filename = context.filename;
      const options = { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.ReactJSX, skipLibCheck: true };
      const host = ts.createCompilerHost(options), original = host.getSourceFile.bind(host);
      host.getSourceFile = (path, language, ...args) => path === filename ? ts.createSourceFile(path, text, language, true) : original(path, language, ...args);
      const program = context.sourceCode.parserServices.program ?? ts.createProgram([filename], options, host);
      const checker = program.getTypeChecker(), file = program.getSourceFile(filename);
      function declaration(node) {
        let symbol = checker.getSymbolAtLocation(node);
        if (symbol?.valueDeclaration && ts.isShorthandPropertyAssignment(symbol.valueDeclaration)) symbol = checker.getShorthandAssignmentValueSymbol(symbol.valueDeclaration);
        if (symbol?.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
        return symbol?.valueDeclaration;
      }
      function callable(expression) {
        const fn = declaration(expression);
        return fn && ('initializer' in fn ? unwrap(fn.initializer) : fn);
      }
      function primitiveCopy(type, seen = new Set()) {
        if (!type || seen.has(type)) return false;
        seen = new Set([...seen, type]);
        if (type.flags & (ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BigIntLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.ESSymbolLike | ts.TypeFlags.EnumLike | ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.Never)) return true;
        if (type.isUnion()) return type.types.every(part => primitiveCopy(part, seen));
        if (type.isIntersection()) return type.types.some(part => primitiveCopy(part, seen));
        const constraint = checker.getBaseConstraintOfType(type);
        return !!constraint && constraint !== type && primitiveCopy(constraint, seen);
      }
      // An initializer is evidence only while its binding and object aliases
      // remain unchanged. Propagate writes and escapes back through aliases;
      // do not try to execute control flow or infer the value after a write.
      function writtenDeclarations() {
        if (programWrites.has(program)) return programWrites.get(program);
        const written = new Set(), calls = [], writes = [], assigned = new Map(), markedExpressions = [new Set(), new Set()];
        function connect(left, right) {
          left = unwrap(left);
          if (ts.isPropertyAccessExpression(left) || ts.isElementAccessExpression(left)) connect(left.expression, right);
          else if (ts.isIdentifier(left)) {
            const target = declaration(left);
            if (target) assigned.set(target, [...(assigned.get(target) ?? []), right]);
          } else ts.forEachChild(left, child => connect(child, right));
        }
        function mark(expression, escape = false) {
          expression = unwrap(expression);
          const visited = markedExpressions[Number(escape)];
          if (!expression || visited.has(expression)) return;
          visited.add(expression);
          if (escape && (ts.isIdentifier(expression) || ts.isPropertyAccessExpression(expression) || ts.isElementAccessExpression(expression)) && primitiveCopy(checker.getTypeAtLocation(expression))) return;
          if (ts.isFunctionLike(expression) || ts.isNewExpression(expression)) return;
          if (ts.isCallExpression(expression)) {
            if (isPackageValue(expression.expression, 'queryCollectionOptions', '@tanstack/query-db-collection')) return;
            const fn = callable(expression.expression);
            if (fn?.body) {
              const returns = node => { if (ts.isReturnStatement(node)) mark(node.expression, escape); else if (!ts.isFunctionLike(node)) ts.forEachChild(node, returns); };
              if (ts.isBlock(fn.body)) ts.forEachChild(fn.body, returns); else mark(fn.body, escape);
            }
            return;
          }
          if (ts.isPropertyAccessExpression(expression) || ts.isElementAccessExpression(expression)) { mark(expression.expression, escape); return; }
          if (!ts.isIdentifier(expression)) { ts.forEachChild(expression, child => mark(child, escape)); return; }
          const declared = declaration(expression);
          if (!declared || written.has(declared) || declared.getSourceFile().isDeclarationFile) return;
          const initializer = 'initializer' in declared ? unwrap(declared.initializer) : undefined;
          // Client lifecycle methods are outside this rule. Its constructor's
          // configuration data is still checked independently for writes.
          if (escape && initializer && ts.isNewExpression(initializer) && isPackageValue(initializer.expression, 'QueryClient', '@tanstack/query-core')) return;
          written.add(declared);
          // Primitive copies cannot mutate the value they were copied from.
          const type = checker.getTypeAtLocation(expression);
          if (primitiveCopy(type)) return;
          if ('initializer' in declared && declared.initializer) mark(declared.initializer, escape);
          else if (ts.isBindingElement(declared)) {
            let parent = declared.parent;
            while (parent && !ts.isVariableDeclaration(parent) && !ts.isParameter(parent)) parent = parent.parent;
            if (parent && ts.isParameter(parent)) written.add(parent);
            if (parent?.initializer) mark(parent.initializer, escape);
          }
          for (const source of assigned.get(declared) ?? []) mark(source, escape);
        }
        function scan(node) {
          if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
            writes.push(node.left);
            if ([ts.SyntaxKind.EqualsToken, ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.QuestionQuestionEqualsToken, ts.SyntaxKind.AmpersandAmpersandEqualsToken].includes(node.operatorToken.kind)) connect(node.left, node.right);
          }
          if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(node.operator)) writes.push(node.operand);
          if (ts.isDeleteExpression(node)) writes.push(node.expression);
          if ((ts.isForOfStatement(node) || ts.isForInStatement(node)) && !ts.isVariableDeclarationList(node.initializer)) writes.push(node.initializer);
          if (ts.isCallExpression(node) || ts.isNewExpression(node)) calls.push(node);
          ts.forEachChild(node, scan);
        }
        for (const source of program.getSourceFiles()) if (!source.isDeclarationFile && !source.fileName.includes('/node_modules/')) scan(source);
        for (const target of writes) mark(target);
        // A helper that writes a parameter can mutate its caller's object.
        // Unknown callees may retain or mutate arguments, so those escape too.
        let previous;
        do {
          previous = written.size;
          for (const call of calls) {
            if (isPackageValue(call.expression, 'queryCollectionOptions', '@tanstack/query-db-collection') || ts.isNewExpression(call) && isPackageValue(call.expression, 'QueryClient', '@tanstack/query-core')) continue;
            const fn = callable(call.expression);
            const known = fn && ts.isFunctionLike(fn) && fn.body;
            call.arguments?.forEach((argument, index) => {
              if (!known || written.has(fn.parameters[index])) mark(argument, true);
            });
          }
        } while (written.size !== previous);
        programWrites.set(program, written);
        return written;
      }
      const written = writtenDeclarations();
      function value(node, seen = new Set(), bindings = new Map()) {
        node = unwrap(node);
        if (!node || seen.has(node)) return [unknown];
        if (bindings.has(node)) return bindings.get(node);
        seen = new Set([...seen, node]);
        if (ts.isConditionalExpression(node)) return [...value(node.whenTrue, seen, bindings), ...value(node.whenFalse, seen, bindings)];
        if (ts.isNumericLiteral(node)) return [Number(node.text)];
        if (ts.isStringLiteralLike(node)) return [node.text];
        if (node.kind === ts.SyntaxKind.TrueKeyword) return [true];
        if (node.kind === ts.SyntaxKind.FalseKeyword) return [false];
        if (node.kind === ts.SyntaxKind.NullKeyword) return [null];
        // A property initializer is stale when its containing object changed.
        // Module exports are bindings; ordinary properties are object reads.
        if (ts.isPropertyAccessExpression(node) && !(checker.getTypeAtLocation(node.expression).symbol?.flags & ts.SymbolFlags.Module)) return value(node.expression, seen, bindings).map(object => object instanceof Map ? object.get(node.name.text) : unknown);
        if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
          const declared = declaration(ts.isPropertyAccessExpression(node) ? node.name : node);
          if (node.getText() === 'undefined' && !declared) return [undefined];
          if (written.has(declared)) return [unknown];
          if (bindings.has(declared)) return bindings.get(declared);
          if (declared && 'initializer' in declared) return value(declared.initializer, seen, bindings);
          if (ts.isPropertyAccessExpression(node)) return value(node.expression, seen, bindings).map(object => object instanceof Map ? object.get(node.name.text) : unknown);
        }
        if (ts.isObjectLiteralExpression(node)) {
          let objects = [new Map()];
          for (const property of node.properties) {
            if (ts.isSpreadAssignment(property)) {
              objects = objects.flatMap(object => value(property.expression, seen, bindings).map(spread => new Map([...object, ...(spread instanceof Map ? spread : unknownConfiguration())])));
            } else {
              const name = property.name && (ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name)) ? property.name.text : '*';
              if (name !== '*' && !configurationFields.has(name)) continue;
              const expression = ts.isPropertyAssignment(property) ? property.initializer : ts.isShorthandPropertyAssignment(property) ? property.name : undefined;
              objects = objects.flatMap(object => value(expression, seen, bindings).map(entry => new Map([...object, ...(name === '*' ? unknownConfiguration() : [[name, entry]])])));
            }
          }
          return objects;
        }
        if (ts.isNewExpression(node) && isPackageValue(node.expression, 'QueryClient', '@tanstack/query-core')) {
          if (!node.arguments?.length) return [new Map()];
          return value(node.arguments[0], seen, bindings).map(config => {
            if (!(config instanceof Map)) return unknown;
            const defaults = config.get('defaultOptions');
            if (defaults == null) return new Map();
            if (!(defaults instanceof Map)) return unknown;
            const queries = defaults.get('queries');
            return queries == null ? new Map() : queries;
          });
        }
        if (ts.isCallExpression(node)) {
          const fn = callable(node.expression);
          if (fn && (ts.isFunctionDeclaration(fn) || ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) {
            const scope = new Map(bindings);
            fn.parameters.forEach((parameter, index) => scope.set(parameter, value(node.arguments[index] ?? parameter.initializer, seen, bindings)));
            if (fn.body && !ts.isBlock(fn.body)) return value(fn.body, seen, scope);
            const returns = [];
            const collect = child => { if (ts.isReturnStatement(child)) returns.push(...value(child.expression, seen, scope)); else if (!ts.isFunctionLike(child)) ts.forEachChild(child, collect); };
            if (fn.body) ts.forEachChild(fn.body, collect);
            if (returns.length) return returns;
          }
        }
        return [unknown];
      }
      function isPackageValue(expression, exported, packageName, seen = new Set()) {
        expression = unwrap(expression);
        if (!expression || seen.has(expression)) return false;
        seen = new Set([...seen, expression]);
        const name = ts.isPropertyAccessExpression(expression) ? expression.name : expression;
        const declared = declaration(name);
        if (declared?.name?.getText() === exported && declared.getSourceFile().fileName.includes('/' + packageName + '/')) return true;
        return !!declared && ts.isVariableDeclaration(declared) && isPackageValue(declared.initializer, exported, packageName, seen);
      }
      function visit(node) {
        if (ts.isCallExpression(node) && isPackageValue(node.expression, 'queryCollectionOptions', '@tanstack/query-db-collection')) {
          const invalid = value(node.arguments[0]).some(config => {
            if (!(config instanceof Map)) return true;
            const defaults = config.has('queryClient') ? config.get('queryClient') : new Map();
            const effective = new Map([...(defaults instanceof Map ? defaults : unknownPolling()), ...config]);
            const interval = effective.get('refetchInterval');
            if (effective.get('refetchIntervalInBackground') !== undefined && effective.get('refetchIntervalInBackground') !== false) return true;
            if (interval === undefined || interval === false || interval === 0) return false;
            return ![true, 'always'].includes(effective.get('refetchOnWindowFocus'));
          });
          if (invalid) { const start = file.getLineAndCharacterOfPosition(node.getStart(file)); context.report({ loc: { line: start.line + 1, column: start.character }, messageId: 'focus' }); }
        }
        ts.forEachChild(node, visit);
      }
      if (file) visit(file);
    } };
  },
};
