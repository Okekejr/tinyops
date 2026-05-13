/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Prefer BoundedMap over plain Map for long-lived instance caches (QR-005/QR-010)',
    },
    messages: {
      useBoundedMap:
        'Long-lived Map on a class instance should use BoundedMap with TTL and capacity. See QR-005/QR-010. If intentional, add // eslint-disable-next-line tinyops/no-new-map-without-bounded -- reason',
    },
    schema: [],
  },
  create(context) {
    return {
      PropertyDefinition(node) {
        if (isTestFile(context)) return;
        if (isInfraFile(context)) return;
        if (!isMapInit(node.value)) return;
        if (isLocalVariable(node)) return;

        // Class property initialized to new Map() — likely long-lived
        const sourceCode = context.sourceCode || context.getSourceCode();
        const text = sourceCode.getText(node.value);
        if (text.includes('BoundedMap')) return;

        context.report({ node, messageId: 'useBoundedMap' });
      },
    };

    function isTestFile(ctx) {
      const filename = ctx.filename || ctx.getFilename();
      return filename.includes('.test.') || filename.includes('.spec.');
    }

    function isInfraFile(ctx) {
      const filename = ctx.filename || ctx.getFilename();
      return (
        filename.includes('bounded-map') ||
        filename.includes('health-registry') ||
        filename.includes('redis-state-store') ||
        filename.includes('cache-registry') ||
        filename.includes('memory-pressure')
      );
    }

    function isMapInit(valueNode) {
      if (!valueNode) return false;
      return (
        valueNode.type === 'NewExpression' &&
        valueNode.callee?.name === 'Map'
      );
    }

    function isLocalVariable(node) {
      // PropertyDefinition = class field, not local
      return false;
    }
  },
};
