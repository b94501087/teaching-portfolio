// Worker entry point: only the default handler is exported to the runtime.
// worker.js also exports constants and helpers for the tests, which a Worker entry module must not expose.
import worker from './worker.js';
export default worker;
