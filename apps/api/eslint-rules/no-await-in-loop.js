/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow await inside for/for-of/while loops in service files (QR-001/QR-015)',
    },
    messages: {
      awaitInLoop:
        'Avoid sequential await in loops. Use Promise.allSettled with p-limit, or batch queries. See QR-001/QR-015.',
    },
    schema: [],
  },
  create(context) {
    const loopStack = [];

    return {
      ForStatement() {
        loopStack.push(true);
      },
      'ForStatement:exit'() {
        loopStack.pop();
      },
      ForInStatement() {
        loopStack.push(true);
      },
      'ForInStatement:exit'() {
        loopStack.pop();
      },
      ForOfStatement() {
        loopStack.push(true);
      },
      'ForOfStatement:exit'() {
        loopStack.pop();
      },
      WhileStatement() {
        loopStack.push(true);
      },
      'WhileStatement:exit'() {
        loopStack.pop();
      },
      DoWhileStatement() {
        loopStack.push(true);
      },
      'DoWhileStatement:exit'() {
        loopStack.pop();
      },
      AwaitExpression(node) {
        if (loopStack.length === 0) return;
        if (!isServiceFile(context)) return;
        if (isInsideRetryPattern(node)) return;

        context.report({ node, messageId: 'awaitInLoop' });
      },
    };

    function isServiceFile(ctx) {
      const filename = ctx.filename || ctx.getFilename();
      return (
        filename.includes('.service.') ||
        filename.includes('.cron.') ||
        filename.includes('.processor.') ||
        filename.includes('worker-main')
      );
    }

    function isInsideRetryPattern(node) {
      // Allow await in loops that are retry patterns (while + attempt counter)
      let current = node.parent;
      while (current) {
        if (
          current.type === 'WhileStatement' ||
          current.type === 'DoWhileStatement'
        ) {
          const sourceCode =
            context.sourceCode || context.getSourceCode();
          const testText = current.test
            ? sourceCode.getText(current.test)
            : '';
          if (
            testText.includes('attempt') ||
            testText.includes('retry') ||
            testText.includes('tries')
          ) {
            return true;
          }
        }
        current = current.parent;
      }
      return false;
    }
  },
};
