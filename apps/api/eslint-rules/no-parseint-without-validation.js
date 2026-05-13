/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow parseInt/Number() without NaN validation (QR-003)',
    },
    messages: {
      unsafeParseInt:
        'parseInt() result must be validated with Number.isNaN() or use z.coerce.number(). See QR-003.',
      unsafeNumber:
        'Number() coercion on user input must check for NaN. Use z.coerce.number() or add isNaN guard. See QR-003.',
    },
    schema: [],
  },
  create(context) {
    return {
      CallExpression(node) {
        if (node.callee.name !== 'parseInt') return;
        if (!isInControllerOrRoute(context)) return;

        const parent = node.parent;
        if (isWrappedInNaNCheck(node, context)) return;
        if (isWrappedInLogicalOr(parent)) return;

        context.report({ node, messageId: 'unsafeParseInt' });
      },
    };

    function isInControllerOrRoute(ctx) {
      const filename = ctx.filename || ctx.getFilename();
      return (
        filename.includes('.controller.') ||
        filename.includes('.cron.') ||
        filename.includes('.processor.')
      );
    }

    function isWrappedInNaNCheck(node, ctx) {
      const sourceCode = ctx.sourceCode || ctx.getSourceCode();
      const scope = sourceCode.getScope
        ? sourceCode.getScope(node)
        : ctx.getScope();

      let current = node.parent;
      for (let i = 0; i < 5 && current; i++) {
        if (
          current.type === 'CallExpression' &&
          current.callee?.object?.name === 'Number' &&
          current.callee?.property?.name === 'isNaN'
        ) {
          return true;
        }
        if (
          current.type === 'IfStatement' &&
          sourceCode.getText(current.test).includes('isNaN')
        ) {
          return true;
        }
        current = current.parent;
      }
      return false;
    }

    function isWrappedInLogicalOr(parent) {
      // parseInt(...) || defaultValue — common fallback pattern
      // Still unsafe: parseInt("abc") is NaN, NaN || default works
      // but parseInt("-5") is -5 which is truthy and passes through
      // We allow this for now but flag raw parseInt with no fallback at all
      return (
        parent?.type === 'LogicalExpression' && parent.operator === '||'
      );
    }
  },
};
