/**
 * Writes docs/openapi.json from the live router: paths, methods, request schemas (from the zod validators)
 * and required permissions (from the guards). Run `npm run openapi` after changing a route.
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import router from '../src/routes';

interface Found { method: string; path: string; handlers: any[] }
function collect(r: any): Found[] {
  const shared: any[] = [];
  return r.stack.flatMap((l: any): Found[] => {
    if (l.route) return Object.keys(l.route.methods).map((method) => ({ method, path: l.route.path, handlers: [...shared, ...l.route.stack.map((s: any) => s.handle)] }));
    if (l.handle.stack) return collect(l.handle);
    shared.push(l.handle);
    return [];
  });
}
const json = (schema: z.ZodType): any => {
  const { $schema, ...rest } = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any', override: (c) => { if (c.zodSchema._zod.def.type === 'date') Object.assign(c.jsonSchema, { type: 'string', format: 'date-time' }); } }) as any;
  return rest;
};

const paths: Record<string, any> = {};
for (const r of collect(router)) {
  const perms: string[] | undefined = r.handlers.find((h) => h.permissions)?.permissions;
  const schema = (source: string) => r.handlers.find((h) => h.source === source)?.schema as z.ZodType | undefined;
  const parameters: any[] = [...r.path.matchAll(/:(\w+)/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
  const query = schema('query');
  if (query) {
    const q = json(query);
    for (const part of q.allOf ?? [q]) for (const [name, s] of Object.entries(part.properties ?? {})) parameters.push({ name, in: 'query', required: (part.required ?? []).includes(name), schema: s });
  }
  const body = schema('body');
  const key = r.path.replace(/:(\w+)/g, '{$1}');
  (paths[key] ??= {})[r.method] = {
    tags: [r.path.split('/')[1]],
    description: perms ? `Requires any of: ${perms.join(', ')}. Record-level rules are applied by the service.` : 'No route-level permission; see the service for record-level rules.',
    ...(perms ? { 'x-permissions': perms } : {}),
    ...(parameters.length ? { parameters } : {}),
    ...(body ? { requestBody: { required: true, content: { [r.path === '/documents' ? 'multipart/form-data' : 'application/json']: { schema: json(body) } } } } : {}),
    responses: Object.fromEntries(Object.entries({ '2XX': 'Success envelope', 400: 'Invalid input', 401: 'Missing or invalid token', 403: 'Not permitted', 404: 'Not found', 409: 'Conflicts with current state', 429: 'Rate limited', 500: 'Unexpected error' })
      .map(([code, description]) => [code, { description, content: { 'application/json': { schema: { $ref: '#/components/schemas/Envelope' } } } }])),
  };
}
const spec = {
  openapi: '3.1.0',
  info: { title: 'ProcuraX API', version: '1', description: 'Generated from the source. Response payloads under `data` are not yet described per endpoint.' },
  servers: [{ url: '/api/v1' }],
  security: [{ firebase: [] }],
  components: {
    securitySchemes: { firebase: { type: 'http', scheme: 'bearer', description: 'Firebase ID token' } },
    schemas: { Envelope: { type: 'object', properties: { success: { type: 'boolean' }, message: { type: 'string' }, data: {}, pagination: { type: ['object', 'null'] }, code: { type: 'string' }, errors: {}, requestId: { type: 'string' } } } },
  },
  paths,
};
writeFileSync(path.resolve(__dirname, '../../docs/openapi.json'), JSON.stringify(spec, null, 2) + '\n');
console.log(`Wrote ${Object.values(paths).reduce((n, p) => n + Object.keys(p).length, 0)} operations`);
