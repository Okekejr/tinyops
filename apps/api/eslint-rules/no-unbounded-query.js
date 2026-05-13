/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow db.select() chains that return arrays without .limit() (QR-002)',
    },
    messages: {
      missingLimit:
        'db.select() without .limit() returns unbounded rows. Add .limit(N) or pagination. See QR-002.',
    },
    schema: [],
  },
  create(context) {
    return {
      'CallExpression[callee.property.name="select"]'(node) {
        if (isTestFile(context)) return;

        const chain = collectChain(node);
        if (!chain.includes('from')) return;
        if (chain.includes('limit')) return;
        if (chain.includes('findFirst')) return;

        // Heuristic: if the chain ends with an await and doesn't include
        // .limit(), .findFirst(), or .get(), it's likely unbounded
        if (isInsideCountOrExists(node)) return;
        if (hasWhereWithEqOnPrimaryKey(chain)) return;

        context.report({ node, messageId: 'missingLimit' });
      },
    };

    function isTestFile(ctx) {
      const filename = ctx.filename || ctx.getFilename();
      return filename.includes('.test.') || filename.includes('.spec.');
    }

    function collectChain(node) {
      const methods = [];
      let current = node.parent;
      while (current) {
        if (
          current.type === 'CallExpression' &&
          current.callee?.property?.name
        ) {
          methods.push(current.callee.property.name);
        }
        if (current.type === 'MemberExpression' && current.property?.name) {
          methods.push(current.property.name);
        }
        current = current.parent;
      }
      return methods;
    }

    function isInsideCountOrExists(node) {
      let current = node.parent;
      while (current) {
        if (current.type === 'CallExpression') {
          const name = current.callee?.property?.name;
          if (name === 'count' || name === 'exists') return true;
        }
        current = current.parent;
      }
      return false;
    }

    function hasWhereWithEqOnPrimaryKey(chain) {
      // If chain has .where() and the query returns at most 1 row (e.g., eq on id/slug)
      // This is a heuristic — we can't fully analyze Drizzle's type system in ESLint
      // So we only skip if .limit(1) or .findFirst() is present (handled above)
      return false;
    }
  },
};
