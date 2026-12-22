import worker from '../../src/worker.js';
// waitUntil lets a slow annual-report parse finish into the D1 cache
// after the response has already returned the vendor summary.
export const onRequest = (context) => worker.fetch(context.request, context.env,
 {waitUntil:context.waitUntil?.bind(context)});
