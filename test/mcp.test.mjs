// End-to-end: an MCP client against this Worker and the real Honeydew Worker, both in a local `wrangler dev`.
// If a change to Honeydew fails here, change the calls in src/tools.js with it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const PORT = 8799;
const URL_ = `http://127.0.0.1:${PORT}/mcp`;
const HONEYDEW = 'test/honeydew.jsonc';
const state = mkdtempSync(join(tmpdir(), 'honeydew-mcp-'));
let dev;
let client;

before(async () => {
  execFileSync('npx', ['wrangler', 'd1', 'migrations', 'apply', 'food-inventory', '--local', '--persist-to', state, '-c', HONEYDEW], { stdio: 'ignore' });
  dev = spawn('npx', ['wrangler', 'dev', '-c', 'test/signed-in.jsonc', '-c', HONEYDEW, '--local', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', state], {
    stdio: 'ignore', detached: true,
  });
  for (let i = 0; i < 120; i++) {
    try {
      client = new Client({ name: 'test', version: '1' });
      await client.connect(new StreamableHTTPClientTransport(new URL(URL_)));
      await call('list_items');
      return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('wrangler dev did not start');
});

after(async () => {
  await client?.close();
  try { process.kill(-dev.pid); } catch {}
  rmSync(state, { recursive: true, force: true });
});

async function call(name, args = {}) {
  const { content, isError } = await client.callTool({ name, arguments: args });
  if (isError) throw new Error(content[0].text);
  return JSON.parse(content[0].text);
}

test('only the deleting tools are marked destructive', async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.filter((t) => t.annotations.destructiveHint).map((t) => t.name).sort(), ['delete_item', 'delete_list', 'delete_task']);
  assert.deepEqual(tools.filter((t) => t.annotations.readOnlyHint).map((t) => t.name).sort(), ['list_items', 'list_tasks']);
});

test('add, find, change and delete an item', async () => {
  const added = await call('add_item', { name: 'Oat milk', places: ['Home'] });
  assert.equal(added.already_existed, false);
  assert.equal(added.item.needed, true);
  const { id } = added.item;

  const again = await call('add_item', { name: ' oat MILK' });
  assert.deepEqual([again.already_existed, again.item.id, again.item.places], [true, id, ['Home']]);

  assert.deepEqual((await call('update_item', { id, name: 'Oatly' })).item.places, ['Home'], 'renaming keeps the places');
  assert.deepEqual((await call('update_item', { id, places: ['Lake house'] })).item.places, ['Lake house']);

  assert.equal((await call('update_item', { id, needed: false })).item.needed, false);
  assert.deepEqual((await call('list_items')).items, []);
  assert.deepEqual((await call('list_items', { all: true, search: 'OAT' })).items.map((i) => i.id), [id]);
  await assert.rejects(call('update_item', { id, places: ['Home'] }), /Set needed to true/);

  await call('update_item', { id, needed: true });
  await assert.rejects(call('update_item', { id, list: null, needed: true }), /no list/);
  const off = (await call('update_item', { id, list: null })).item;
  assert.deepEqual([off.needed, off.list, off.places, off.name], [false, null, [], 'Oatly'], 'off the list, but still in Honeydew');

  await call('delete_item', { id });
  await assert.rejects(call('update_item', { id, needed: true }), /deleted/);
});

test('lists and tags', async () => {
  const today = (await call('add_list', { name: 'Today', places: ['Home'] })).list;
  const { item } = await call('add_item', { name: 'Cat litter', list: 'today', tags: ['Pets'] });
  assert.deepEqual([item.list, item.places, item.tags], ['Today', ['Home'], ['Pets']], "it gets the list's places");
  const { id } = item;

  const again = (await call('add_item', { name: 'cat litter', tags: ['pets', 'Home'] })).item;
  assert.deepEqual([again.list, again.tags], ['Today', ['Pets', 'Home']], 'it stays on its list, and "pets" is "Pets"');
  const other = (await call('add_item', { name: 'Dog food', tags: ['PETS'] })).item;
  assert.deepEqual([other.list, other.places, other.tags], ['To get', [], ['Pets']]);

  assert.deepEqual((await call('list_items', { list: 'Today' })).items.map((i) => i.id), [id]);
  assert.equal((await call('list_items', { search: 'pets' })).items.length, 2);

  await assert.rejects(call('add_item', { name: 'Never made', list: 'Tomorrow' }), /The lists are: To get, Today/);
  await assert.rejects(call('add_item', { name: 'Never made', places: ['Mars'] }), /The places are: Home, Lake house/);
  assert.deepEqual((await call('list_items', { all: true, search: 'Never' })).items, []);

  const moved = (await call('update_item', { id, list: 'To get', tags: [] })).item;
  assert.deepEqual([moved.list, moved.places, moved.tags], ['To get', ['Home'], []]);
  await call('update_item', { id, list: 'Today' });
  assert.deepEqual((await call('update_list', { id: today.id, name: 'Now' })).list.places, ['Home']);
  assert.deepEqual((await call('update_list', { id: today.id, tags: ['Weekly'] })).list, { id: today.id, name: 'Now', places: ['Home'], tags: ['Weekly'] });
  await call('delete_list', { id: today.id });
  assert.equal((await call('list_items', { search: 'litter' })).items[0].list, 'To get');
  for (const i of [id, other.id]) await call('delete_item', { id: i });
});

test('add, finish and delete a task', async () => {
  const { id } = (await call('add_task', { name: 'Fix the gate', places: ['Lake house'] })).task;
  const listed = await call('list_tasks');
  assert.deepEqual(listed.tasks.map((t) => [t.name, t.done]), [['Fix the gate', false]]);
  assert.deepEqual(listed.places, ['Home', 'Lake house']);

  assert.equal((await call('update_task', { id, repeat_days: 7 })).task.repeat_days, 7);
  const done = (await call('update_task', { id, done: true })).task;
  assert.ok(done.comes_back > done.done_at);
  assert.deepEqual([done.done, done.places], [true, ['Lake house']]);
  assert.deepEqual((await call('list_tasks')).tasks, []);
  assert.equal((await call('list_tasks', { all: true })).tasks.length, 1);

  await call('delete_task', { id });
  await assert.rejects(call('update_task', { id, done: true }), /deleted/);
});

test('nudge about a task that is left', async () => {
  const { id } = (await call('add_task', { name: 'Rake' })).task;
  assert.deepEqual(await call('nudge', { task_id: id }), { sent: [], missed: [] }, 'nobody else shares it yet');
  await call('delete_task', { id });
  await assert.rejects(call('nudge', { task_id: id }), /isn't left to do/);
});

test("Honeydew's own errors reach the client", async () => {
  await assert.rejects(call('add_task', { name: 'x', places: ['Mars'] }), /Unknown place/);
  await assert.rejects(call('delete_list', { id: 1 }), /Keep at least one list/);
});

test('answers clients on the 2025 protocol, and only JSON at /mcp', async () => {
  const post = (path, type) => fetch(new URL(path, URL_), {
    method: 'POST',
    headers: { 'Content-Type': type, Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'old', version: '1' } } }),
  });
  const res = await post('/mcp', 'application/json');
  assert.equal(res.status, 200);
  assert.match(await res.text(), /"protocolVersion":"2025-11-25"/);
  // A web page can send text/plain across sites without asking first, so it must not be accepted.
  assert.equal((await post('/mcp', 'text/plain')).status, 415);
  assert.equal((await post('/', 'application/json')).status, 404);
});
