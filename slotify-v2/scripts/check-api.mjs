// Checks that every API path the screens call exists in the backend, with the right method.
// Run: node scripts/check-api.mjs   (exits with 1 if anything does not match)
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = p => readFileSync(join(root, p), 'utf8');
const walk = d => readdirSync(join(root, d)).flatMap(f => {
  const p = join(d, f);
  return statSync(join(root, p)).isDirectory() ? walk(p) : [p];
});

// Backend routes: app.ts paths are absolute; each router file is mounted under a prefix.
const MOUNTS = {
  'backend/src/http/academicRoutes.ts': '/api/academic', 'backend/src/http/roomRoutes.ts': '/api/rooms',
  'backend/src/http/importRoutes.ts': '/api/import', 'backend/src/http/facultyRoutes.ts': '/api/faculty',
  'backend/src/http/curriculumRoutes.ts': '/api/curriculum', 'backend/src/http/allocationRoutes.ts': '/api/allocation',
  'backend/src/http/timetableRoutes.ts': '/api/timetable', 'backend/src/http/reportRoutes.ts': '/api/reports',
  'backend/src/http/app.ts': '',
};
const routes = [];
for (const [file, prefix] of Object.entries(MOUNTS)) {
  for (const m of read(file).matchAll(/\b(?:app|r|router)\.(get|post|put|patch|delete)\(\s*'([^']+)'/g)) {
    routes.push({ method: m[1].toUpperCase(), path: prefix + m[2], file });
  }
}
const segs = p => p.split('?')[0].split('/').filter(Boolean);
const matches = (route, path) => {
  const a = segs(route), b = segs(path);
  return a.length === b.length && a.every((s, i) => s.startsWith(':') || b[i] === ':x' || s === b[i]);
};

// Frontend calls: each '/api/…' literal. If it is the first argument of api.get/post/put/patch/del (with or
// without a type argument), the method is known; otherwise (a path passed to a helper) any method will do.
const calls = [];
for (const file of walk('frontend/src').filter(f => /\.(tsx?)$/.test(f) && !/[\\/](?:test|tests)[\\/]/.test(f))) {
  const src = read(file);
  for (const m of src.matchAll(/([`'"])(\/api\/[^`'"]*)\1/g)) {
    const before = src.slice(Math.max(0, m.index - 300), m.index);
    // Only the nearest call before the literal counts, so a call on an earlier line is never borrowed.
    const starts = [...before.matchAll(/api\.(get|post|put|patch|del)\b/g)];
    const last = starts[starts.length - 1];
    const call = last && /^api\.(get|post|put|patch|del)(?:<[\s\S]*>)?\(\s*$/.exec(before.slice(last.index));
    const method = call ? (call[1] === 'del' ? 'DELETE' : call[1].toUpperCase()) : 'ANY';
    const path = m[2].replace(/\$\{suffix\}/g, '').replace(/\$\{[^}]*\}/g, ':x');
    calls.push({ method, path, file });
  }
}

let bad = 0;
for (const c of calls) {
  const sameMethod = routes.some(r => (c.method === 'ANY' || r.method === c.method) && matches(r.path, c.path));
  if (!sameMethod) {
    const other = routes.filter(r => matches(r.path, c.path)).map(r => r.method);
    console.log(`MISSING  ${c.method} ${c.path}  (${c.file})${other.length ? `  — server has ${other.join(', ')}` : ''}`);
    bad++;
  }
}
console.log(`${calls.length} calls checked against ${routes.length} routes; ${bad} problem(s).`);
process.exit(bad ? 1 : 0);
