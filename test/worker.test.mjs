// What the Worker does with who is asking, without a server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';

const URL_ = 'https://honeydew-mcp.example/mcp';
const listTasks = (headers) => new Request(URL_, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_tasks', arguments: {} } }),
});
const env = (seen) => ({
  HONEYDEW: { fetch: async (url, init) => { seen.push(new Request(url, init)); return Response.json({ tasks: [], places: [] }); } },
});

test('refuses a request that Access did not sign in', async () => {
  const seen = [];
  const res = await worker.fetch(listTasks({ 'Cf-Access-Authenticated-User-Email': 'fake@example.com' }), env(seen), {});
  assert.equal(res.status, 403);
  assert.equal(seen.length, 0);
});

test('tells Honeydew who is asking, from Access and not from the caller', async () => {
  const seen = [];
  const ctx = { access: { getIdentity: async () => ({ email: 'real@example.com' }) } };
  const res = await worker.fetch(listTasks({ 'Cf-Access-Authenticated-User-Email': 'fake@example.com' }), env(seen), ctx);
  assert.equal(res.status, 200);
  await res.text();
  assert.deepEqual(seen.map((r) => r.headers.get('Cf-Access-Authenticated-User-Email')), ['real@example.com']);
});
