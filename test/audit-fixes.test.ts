import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyzeProjectSources } from '../src/multiframework/project.js';

/** One regression per finding in docs/AUDIT.md; shapes taken from real open source projects. */
function scan(files: Record<string, string>) {
  return analyzeProjectSources('/project', Object.entries(files).map(([file, content]) => ({ file, content })));
}
const lines = (result: ReturnType<typeof scan>) => result.routes.map(r => `${r.method} ${r.path} [${r.declarations.map(d => d.expression).join(' | ')}]`).sort();
const pkg = (...names: string[]) => JSON.stringify({ dependencies: Object.fromEntries(names.map(n => [n, '1'])) });

describe('audit regressions', () => {
  const laravel = {
    'composer.json': JSON.stringify({ require: { 'laravel/framework': '10' } }),
    'routes/api.php': `<?php
Route::resource('articles/{article}/comments', 'CommentController', ['only' => ['index', 'destroy']]);
Route::resource('tags', 'TagController', ['except' => ['create', 'edit', 'show', 'update', 'destroy', 'store']]);`,
    'app/Http/Controllers/CommentController.php': `<?php
class CommentController { public function __construct() {
  $this->middleware('auth.api')->except('index');
  $this->middleware('auth.api:optional')->only(['index']);
} }`,
  };
  it('F-01/F-02 Laravel honours only/except on resources and controller middleware', () => {
    expect(lines(scan(laravel))).toEqual([
      "DELETE /api/articles/{article}/comments/{comment} [$this->middleware('auth.api')]",
      "GET /api/articles/{article}/comments [$this->middleware('auth.api:optional')]",
      'GET /api/tags []',
    ]);
  });

  it('F-03 Spring reads statically imported request methods', () => {
    const result = scan({
      'pom.xml': '<artifactId>spring-boot-starter-web</artifactId>',
      'src/main/java/a/Users.java': `@RestController class Users {
  @RequestMapping(path = "/users", method = POST) void create() {}
  @RequestMapping(value = "/me", method = {GET, PUT}) void me() {}
}`,
    });
    expect(result.routes.map(r => `${r.method} ${r.path}`).sort()).toEqual(['GET /me', 'POST /users', 'PUT /me']);
  });

  it('F-04 Gin registers a group passed to a helper once', () => {
    const result = scan({
      'go.mod': 'module x\nrequire github.com/gin-gonic/gin v1.9.0\n',
      'main.go': `package main
func main() {
  r := gin.Default()
  v1 := r.Group("/api")
  Register(v1.Group("/users"))
}
func Register(router *gin.RouterGroup) { router.POST("/login", Login) }`,
    });
    expect(result.routes.map(r => `${r.method} ${r.path}`)).toEqual(['POST /api/users/login']);
  });

  it('F-05 FastAPI resolves a prefix held in one project constant', () => {
    const result = scan({
      'requirements.txt': 'fastapi\n',
      'app/config.py': 'class Settings:\n    API_V1_STR: str = "/api/v1"\nsettings = Settings()\n',
      'app/main.py': `from fastapi import FastAPI, APIRouter
from app.config import settings
router = APIRouter(prefix="/items")
@router.get("/{id}")
def read(id: int): pass
app = FastAPI()
app.include_router(router, prefix=settings.API_V1_STR)
`,
    });
    expect(result.routes.map(r => r.path)).toEqual(['/api/v1/items/{id}']);
  });

  it('F-06 Hono reads factory-built routers, openapi registrations and looped mounts', () => {
    const result = scan({
      'package.json': pkg('hono', '@hono/zod-openapi'),
      'src/lib/create-app.ts': `import { OpenAPIHono } from "@hono/zod-openapi";
export function createRouter() { return new OpenAPIHono({ strict: false }); }
export default function createApp() { const app = createRouter(); app.use(logger()); return app; }`,
      'src/app.ts': `import createApp from "./lib/create-app";
import tasks from "./tasks.index";
const app = createApp();
const routes = [tasks] as const;
routes.forEach((route) => { app.route("/", route); });
export default app;`,
      'src/tasks.routes.ts': `import { createRoute } from "@hono/zod-openapi";
export const list = createRoute({ method: "get", path: "/tasks", responses: {} });
export const remove = createRoute({ method: "delete", path: "/tasks/{id}", middleware: [requireAdmin] as const, responses: {} });`,
      'src/tasks.index.ts': `import { createRouter } from "./lib/create-app";
import * as routes from "./tasks.routes";
import * as handlers from "./tasks.handlers";
const router = createRouter().openapi(routes.list, handlers.list).openapi(routes.remove, handlers.remove);
export default router;`,
    });
    expect(lines(result)).toEqual(['DELETE /tasks/{id} [logger() | requireAdmin]', 'GET /tasks [logger()]']);
  });

  const nest = {
    'package.json': pkg('@nestjs/core'),
    'src/a.controller.ts': `import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
@ApiBearerAuth() @ApiTags('a') @Controller('a') export class A { @Get() list() {} }`,
    'src/a.module.ts': `export class M { configure(consumer: MiddlewareConsumer) {
  consumer.apply(AuthMiddleware).forRoutes({ path: 'a', method: RequestMethod.GET }); } }`,
  };
  it('F-07 NestJS does not count Swagger documentation decorators as declarations', () => {
    const [route] = scan(nest).routes;
    expect(route?.declarations).toEqual([]);
    expect(route?.status).toBe('REQUIRES_REVIEW');
  });
  it('F-08 NestJS observes middleware registered through a MiddlewareConsumer', () => {
    expect(scan(nest).globalDeclarations.map(g => g.declaration.kind)).toEqual(['MiddlewareConsumer']);
  });

  it('F-09 invalid command options exit 2', () => {
    const run = (...args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', path.resolve('src/cli.ts'), ...args], { encoding: 'utf8' }).status;
    expect([run('diff', '.'), run('scan', '.', '--nope'), run('bogus'), run('--help')]).toEqual([2, 2, 2, 0]);
  });
});
