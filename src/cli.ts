#!/usr/bin/env node
import { testExtension } from './multiframework/catalog.js';
import { Command, CommanderError } from 'commander';
import { analyzeProject } from './multiframework/project.js';
import { compareProject } from './multiframework/project-diff.js';
import { formatProject, formatProjectDiff } from './multiframework/format.js';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadPolicies } from './multiframework/policies.js';
import { checkProject, formatCheck, formatCheckMarkdown } from './multiframework/check.js';
import { createLock, readLock, writeLock } from './multiframework/lock.js';
import { writeApprovals } from './multiframework/gate.js';
import { generateRoleTests } from './multiframework/role-tests.js';
import { detectTestRunners } from './multiframework/test-runner.js';
import type { TestRunner } from './multiframework/experience.js';
import { coverage, compareOpenApi, generateTest } from './multiframework/experience.js';
import { loadMatrix } from './multiframework/matrix-store.js';
import { readFileSync } from 'node:fs';
import { createProjectReport } from './multiframework/report.js';
/** Create a new file; an existing one is never replaced. */
function writeNewFile(file: string, content: string): void {
  try { writeFileSync(file, content, { flag: 'wx', encoding: 'utf8' }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error(`${file} already exists. Choose a new file or remove it first.`);
    throw error;
  }
}
const program = new Command();
program.exitOverride();
program.name('cress').description('Inventory supported API authorization declarations locally.').version('0.10.0-beta.1');
program.command('scan').description('Scan a directory for supported API declarations.')
  .argument('<path>', 'directory to scan')
  .option('--format <format>', 'output format: terminal or json', 'terminal')
  .action((inputPath: string, options: { format: string }) => {
    if (!['terminal', 'json'].includes(options.format)) { console.error('Format must be terminal or json.'); process.exitCode = 2; return; }
    try {
      const result = analyzeProject(inputPath);
      process.stdout.write(options.format === 'json' ? `${JSON.stringify(result, null, 2)}\n` : formatProject(result));
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1;
    }
  });
program.command('diff').description('Compare authorization declarations with a local Git revision.')
  .argument('<path>', 'project directory to compare')
  .requiredOption('--base <git-ref>', 'local Git commit, branch, or tag')
  .option('--format <format>', 'output format: terminal or json', 'terminal')
  .action((inputPath: string, options: { base: string; format: string }) => {
    if (!['terminal', 'json'].includes(options.format)) { console.error('Format must be terminal or json.'); process.exitCode = 2; return; }
    try {
      const { diff: result } = compareProject(inputPath, options.base);
      process.stdout.write(options.format === 'json' ? `${JSON.stringify(result, null, 2)}\n` : formatProjectDiff(result));
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1;
    }
  });
program.command('lock').description('Write cress.lock, the observed authorization declarations of every route, into the project.')
  .argument('<path>', 'project directory')
  .action((inputPath: string) => {
    try {
      const analysis = analyzeProject(inputPath);
      if (!analysis.applications.length) throw new Error('No supported API framework was detected; no lock was written.');
      const file = writeLock(inputPath, createLock(analysis));
      for (const notice of analysis.support) console.error(`${notice.level === 'none' ? 'Not read' : 'Partially read'}: ${notice.framework} ${notice.application}: ${notice.reasons.join(' ')}`);
      process.stdout.write(`Wrote ${file}: ${analysis.routes.length} route(s). The lock records source declarations, not runtime access.\n`);
    } catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
  });
program.command('check').description('Compare the project with cress.lock, or with a Git revision. Exit 3 when review is required.')
  .argument('<path>', 'project directory')
  .option('--base <git-ref>', 'local Git commit, branch, or tag')
  .option('--format <format>', 'output format: terminal, json or markdown', 'terminal')
  .action((inputPath: string, options: { base?: string; format: string }) => {
    if (!['terminal', 'json', 'markdown'].includes(options.format)) { console.error('Format must be terminal, json or markdown.'); process.exitCode = 2; return; }
    try {
      const result = checkProject(inputPath, options.base);
      process.stdout.write(options.format === 'json' ? `${JSON.stringify(result, null, 2)}\n` : options.format === 'markdown' ? formatCheckMarkdown(result) : formatCheck(result));
      if (result.status !== 'PASS') process.exitCode = 3;
    } catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
  });
program.command('approve').description('Record in cress.approvals.json why a declaration removed against a base is accepted.')
  .argument('<path>', 'project directory')
  .requiredOption('--base <git-ref>', 'the same revision given to check')
  .requiredOption('--id <id...>', 'removal id printed by check')
  .requiredOption('--reason <text>', 'why the removal is accepted')
  .action((inputPath: string, options: { base: string; id: string[]; reason: string }) => {
    const reason = options.reason.trim();
    if (!reason || reason.length > 500) { console.error('Give a reason of 1 to 500 characters.'); process.exitCode = 2; return; }
    try {
      const { removals } = checkProject(inputPath, options.base);
      const selected = options.id.map(id => {
        const removal = removals.find(r => r.id === id && !r.approval);
        if (!removal) throw new Error(`No unapproved removal with id ${id} against ${options.base}.`);
        return removal;
      });
      const file = writeApprovals(path.resolve(inputPath), selected, reason, options.base);
      process.stdout.write(`Recorded ${selected.length} approval(s) in ${file}. Protect this file with CODEOWNERS: the entry records a decision and does not authorize it.\n`);
    } catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
  });
program.command('report').description('Write an offline HTML authorization comparison report.')
  .argument('<path>', 'project directory to compare')
  .requiredOption('--base <git-ref>', 'local Git commit, branch, or tag')
  .requiredOption('--output <file>', 'new HTML report file')
  .action((inputPath: string, options: { base: string; output: string }) => {
    try {
      const output = path.resolve(options.output);
      const { before, after, diff } = compareProject(inputPath, options.base);
      writeNewFile(output, createProjectReport({ before, after, diff }));
      process.stdout.write(`Wrote offline report to ${output}\n`);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1;
    }
  });
program.command('coverage').description('Report policy coverage and optionally compare an OpenAPI document.')
  .argument('<path>', 'project directory').option('--openapi <file>', 'local OpenAPI JSON or YAML file')
  .action((inputPath: string, options: {openapi?: string}) => {
    try { const analysis = analyzeProject(inputPath); const report = coverage(analysis, loadPolicies(inputPath), loadMatrix(inputPath)); const drift = options.openapi ? compareOpenApi(readFileSync(options.openapi, 'utf8'), analysis, loadMatrix(inputPath), path.resolve(options.openapi)) : undefined; process.stdout.write(`${JSON.stringify({ coverage: report, drift }, null, 2)}\n`); }
    catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
  });
program.command('role-tests').description('Print a node:test file that checks each role of the access matrix against a local server.')
  .argument('<path>', 'project directory').option('--output <file>', 'write to a new file instead of standard output')
  .action((inputPath: string, options: { output?: string }) => {
    try {
      const lock = readLock(inputPath);
      if (!lock) throw new Error(`No cress.lock in ${inputPath}. Run \`cress lock ${inputPath}\` first.`);
      const result = generateRoleTests(lock, loadMatrix(inputPath));
      if (!result.cases) throw new Error(['No role expectations to test. Add them under accessMatrix in .cress.json or in the desktop Access Matrix.', ...result.omitted].join('\n'));
      if (options.output) writeNewFile(path.resolve(options.output), result.code);
      else process.stdout.write(result.code);
      for (const line of result.omitted) console.error(`Not covered: ${line}`);
    } catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
  });
program.command('generate-test').description('Generate an editable authorization test template.')
  .argument('<path>', 'project directory').requiredOption('--application <root>', 'application root').requiredOption('--framework <name>', 'framework').requiredOption('--method <method>', 'HTTP method').requiredOption('--route <path>', 'route path').option('--runner <name>', 'jest or vitest')
  .action((inputPath: string, options: { application: string; framework: string; method: string; route: string; runner?: string }) => {
    try { const analysis = analyzeProject(inputPath); const routes = analysis.routes.filter(r => r.application === options.application && r.framework === options.framework && r.method === options.method && r.path === options.route); if (routes.length !== 1) throw new Error('Route identity is missing or ambiguous.'); const route = routes[0]!; const entry = loadMatrix(inputPath).entries.find(e => e.application === route.application && e.framework === route.framework && e.method === route.method && e.path === route.path); const javascript = testExtension(route.framework) === 'ts'; const detected = !javascript ? [] : detectTestRunners(inputPath, route.application); const runner = options.runner ?? (detected.length === 1 ? detected[0] : !javascript ? 'jest' : undefined); if (runner !== 'jest' && runner !== 'vitest') throw new Error('Choose --runner jest or vitest when detection is ambiguous or unavailable.'); process.stdout.write(generateTest(route, [{ profile: 'Unauthenticated', access: 'deny' }, ...(entry?.expectations ?? [])], runner as TestRunner)); }
    catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
  });
try { program.parse(); } catch (error) {
  if (!(error instanceof CommanderError)) throw error;
  // Commander already printed the message. Help and version succeed; any other usage problem is exit 2.
  process.exitCode = error.exitCode === 0 ? 0 : 2;
}
