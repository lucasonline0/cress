/**
 * Well-known middleware that does not decide who may call a route. Matched by the whole call name, so a
 * project's own checks are never hidden. `scan` still lists these; the lock and comparisons leave them out.
 */
const unrelated = /^(?:cors|compression|morgan|logger|pinoLogger|requestId|poweredBy|prettyJSON|etag|helmet|serveStatic|serveEmojiFavicon|bodyParser(?:\.\w+)?|express\.(?:json|urlencoded|static|raw|text))\s*\(|^@UsePipes\s*\(/;

export const unrelatedToAccess = (declaration: { kind: string; expression: string | null }) =>
  declaration.expression !== null && unrelated.test(declaration.expression);
