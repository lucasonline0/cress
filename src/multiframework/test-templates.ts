import { frameworks, type Framework } from './catalog.js';

export interface TemplateCase { label: string; requestPath: string; expectedStatus?: number; userId?: string; resourceId?: string; organizationId?: string }
type Render = (cases: TemplateCase[], method: string) => string;

const json = (value: string) => JSON.stringify(value);
/** Single-quoted literal for PHP and Ruby, which interpolate inside double quotes. */
const single = (value: string) => `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const fixture = (c: TemplateCase, quote = json) => `user=${quote(c.userId || 'TODO')}, resource=${quote(c.resourceId || 'TODO')}, organization=${quote(c.organizationId || 'TODO')}`;
const identifier = (index: number) => `scenario_${index + 1}`;
const each = (cases: TemplateCase[], block: (c: TemplateCase, index: number) => string) => cases.map(block).join('\n');

function javascript(setup: string, request: (c: TemplateCase, method: string) => string, status = 'response.status'): (runner: string) => Render {
  return runner => (cases, method) => `${runner === 'vitest' ? "import { describe, it, expect } from 'vitest';\n" : '// Jest globals must be enabled or imported from @jest/globals in your project.\n'}${setup}\n\n// TODO: configure credentials, request bodies and fixtures, then remove .skip.\ndescribe('authorization', () => {\n${each(cases, c => `  it.skip(${json(c.label)}, async () => {\n    // Fixture: ${fixture(c)}\n    const response = await ${request(c, method)};\n    ${c.expectedStatus ? `expect(${status}).toBe(${c.expectedStatus});` : '// TODO: assert the expected status.'}\n  });`)}\n});\n`;
}
const inProcess: Partial<Record<Framework, (runner: string) => Render>> = {
  hono: javascript("import { app } from './app'; // TODO: import your Hono app", (c, method) => `app.request(${json(c.requestPath)}, { method: ${json(method)} })`),
  elysia: javascript("import { app } from './app'; // TODO: import your Elysia app", (c, method) => `app.handle(new Request(${json(`http://localhost${c.requestPath}`)}, { method: ${json(method)} }))`),
  express: javascript("import request from 'supertest';\nimport { app } from './app'; // TODO: import your Express app", (c, method) => `request(app).${method.toLowerCase()}(${json(c.requestPath)})`),
  koa: javascript("import request from 'supertest';\nimport { app } from './app'; // TODO: import your Koa app", (c, method) => `request(app.callback()).${method.toLowerCase()}(${json(c.requestPath)})`),
  fastify: javascript("import { app } from './app'; // TODO: import your Fastify instance", (c, method) => `app.inject({ method: ${json(method)}, url: ${json(c.requestPath)} })`, 'response.statusCode'),
};

const goTest = (assign: string, handlerType: string, run: (c: TemplateCase, method: string) => string, status: string): Render => (cases, method) =>
  `package TODO // TODO: replace with the package containing the real router\n\nimport (\n  "net/http/httptest"\n  "testing"\n)\n\n// TODO: add the framework import and prepare users, credentials and resources.\nfunc TestAuthorization(t *testing.T) {\n  var ${assign} ${handlerType} // TODO: assign the actual router\n  if ${assign} == nil { t.Skip("TODO: configure router and fixtures") }\n${each(cases, c => `  t.Run(${json(c.label)}, func(t *testing.T) {\n    // Fixture: ${fixture(c)}\n    req := httptest.NewRequest(${json(method)}, ${json(c.requestPath)}, nil)\n    ${run(c, method)}\n    ${c.expectedStatus ? `if ${status} != ${c.expectedStatus} { t.Errorf("status = %d, want ${c.expectedStatus}", ${status}) }` : `_ = ${status} // TODO: assert the explicitly expected status`}\n  })`)}\n}\n`;
const goHandler = goTest('handler', 'http.Handler', () => 'response := httptest.NewRecorder()\n    handler.ServeHTTP(response, req)', 'response.Code');

const python = (setup: string, request: (c: TemplateCase, method: string) => string): Render => (cases, method) =>
  `import pytest\n${setup}\n\n# TODO: configure credentials and fixtures, then remove the skip markers.\n${each(cases, (c, index) => `\n@pytest.mark.skip(reason="TODO: configure fixtures")\ndef test_authorization_${identifier(index)}():\n    # ${json(c.label)}\n    # Fixture: ${fixture(c)}\n    response = ${request(c, method)}\n    ${c.expectedStatus ? `assert response.status_code == ${c.expectedStatus}` : '# TODO: assert the expected status.'}`)}\n`;

const templates: Partial<Record<Framework, Render>> = {
  'go-chi': goHandler, 'go-gin': goHandler, 'go-echo': goHandler, 'go-mux': goHandler,
  'go-fiber': goTest('app', '*fiber.App', () => 'response, err := app.Test(req)\n    if err != nil { t.Fatal(err) }', 'response.StatusCode'),
  fastapi: python('from fastapi.testclient import TestClient\nfrom app.main import app  # TODO: import your FastAPI app\n\nclient = TestClient(app)', (c, method) => `client.request(${json(method)}, ${json(c.requestPath)})`),
  flask: python('from app import app  # TODO: import your Flask app', (c, method) => `app.test_client().open(${json(c.requestPath)}, method=${json(method)})`),
  django: python('from django.test import Client  # requires pytest-django', (c, method) => `Client().generic(${json(method)}, ${json(c.requestPath)})`),
  spring: (cases, method) => `// TODO: add your package and application imports.\nimport org.junit.jupiter.api.Disabled;\nimport org.junit.jupiter.api.Test;\nimport org.springframework.beans.factory.annotation.Autowired;\nimport org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;\nimport org.springframework.boot.test.context.SpringBootTest;\nimport org.springframework.http.HttpMethod;\nimport org.springframework.test.web.servlet.MockMvc;\nimport static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;\nimport static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;\n\n@SpringBootTest\n@AutoConfigureMockMvc\nclass AuthorizationTest {\n  @Autowired MockMvc mvc;\n${each(cases, (c, index) => `\n  // ${json(c.label)} | Fixture: ${fixture(c)}\n  @Test @Disabled("TODO: configure fixtures")\n  void ${identifier(index)}() throws Exception {\n    mvc.perform(request(HttpMethod.valueOf(${json(method)}), ${json(c.requestPath)}))${c.expectedStatus ? `\n      .andExpect(status().is(${c.expectedStatus}));` : '; // TODO: assert the expected status.'}\n  }`)}\n}\n`,
  aspnet: (cases, method) => `// TODO: add your namespace; Program must be visible to the test project.\nusing System.Net.Http;\nusing Microsoft.AspNetCore.Mvc.Testing;\nusing Xunit;\n\npublic class AuthorizationTest : IClassFixture<WebApplicationFactory<Program>>\n{\n    private readonly HttpClient client;\n    public AuthorizationTest(WebApplicationFactory<Program> factory) => client = factory.CreateClient();\n${each(cases, (c, index) => `\n    // ${json(c.label)} | Fixture: ${fixture(c)}\n    [Fact(Skip = "TODO: configure fixtures")]\n    public async Task ${identifier(index)}()\n    {\n        var response = await client.SendAsync(new HttpRequestMessage(new HttpMethod(${json(method)}), ${json(c.requestPath)}));\n        ${c.expectedStatus ? `Assert.Equal(${c.expectedStatus}, (int)response.StatusCode);` : '// TODO: assert the expected status.'}\n    }`)}\n}\n`,
  laravel: (cases, method) => `<?php\n\nnamespace Tests\\Feature;\n\nuse Tests\\TestCase;\n\nclass AuthorizationTest extends TestCase\n{${each(cases, (c, index) => `\n    // ${json(c.label)} | Fixture: ${fixture(c)}\n    public function test_${identifier(index)}(): void\n    {\n        $this->markTestSkipped('TODO: configure fixtures');\n        $response = $this->json(${single(method)}, ${single(c.requestPath)});\n        ${c.expectedStatus ? `$response->assertStatus(${c.expectedStatus});` : '// TODO: assert the expected status.'}\n    }`)}\n}\n`,
  rails: (cases, method) => `require "test_helper"\n\nclass AuthorizationTest < ActionDispatch::IntegrationTest\n${each(cases, c => `  # Fixture: ${fixture(c, single)}\n  test ${single(c.label)} do\n    skip "TODO: configure fixtures"\n    process ${single(method.toLowerCase())}.to_sym, ${single(c.requestPath)}\n    ${c.expectedStatus ? `assert_response ${c.expectedStatus}` : '# TODO: assert the expected status.'}\n  end\n`)}end\n`,
  axum: (cases, method) => `use axum::{body::Body, http::Request};\nuse tower::ServiceExt;\n\n// TODO: import the function that builds your Router.\n${each(cases, (c, index) => `\n// ${json(c.label)} | Fixture: ${fixture(c)}\n#[tokio::test]\n#[ignore = "TODO: configure fixtures"]\nasync fn ${identifier(index)}() {\n    let request = Request::builder().method(${json(method)}).uri(${json(c.requestPath)}).body(Body::empty()).unwrap();\n    let response = app().oneshot(request).await.unwrap();\n    ${c.expectedStatus ? `assert_eq!(response.status().as_u16(), ${c.expectedStatus});` : '// TODO: assert the expected status.'}\n}`)}\n`,
  actix: (cases, method) => `use actix_web::{http::Method, test, App};\n\n// TODO: register the same services and middleware as the real application.\n${each(cases, (c, index) => `\n// ${json(c.label)} | Fixture: ${fixture(c)}\n#[actix_web::test]\n#[ignore = "TODO: configure fixtures"]\nasync fn ${identifier(index)}() {\n    let app = test::init_service(App::new() /* TODO: .configure(...) */).await;\n    let request = test::TestRequest::default().method(Method::from_bytes(b${json(method)}).unwrap()).uri(${json(c.requestPath)}).to_request();\n    let response = test::call_service(&app, request).await;\n    ${c.expectedStatus ? `assert_eq!(response.status().as_u16(), ${c.expectedStatus});` : '// TODO: assert the expected status.'}\n}`)}\n`,
};

/** Templates that exercise the framework's own test client. Returns null for the HTTP `fetch` template. */
export function frameworkTemplate(framework: Framework, method: string, cases: TemplateCase[], runner: string): string | null {
  const verb = /^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(method) ? method : 'GET';
  const render = inProcess[framework]?.(runner) ?? templates[framework];
  if (!render) return null;
  const note = verb === method ? '' : `${['Python'].includes(frameworks[framework].language) ? '#' : framework === 'rails' ? '#' : '//'} TODO: the route method is ${json(method)}; choose the verb to exercise.\n`;
  const code = render(cases, verb);
  return framework === 'laravel' ? code.replace('<?php\n', `<?php\n${note}`) : note + code;
}
