/** Supported frameworks. Plain data only: the desktop renderer imports this file. */
export const frameworks = {
  nestjs: { label: 'NestJS', language: 'TypeScript' },
  nextjs: { label: 'Next.js', language: 'TypeScript' },
  hono: { label: 'Hono', language: 'TypeScript' },
  express: { label: 'Express', language: 'TypeScript' },
  fastify: { label: 'Fastify', language: 'TypeScript' },
  koa: { label: 'Koa', language: 'TypeScript' },
  elysia: { label: 'Elysia', language: 'TypeScript' },
  'go-chi': { label: 'Go / Chi', language: 'Go' },
  'go-gin': { label: 'Go / Gin', language: 'Go' },
  'go-echo': { label: 'Go / Echo', language: 'Go' },
  'go-fiber': { label: 'Go / Fiber', language: 'Go' },
  'go-mux': { label: 'Go / Gorilla Mux', language: 'Go' },
  fastapi: { label: 'FastAPI', language: 'Python' },
  flask: { label: 'Flask', language: 'Python' },
  django: { label: 'Django', language: 'Python' },
  spring: { label: 'Spring', language: 'Java' },
  aspnet: { label: 'ASP.NET Core', language: 'C#' },
  laravel: { label: 'Laravel', language: 'PHP' },
  rails: { label: 'Rails', language: 'Ruby' },
  axum: { label: 'Axum', language: 'Rust' },
  actix: { label: 'Actix Web', language: 'Rust' },
} as const;
export type Framework = keyof typeof frameworks;
export const frameworkIds = Object.keys(frameworks) as Framework[];
const extensions: Record<string, string> = { TypeScript: 'ts', Go: 'go', Python: 'py', Java: 'java', 'C#': 'cs', PHP: 'php', Ruby: 'rb', Rust: 'rs' };
export function testExtension(framework: Framework): string { return extensions[frameworks[framework].language]!; }
export function isFramework(value: unknown): value is Framework { return typeof value === 'string' && Object.hasOwn(frameworks, value); }
