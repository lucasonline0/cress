import { describe, expect, it } from 'vitest';
import { analyzeProjectSources } from '../src/multiframework/project.js';
import { siblingAnomalies } from '../src/multiframework/siblings.js';

const scan = (body: string) => analyzeProjectSources('/p', [
  { file: 'package.json', content: '{"dependencies":{"express":"1"}}' },
  { file: 'app.js', content: `const express = require("express"); const app = express();\n${body}` },
]);
const found = (body: string) => siblingAnomalies(scan(body)).map(a => `${a.method} ${a.path} ${a.expression} ${a.declaring}/${a.siblings}`);

describe('sibling routes', () => {
  it('reports the one write route without the check its siblings declare, with real counts', () => {
    expect(found(`app.post("/api/users", requireAdmin, a); app.put("/api/users/:id", requireAdmin, b);
app.delete("/api/users/:id", c); app.patch("/api/users/:id", requireAdmin, d); app.get("/api/users", e);`))
      .toEqual(['DELETE /api/users/:id requireAdmin 3/4']);
  });
  it('stays quiet for small groups, other resources, mixed groups and non-authorization middleware', () => {
    expect(found('app.post("/a", requireAdmin, x); app.put("/a/:id", y);')).toEqual([]);
    expect(found('app.post("/a", requireAdmin, x); app.post("/a/1", requireAdmin, y); app.post("/b", z);')).toEqual([]);
    expect(found('app.post("/a", requireAdmin, x); app.post("/a/1", y); app.post("/a/2", z);')).toEqual([]);
    expect(found('app.post("/a", cors(), x); app.post("/a/1", cors(), y); app.post("/a/2", z);')).toEqual([]);
  });
  it('recognizes common require and ensure guard names, but not data-layer calls', () => {
    for (const name of ['requireUser', 'requireSession', 'ensureAuthenticated', 'ensureLoggedIn', 'login_required', 'protect'])
      expect(found(`app.get("/a/1", ${name}, x); app.get("/a/2", ${name}, y); app.get("/a/3", z);`)).toEqual([`GET /a/3 ${name} 2/3`]);
    expect(found('app.get("/a/1", requireJson, x); app.get("/a/2", requireJson, y); app.get("/a/3", z);')).toEqual([]);
  });
});
