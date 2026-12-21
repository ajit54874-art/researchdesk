import worker from '../../src/worker.js';
export const onRequest = (context) => worker.fetch(context.request, context.env);
