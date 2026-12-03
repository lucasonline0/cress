import { detectApplicationsFromFiles, readProjectFiles, type Application, type Framework, type ProjectFile } from './detection.js';
import { frameworks } from './catalog.js';
import { analyzeChiSource, indexChiHelpers } from './chi.js';
import { analyzeGoSources } from './go-web.js';
import type { DeclarationKind, DeclarationScope, RouteResult } from './graph.js';
import { analyzeAspNetSources, analyzeSpringSources } from './jvm-dotnet.js';
import { analyzeNodeSources } from './node.js';
import { analyzeLaravelSources, analyzeRailsSources } from './php-ruby.js';
import { analyzePythonSources } from './python.js';
import { analyzeRustSources } from './rust.js';
import { analyzeNextSource, analyzeNextMiddleware } from './next.js';

export interface ObservedDeclaration {
  expression: string; source: { file: string; line: number }; semantics: 'UNKNOWN';
  kind: DeclarationKind; scope: DeclarationScope;
}
export interface ObservedRoute {
  framework: Framework; application: string; method: string; path: string | null; handler: string;
  source: { file: string; line: number }; declarations: ObservedDeclaration[];
}
export interface AdapterResult { routes: ObservedRoute[]; warnings: string[] }

/** Readers that look at all sources of an application at once, so cross-file mounts resolve. */
const applicationReaders: Partial<Record<Framework, (files: ProjectFile[]) => RouteResult>> = {
  hono: files => analyzeNodeSources('hono', files), express: files => analyzeNodeSources('express', files),
  fastify: files => analyzeNodeSources('fastify', files), koa: files => analyzeNodeSources('koa', files),
  elysia: files => analyzeNodeSources('elysia', files),
  'go-gin': files => analyzeGoSources('go-gin', files), 'go-echo': files => analyzeGoSources('go-echo', files),
  'go-fiber': files => analyzeGoSources('go-fiber', files), 'go-mux': files => analyzeGoSources('go-mux', files),
  fastapi: files => analyzePythonSources('fastapi', files), flask: files => analyzePythonSources('flask', files),
  django: files => analyzePythonSources('django', files),
  spring: analyzeSpringSources, aspnet: analyzeAspNetSources, laravel: analyzeLaravelSources, rails: analyzeRailsSources,
  axum: files => analyzeRustSources('axum', files), actix: files => analyzeRustSources('actix', files),
};
function analyzeChi(application: Application, files: ProjectFile[], warnings: string[]): ObservedRoute[] {
  const helpers = indexChiHelpers(files, application.root);
  return files.filter(source => source.file.endsWith('.go') && !source.file.endsWith('_test.go')).flatMap(source => {
    try {
      const result = analyzeChiSource(source.file, source.content, helpers); warnings.push(...result.warnings);
      return result.routes.map(route => ({ framework: 'go-chi' as const, application: application.root, method: route.method, path: route.path, handler: route.handler, source: { file: route.file, line: route.line }, declarations: route.middleware.map(m => ({ expression: m.expression, source: { file: m.file, line: m.line }, semantics: 'UNKNOWN' as const, kind: 'middleware' as const, scope: 'unknown' as const })) }));
    } catch (error) { warnings.push(failure(source.file, error)); return []; }
  });
}
function failure(file: string, error: unknown): string { return `Could not analyze ${file}: ${error instanceof Error ? error.message : String(error)}`; }
type Global = { application: string; framework: Framework; file: string; line: number; expression: string };
export interface FrameworkScan { applications: Application[]; routes: ObservedRoute[]; warnings: string[]; globalObservations: Global[] }
/** Analyze supplied source snapshots without executing application code. */
export function scanFrameworkSources(files: ProjectFile[]): FrameworkScan {
  const applications = detectApplicationsFromFiles(files);
  const routes: ObservedRoute[] = []; const warnings: string[] = []; const globalObservations: Global[] = [];
  for (const application of applications) {
    const { framework, root } = application;
    const prefix = root === '.' ? '' : `${root}/`;
    const inApplication = files.filter(source => source.file.startsWith(prefix) && !applications.some(other => other.root !== root && other.root !== '.' && source.file.startsWith(`${other.root}/`) && (root === '.' || other.root.startsWith(`${root}/`))));
    if (framework === 'go-chi') { routes.push(...analyzeChi(application, inApplication, warnings)); continue; }
    if (framework === 'nextjs') {
      for (const source of inApplication) {
        const local = source.file.slice(prefix.length);
        if (!/\.(?:ts|tsx|js|jsx)$/.test(local)) continue;
        try {
          globalObservations.push(...analyzeNextMiddleware(local, source.content).map(observation => ({ ...observation, file: source.file, application: root, framework })));
          const result = analyzeNextSource(local, source.content);
          warnings.push(...result.warnings.map(w => `${root}: ${w}`));
          routes.push(...result.routes.map(route => ({ framework, application: root, method: route.method, path: route.path, handler: route.handler, source: { file: source.file, line: route.line }, declarations: route.observations.map(o => ({ expression: o.expression, source: { file: source.file, line: o.line }, semantics: 'UNKNOWN' as const, kind: 'helper call' as const, scope: 'unknown' as const })) })));
        } catch (error) { warnings.push(failure(source.file, error)); }
      }
      continue;
    }
    const reader = applicationReaders[framework];
    if (!reader) continue;
    try {
      // Readers see paths relative to the application; locations are rebased afterwards.
      const result = reader(inApplication.map(source => ({ file: source.file.slice(prefix.length), content: source.content })));
      warnings.push(...result.warnings.map(warning => `${prefix}${warning}`));
      routes.push(...result.routes.map(route => ({ framework, application: root, method: route.method, path: route.path, handler: route.handler, source: { file: `${prefix}${route.file}`, line: route.line }, declarations: route.declarations.map(d => ({ ...d, source: { file: `${prefix}${d.source.file}`, line: d.source.line }, semantics: 'UNKNOWN' as const })) })));
    } catch (error) { warnings.push(failure(`${root} (${frameworks[framework].label})`, error)); }
  }
  // A frontend often depends on the server package only for types; do not list it as a second API.
  const listed = applications.filter(application => {
    const own = (route: ObservedRoute) => route.framework === application.framework && route.application === application.root;
    if (application.framework === 'nestjs' || routes.some(own) || !routes.some(route => route.framework === application.framework)) return true;
    warnings.push(`${application.root}: depends on ${frameworks[application.framework].label}, but no routes were recognized there.`);
    return false;
  });
  return { applications: listed, routes, warnings: [...new Set(warnings)].sort(), globalObservations };
}
export function scanFrameworkApplications(root: string): FrameworkScan {
  const snapshot = readProjectFiles(root); const result = scanFrameworkSources(snapshot.files);
  return { ...result, warnings: [...new Set([...snapshot.warnings, ...result.warnings])].sort() };
}
