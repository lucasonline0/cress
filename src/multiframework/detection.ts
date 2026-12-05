import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { type Framework } from './catalog.js';
export type { Framework };
export interface Application { framework: Framework; root: string }
export interface ProjectFile { file: string; content: string }
export const ignoredDirectories = new Set(['node_modules', '.git', '.next', 'dist', 'build', 'coverage', 'vendor', 'target', 'obj', 'venv', '.venv', '__pycache__', 'site-packages']);
const sourceFile = /\.(?:ts|tsx|js|jsx|mjs|cjs|go|py|java|kt|cs|php|rb|rs)$/;
const manifestFile = /^(?:package\.json|go\.mod|pyproject\.toml|Pipfile|requirements[\w.-]*\.txt|pom\.xml|build\.gradle(?:\.kts)?|composer\.json|Gemfile|Cargo\.toml)$|\.csproj$/;
export function isProjectFile(file: string): boolean {
  const parts = file.replaceAll('\\', '/').split('/');
  if (parts.some(part => ignoredDirectories.has(part) || part === '..' || part === '')) return false;
  const name = parts.at(-1) ?? '';
  return manifestFile.test(name) || (sourceFile.test(name) && !name.endsWith('.d.ts'));
}
/** Directories whose nearest manifest owns the sources, including `requirements/` folders. */
function applicationRoot(file: string): string {
  const root = path.posix.dirname(file);
  return path.posix.basename(root) === 'requirements' ? path.posix.dirname(root) : root;
}
function jsonDependencies(content: string, ...keys: string[]): Set<string> {
  try {
    const manifest: unknown = JSON.parse(content);
    if (!manifest || typeof manifest !== 'object') return new Set();
    return new Set(keys.flatMap(key => Object.keys(((manifest as Record<string, unknown>)[key] as object | undefined) ?? {})));
  } catch { return new Set(); /* Invalid manifests are not evidence of a framework. */ }
}
function manifestFrameworks(name: string, content: string): Framework[] {
  if (name === 'package.json') {
    const dependencies = jsonDependencies(content, 'dependencies', 'devDependencies');
    const nest = dependencies.has('@nestjs/core') || dependencies.has('@nestjs/common');
    const found: Framework[] = nest ? ['nestjs'] : [];
    if (dependencies.has('next')) found.push('nextjs');
    if (dependencies.has('hono') || dependencies.has('@hono/zod-openapi')) found.push('hono');
    // Nest projects depend on Express or Fastify as their HTTP layer, not as a second API.
    if (!nest && dependencies.has('express')) found.push('express');
    if (!nest && dependencies.has('fastify')) found.push('fastify');
    if (dependencies.has('koa') || dependencies.has('@koa/router') || dependencies.has('koa-router')) found.push('koa');
    if (dependencies.has('elysia')) found.push('elysia');
    return found;
  }
  const rules: Array<[RegExp, RegExp, Framework]> = [
    [/^go\.mod$/, /(?:^|\s)github\.com\/go-chi\/chi\/v5(?:\s|$)/m, 'go-chi'],
    [/^go\.mod$/, /github\.com\/gin-gonic\/gin\s/, 'go-gin'],
    [/^go\.mod$/, /github\.com\/labstack\/echo(?:\/v\d+)?\s/, 'go-echo'],
    [/^go\.mod$/, /github\.com\/gofiber\/fiber(?:\/v\d+)?\s/, 'go-fiber'],
    [/^go\.mod$/, /github\.com\/gorilla\/mux\s/, 'go-mux'],
    [/^(?:pyproject\.toml|Pipfile|requirements[\w.-]*\.txt)$/, /(?:^|["'\s])fastapi(?:\[[^\]]*\])?(?=["'\s=<>~!;,]|$)/im, 'fastapi'],
    [/^(?:pyproject\.toml|Pipfile|requirements[\w.-]*\.txt)$/, /(?:^|["'\s])flask(?=["'\s=<>~!;,\[]|$)/im, 'flask'],
    [/^(?:pyproject\.toml|Pipfile|requirements[\w.-]*\.txt)$/, /(?:^|["'\s])django(?=["'\s=<>~!;,\[]|$)/im, 'django'],
    [/^(?:pom\.xml|build\.gradle(?:\.kts)?)$/, /spring-boot|spring-web|org\.springframework/, 'spring'],
    [/\.csproj$/, /Microsoft\.NET\.Sdk\.Web|Microsoft\.AspNetCore/, 'aspnet'],
    [/^Gemfile$/, /^\s*gem\s+['"]rails['"]/m, 'rails'],
    [/^Cargo\.toml$/, /^\s*axum\s*[=.]|^\[[\w.-]*dependencies\.axum\]/m, 'axum'],
    [/^Cargo\.toml$/, /^\s*actix-web\s*[=.]|^\[[\w.-]*dependencies\.actix-web\]/m, 'actix'],
  ];
  if (name === 'composer.json') return jsonDependencies(content, 'require').has('laravel/framework') ? ['laravel'] : [];
  return rules.filter(([file, pattern]) => file.test(name) && pattern.test(content)).map(rule => rule[2]);
}
/** Inspect in-memory manifest contents from either a worktree or Git snapshot. */
export function detectApplicationsFromFiles(files: ProjectFile[]): Application[] {
  const applications = new Map<string, Application>();
  for (const {file, content} of files) {
    if (!isProjectFile(file)) continue;
    const root = applicationRoot(file);
    for (const framework of manifestFrameworks(path.posix.basename(file), content)) applications.set(`${root}\0${framework}`, { framework, root });
  }
  return [...applications.values()].sort((a, b) => a.root.localeCompare(b.root) || a.framework.localeCompare(b.framework));
}
export function readProjectFiles(root: string): { files: ProjectFile[]; warnings: string[] } {
  const absolute = path.resolve(root); const files: ProjectFile[] = []; const warnings: string[] = [];
  function walk(directory: string): void {
    let entries;
    try { entries = readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); }
    catch { warnings.push(`Could not read directory: ${path.relative(absolute, directory) || '.'}`); return; }
    for (const entry of entries) {
      const target = path.join(directory, entry.name); const relative = path.relative(absolute, target).split(path.sep).join('/');
      if (entry.isSymbolicLink()) { if (!ignoredDirectories.has(entry.name)) warnings.push(`Skipped symbolic link: ${relative}`); }
      else if (entry.isDirectory() && !ignoredDirectories.has(entry.name)) walk(target);
      else if (entry.isFile() && isProjectFile(relative)) {
        try { files.push({ file: relative, content: readFileSync(target, 'utf8') }); }
        catch { warnings.push(`Could not read file: ${relative}`); }
      }
    }
  }
  walk(absolute);
  return { files, warnings: warnings.sort() };
}
/** Read manifests only; never import or execute project configuration. */
export function detectApplications(root: string): Application[] {
  return detectApplicationsFromFiles(readProjectFiles(root).files);
}
