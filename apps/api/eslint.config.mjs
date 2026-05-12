import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**'] },
  {
    files: ['src/**/*.ts'],
    extends: [tseslint.configs.base],
    rules: {
      'no-empty': ['error', { allowEmptyCatch: false }],
      'no-restricted-syntax': ['error',
        {
          selector: 'CallExpression[callee.property.name="catch"] > ArrowFunctionExpression[body.type="BlockStatement"][body.body.length=0]',
          message: 'Empty .catch() handler swallows errors. Add error handling or a // intentional: reason comment.',
        },
        {
          selector: 'MemberExpression[object.object.name="process"][object.property.name="env"]',
          message: 'Use appConfig (common/app-config.ts) instead of process.env. See QR-013.',
        },
      ],
    },
  },
  {
    files: [
      'src/common/app-config.ts',
      'src/common/queue-config.ts',
      'src/**/*.test.ts',
      'src/**/*.spec.ts',
      'src/main.ts',
      'src/worker-main.ts',
      'src/app.module.ts',
      'src/redis.module.ts',
      'src/common/logger.ts',
      'src/scripts/**/*.ts',
      'src/modules/billing/billing.service.ts',
      'src/modules/billing/stripe-webhook.service.ts',
      'src/modules/integrations/credential-encryption.ts',
      'src/modules/integrations/providers/email.provider.ts',
      'src/modules/auth/guards/jwt.guard.ts',
      'src/health.controller.ts',
    ],
    rules: {
      'no-restricted-syntax': ['error', {
        selector: 'CallExpression[callee.property.name="catch"] > ArrowFunctionExpression[body.type="BlockStatement"][body.body.length=0]',
        message: 'Empty .catch() handler swallows errors. Add error handling or a // intentional: reason comment.',
      }],
    },
  },
);
