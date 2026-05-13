import noParseIntWithoutValidation from './no-parseint-without-validation.js';
import noUnboundedQuery from './no-unbounded-query.js';
import noNewMapWithoutBounded from './no-new-map-without-bounded.js';
import noAwaitInLoop from './no-await-in-loop.js';

const plugin = {
  meta: {
    name: 'eslint-plugin-tinyops',
    version: '1.0.0',
  },
  rules: {
    'no-parseint-without-validation': noParseIntWithoutValidation,
    'no-unbounded-query': noUnboundedQuery,
    'no-new-map-without-bounded': noNewMapWithoutBounded,
    'no-await-in-loop': noAwaitInLoop,
  },
};

export default plugin;
