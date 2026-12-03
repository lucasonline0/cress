import { describe, expect, it } from 'vitest';
import { generateTest } from '../src/multiframework/experience.js';
import type { ProjectRoute } from '../src/multiframework/project.js';
import { analyzeProjectSources } from '../src/multiframework/project.js';

type Files = Record<string, string>;
function scan(files: Files) {
  const result = analyzeProjectSources('/project', Object.entries(files).map(([file, content]) => ({ file, content })));
  return {
    apps: result.applications.map(a => a.framework),
    routes: result.routes.map(r => `${r.method} ${r.path} [${r.declarations.map(d => d.expression).join(' | ')}]`).sort(),
    warnings: result.warnings,
  };
}
const pkg = (name: string) => JSON.stringify({ dependencies: { [name]: '1.0.0' } });

describe('Node frameworks', () => {
  it('Hono: cross-file mounts, ordered middleware and handler checks', () => {
    const result = scan({
      'package.json': pkg('hono'),
      'src/app.ts': `import { Hono } from "hono";
import { users } from "./users.js";
export const app = new Hono();
app.get("/health", (c) => c.text("ok"));
app.use("*", requireToken);
app.route("/api", users);`,
      'src/users.ts': `import { Hono } from "hono";
export const users = new Hono().use("/users/*", onlyStaff).get("/users/:id", async (c) => { await requireOrg(c); return c.json({}); });`,
    });
    expect(result.apps).toEqual(['hono']);
    expect(result.routes).toEqual([
      'GET /api/users/:id [requireToken | onlyStaff | requireOrg(c)]',
      'GET /health []',
    ]);
  });
  it('follows one level into a service and ignores query chains', () => {
    expect(scan({
      'package.json': pkg('hono'),
      'app.ts': `import { Hono } from "hono";
import * as s from "./service";
const app = new Hono();
app.delete("/orders/:id", (c) => s.remove(c));`,
      'service.ts': `export async function remove(c) { requireAccess(c); await db.select({ role: 1 }).from(users).where(x); }`,
    }).routes).toEqual(['DELETE /orders/:id [requireAccess(c)]']);
  });
  it('Express: routers, route chains and mount middleware', () => {
    const result = scan({
      'package.json': pkg('express'),
      'index.js': `const express = require("express");
const admin = require("./admin");
const app = express();
app.use("/admin", auth, admin);
app.route("/items").get(list).post(isOwner, create);`,
      'admin.js': `const { Router } = require("express");
const router = Router();
router.delete("/:id", requireRole("admin"), remove);
module.exports = router;`,
    });
    expect(result.routes).toEqual([
      'DELETE /admin/:id [auth | requireRole("admin")]',
      'GET /items []',
      'POST /items [isOwner]',
    ]);
  });
  it('Fastify: plugins with prefixes and route hooks', () => {
    const result = scan({
      'package.json': pkg('fastify'),
      'server.ts': `import Fastify from "fastify";
import users from "./users";
const app = Fastify();
app.register(users, { prefix: "/v1" });`,
      'users.ts': `export default async function users(fastify) {
  fastify.addHook("onRequest", verifyToken);
  fastify.get("/users", { preHandler: [requireAdmin] }, async () => []);
  fastify.route({ method: "POST", url: "/users", handler: create });
}`,
    });
    expect(result.routes).toEqual([
      'GET /v1/users [verifyToken | requireAdmin]',
      'POST /v1/users [verifyToken]',
    ]);
  });
  it('Koa and Elysia', () => {
    expect(scan({
      'package.json': pkg('koa'),
      'app.js': `const Koa = require("koa"); const Router = require("@koa/router");
const app = new Koa(); const router = new Router({ prefix: "/api" });
router.get("user", "/users/:id", authorize, show);
app.use(router.routes());`,
    }).routes).toEqual(['GET /api/users/:id [authorize]']);
    expect(scan({
      'package.json': pkg('elysia'),
      'app.ts': `import { Elysia } from "elysia";
new Elysia(); const app = new Elysia().group("/v1", g => g.get("/me", me, { beforeHandle: requireSession }));`,
    }).routes).toEqual(['GET /v1/me [requireSession]']);
  });
});

describe('Go frameworks', () => {
  const mod = (dependency: string) => `module example.com/api\nrequire ${dependency} v1.0.0\n`;
  it('Gin: groups, route middleware and register helpers', () => {
    expect(scan({
      'go.mod': mod('github.com/gin-gonic/gin'),
      'main.go': `package main
func register(g *gin.RouterGroup) { g.GET("/users", listUsers) }
func main() {
  r := gin.Default()
  api := r.Group("/api", AuthRequired())
  api.DELETE("/users/:id", RequireAdmin, remove)
  register(api)
}`,
    }).routes).toEqual(['DELETE /api/users/:id [AuthRequired() | RequireAdmin]', 'GET /api/users [AuthRequired()]']);
  });
  it('Echo, Fiber and Gorilla Mux', () => {
    expect(scan({ 'go.mod': mod('github.com/labstack/echo/v4'), 'main.go': `package main
func main() { e := echo.New(); g := e.Group("/admin"); g.Use(JWT()); g.GET("/stats", stats, OnlyAdmin) }` }).routes)
      .toEqual(['GET /admin/stats [JWT() | OnlyAdmin]']);
    expect(scan({ 'go.mod': mod('github.com/gofiber/fiber/v2'), 'main.go': `package main
func main() { app := fiber.New(); app.Use(logger); app.Get("/me", protected, me) }` }).routes)
      .toEqual(['GET /me [logger | protected]']);
    expect(scan({ 'go.mod': mod('github.com/gorilla/mux'), 'main.go': `package main
func main() { r := mux.NewRouter(); s := r.PathPrefix("/api").Subrouter(); s.Use(authMiddleware); s.HandleFunc("/users/{id}", show).Methods("GET", "PUT") }` }).routes)
      .toEqual(['GET /api/users/{id} [authMiddleware]', 'PUT /api/users/{id} [authMiddleware]']);
  });
});

describe('Python frameworks', () => {
  it('FastAPI: included routers and dependencies', () => {
    expect(scan({
      'requirements.txt': 'fastapi==0.110\n',
      'app/main.py': `from fastapi import FastAPI, Depends
from .routers import items
app = FastAPI()
app.include_router(items.router, prefix="/api", dependencies=[Depends(verify_token)])
`,
      'app/routers/items.py': `from fastapi import APIRouter, Depends
router = APIRouter(prefix="/items")
@router.get("/{item_id}")
def read(item_id: int, user = Depends(get_current_user), db = Depends(get_db)):
    check_owner(user, item_id)
`,
    }).routes).toEqual(['GET /api/items/{item_id} [Depends(verify_token) | Depends(get_current_user) | check_owner(user, item_id)]']);
  });
  it('Flask: blueprints and decorators', () => {
    expect(scan({
      'requirements.txt': 'Flask>=3\n',
      'app.py': `from flask import Flask, Blueprint
admin = Blueprint("admin", __name__, url_prefix="/admin")
@admin.route("/users", methods=["POST"])
@login_required
def create():
    pass
app = Flask(__name__)
app.register_blueprint(admin)
`,
    }).routes).toEqual(['POST /admin/users [login_required]']);
  });
  it('Django: included URL configurations and view decorators', () => {
    expect(scan({
      'requirements.txt': 'Django>=5\n',
      'mysite/urls.py': `from django.urls import path, include
urlpatterns = [path("shop/", include("shop.urls"))]
`,
      'shop/urls.py': `from django.urls import path
from . import views
urlpatterns = [path("orders/<int:pk>/", views.order)]
`,
      'shop/views.py': `@login_required
@require_http_methods(["GET"])
def order(request, pk):
    pass
`,
    }).routes).toEqual(['GET /shop/orders/:pk [login_required]']);
  });
});

describe('Java, C#, PHP and Ruby frameworks', () => {
  it('Spring', () => {
    expect(scan({
      'pom.xml': '<artifactId>spring-boot-starter-web</artifactId>',
      'src/main/java/UserController.java': `@RestController
@RequestMapping("/api/users")
public class UserController {
  @PreAuthorize("hasRole('ADMIN')")
  @DeleteMapping("/{id}")
  public void remove(Long id) { service.checkTenant(id); }
}`,
    }).routes).toEqual([`DELETE /api/users/{id} [@PreAuthorize("hasRole('ADMIN')") | service.checkTenant(id)]`]);
  });
  it('ASP.NET Core controllers and minimal APIs', () => {
    expect(scan({
      'Api.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>',
      'UsersController.cs': `[ApiController]
[Route("api/[controller]")]
[Authorize]
public class UsersController : ControllerBase {
  [HttpGet("{id:int}")]
  public IActionResult Get(int id) => Ok();
}`,
      'Program.cs': `var app = builder.Build();
var admin = app.MapGroup("/admin").RequireAuthorization("Admin");
admin.MapPost("/jobs", () => Results.Ok()).AllowAnonymous();`,
    }).routes).toEqual([
      'GET /api/users/{id} [Authorize]',
      'POST /admin/jobs [.RequireAuthorization("Admin") | .AllowAnonymous()]',
    ]);
  });
  it('Laravel groups, resources and controller middleware', () => {
    const routes = scan({
      'composer.json': JSON.stringify({ require: { 'laravel/framework': '^11' } }),
      'routes/api.php': `<?php
Route::middleware('auth:sanctum')->prefix('v1')->group(function () {
    Route::get('/posts/{post}', [PostController::class, 'show'])->can('view', 'post');
    Route::apiResource('tags', TagController::class)->only(['index']);
});`,
    }).routes;
    expect(routes).toEqual(['GET /api/v1/posts/{post} [auth:sanctum | can:view,post]', 'GET /api/v1/tags [auth:sanctum]']);
  });
  it('Rails resources, namespaces and before_action', () => {
    const result = scan({
      'Gemfile': 'gem "rails", "~> 7.1"\n',
      'config/routes.rb': `Rails.application.routes.draw do
  namespace :admin do
    resources :users, only: [:index, :destroy]
  end
  get "health", to: "status#show"
end`,
      'app/controllers/application_controller.rb': 'class ApplicationController < ActionController::Base\n  before_action :authenticate_user!\nend\n',
      'app/controllers/admin/users_controller.rb': 'class Admin::UsersController < ApplicationController\n  before_action :require_admin, only: :destroy\n  def destroy\n  end\nend\n',
    });
    expect(result.routes).toEqual([
      'DELETE /admin/users/:id [before_action :authenticate_user! | before_action :require_admin, only: :destroy]',
      'GET /admin/users [before_action :authenticate_user!]',
      'GET /health []',
    ]);
  });
});

describe('Rust frameworks', () => {
  it('Axum nesting and layers', () => {
    expect(scan({
      'Cargo.toml': '[dependencies]\naxum = "0.7"\n',
      'src/main.rs': `fn users() -> Router { Router::new().route("/users", get(list).post(create)).route_layer(from_fn(auth)) }
async fn main() { let app = Router::new().route("/health", get(health)).nest("/api", users()); }`,
    }).routes).toEqual(['GET /api/users [from_fn(auth)]', 'GET /health []', 'POST /api/users [from_fn(auth)]']);
  });
  it('Actix attribute routes inside scopes', () => {
    expect(scan({
      'Cargo.toml': '[dependencies]\nactix-web = "4"\n',
      'src/main.rs': `#[get("/stats")]
async fn stats(user: AuthUser) -> impl Responder { "" }
fn main() { App::new().service(web::scope("/admin").wrap(HttpAuthentication::bearer(validator)).service(stats)); }`,
    }).routes).toEqual(['GET /admin/stats [HttpAuthentication::bearer(validator) | user: AuthUser]']);
  });
});

describe('framework test templates', () => {
  const expected: Record<string, RegExp> = {
    hono: /app\.request\("\/users\/1"/, express: /request\(app\)\.get/, fastify: /app\.inject/, koa: /app\.callback/, elysia: /app\.handle/,
    'go-gin': /handler\.ServeHTTP/, 'go-fiber': /app\.Test/, fastapi: /TestClient/, flask: /test_client/, django: /Client\(\)/,
    spring: /MockMvc/, aspnet: /WebApplicationFactory/, laravel: /assertStatus\(403\)/, rails: /assert_response 403/, axum: /oneshot/, actix: /call_service/,
  };
  it('uses each framework test client and leaves scenarios skipped', () => {
    for (const [framework, pattern] of Object.entries(expected)) {
      const code = generateTest({ framework, method: 'GET', path: '/users/1' } as ProjectRoute, [{ profile: 'Guest "#{x}" $y', access: 'deny', expectedStatus: 403 }]);
      expect(code, framework).toMatch(pattern);
      expect(code, framework).toMatch(/skip|Skip|Disabled|ignore/);
    }
  });
  it('does not let a profile name interpolate in Ruby or PHP', () => {
    const code = generateTest({ framework: 'rails', method: 'GET', path: '/a' } as ProjectRoute, [{ profile: "#{boom}'", access: 'deny' }]);
    expect(code).toContain("test '#{boom}\\': deny' do");
  });
});
