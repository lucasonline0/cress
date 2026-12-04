export interface Section { title: string; text: string; items: string[] }

/** Everything the desktop app does. Keep it true to the screens. */
export const guide: Section[] = [
  { title: 'Open a project', text: 'Pick a folder. Cress reads the source on your device and never runs it or uploads it.', items: [
    'Applications are detected from their dependency files, so one repository with several APIs is read as several applications.',
    'Switch between recent projects at the bottom of the sidebar, or add another one.',
    'Rescan after you edit code (Ctrl R). Open a different folder with Ctrl O.',
  ] },
  { title: 'Supported frameworks', text: 'Depth differs between frameworks. Anything Cress cannot resolve is listed under Analysis limits.', items: [
    'TypeScript: NestJS, Next.js, Hono, Express, Fastify, Koa, Elysia.',
    'Go: Chi, Gin, Echo, Fiber, Gorilla Mux.',
    'Python: FastAPI, Flask, Django. Java: Spring. C#: ASP.NET Core.',
    'PHP: Laravel. Ruby: Rails. Rust: Axum, Actix Web.',
  ] },
  { title: 'Overview', text: 'The summary of the last scan.', items: [
    'A bar splits routes into declarations observed, review required and unresolved.',
    'Counts for routes, applications, routes with policies and unresolved identities open the matching screen.',
    'One card per detected application shows its routes, declarations and checks inside handlers.',
    'Global declarations are listed separately. Export the whole scan as JSON.',
  ] },
  { title: 'Access Explorer', text: 'Every route, and where its declarations are written.', items: [
    'Search by path, method or handler. Filter by framework, application, method and analysis state.',
    'Select a route to see its handler, source file and line.',
    'The middleware map shows declarations in source order, from the request to the handler, including checks inside the handler.',
    'Send a route straight to the Access Matrix or the Test Studio. Move through the list with the arrow keys.',
  ] },
  { title: 'Authorization Review', text: 'What changed between a Git revision and your working tree, including edits you have not committed.', items: [
    'Compare with a branch, tag or commit. Git must be installed; nothing is fetched or checked out.',
    'See routes added or removed and declarations added, removed or changed, with before and after.',
    'Check the changes against your expected access policies.',
    'Export the comparison as JSON or as an offline HTML report.',
    'A removed declaration asks for review. It does not prove a route became public.',
  ] },
  { title: 'Access Matrix', text: 'Write down what you expect, route by route.', items: [
    'Create profiles such as roles or account types.',
    'Mark each route as Allow, Deny or Conditional for each profile, and describe the condition.',
    'Record the declarations you require on a route.',
    'Save to .cress.json in your project, so the expectations live next to the code.',
    'The matrix records intent. It does not change or test your application.',
  ] },
  { title: 'Test Studio', text: 'Turn expectations into an editable test template.', items: [
    'Choose a route, then the scenarios: an unauthenticated request and the profiles you saved.',
    'Add scenarios for your own and a third-party resource, with fixture IDs and expected statuses.',
    'TypeScript projects use Jest or Vitest. Other frameworks use their own test client.',
    'Copy or export the code. Templates are generated skipped and are never run by Cress.',
  ] },
  { title: 'Coverage & Drift', text: 'How much of your API has a written expectation, and where the contract differs.', items: [
    'Policy Coverage shows which routes have a policy and what evidence was observed for it.',
    'Policies that match no single route are listed, so none disappears silently.',
    'Import an OpenAPI file (JSON or YAML) to find operations that differ between contract and code.',
    'Export the coverage report as JSON or HTML.',
  ] },
  { title: 'Search and shortcuts', text: 'Reach anything from the keyboard.', items: [
    'Ctrl K searches pages, actions and routes.',
    'Ctrl O opens a project, Ctrl R rescans, Ctrl comma opens Settings.',
  ] },
  { title: 'Make it yours', text: 'Settings, at the bottom of the sidebar.', items: [
    'Your name, theme (or follow the system), accent color, corners, density and animations.',
    'Clear the list of recent projects under Privacy and data.',
    'Open this window again under About.',
  ] },
  { title: 'Updates', text: 'Cress checks official GitHub Releases.', items: [
    'An amber download icon appears at the top right only when a newer release exists.',
    'On Linux, Cress restarts by itself after installing.',
    'On Linux the download is checked against its SHA-256 before installing. Windows and macOS builds are unsigned and updated by hand.',
  ] },
  { title: 'What Cress does not do', text: 'It reports what is written in the source.', items: [
    'It does not decide who can reach a route at runtime.',
    'It is not a vulnerability scanner.',
    'A declaration that was observed is not proof that it is enforced.',
  ] },
];
