import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';

const INSTRUCTIONS = `Honeydew is a household app with items to get (food and anything else) and tasks to do.
An item stays in Honeydew after it is bought: "needed" says whether it is on a list to get now. To mark an item as got, set needed to false; don't delete it.
A needed item is on one list, such as "To get", and stays there once it is got, so it can be needed again. Items and lists can have tags, such as "Pets"; one exists while something has it.
Everyone sees only the Honeydew they are looking at in the app; someone who shares more than one switches there.
Places are optional, for items and tasks. list_items and list_tasks answer with the places there are.`;

const id = z.number().int().positive();
const name = z.string().trim().min(1).max(100);
const places = z.array(z.string()).describe('Where it is for: any of the places list_items answers with. Empty for no place.');
const list = z.string().describe('The name of a list that exists.');
const tags = z.array(z.string().trim().min(1).max(40)).max(20);

const repeatDays = z.number().int().min(1).max(365).nullable().describe('It comes back this many days after it was done, such as 7 for every week. Null for a task that doesn\'t repeat.');

const READ = { readOnlyHint: true, openWorldHint: false };
const ADD = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const CHANGE = { ...ADD, idempotentHint: true };
const DELETE = { ...CHANGE, destructiveHint: true };

const task = (t) => ({ id: t.id, name: t.name, done: t.done_at !== null, done_at: t.done_at, places: t.places, created_at: t.created_at,
  repeat_days: t.repeat_days, comes_back: t.done_at === null ? null : t.due_at, last_done_at: t.last_done_at, last_done_by: t.last_done_by });
const listView = (l) => ({ id: l.id, name: l.name, places: l.places, tags: l.tags });

const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** `api(method, path, body)` calls Honeydew. */
export function createServer(api) {
  const server = new McpServer({ name: 'honeydew', title: 'Honeydew', version: '0.1.0' }, { instructions: INSTRUCTIONS });

  // An error thrown by `run` reaches Claude as a failed tool call with its message.
  const tool = (toolName, title, annotations, description, input, run) =>
    server.registerTool(toolName, { title, description, annotations, inputSchema: z.object(input) },
      async (args) => ({ content: [{ type: 'text', text: JSON.stringify(await run(args)) }] }));

  // ---------- items ----------

  const item = (i, lists) => ({
    id: i.id, name: i.name, needed: i.needed_at !== null, needed_since: i.needed_at,
    list: lists.find((l) => l.id === i.list_id)?.name ?? null, places: i.places, tags: i.tags,
  });

  // Everything there is, after checking what the caller named, so that nothing is half changed.
  async function load(args) {
    const all = await api('GET', '/items');
    const unknown = args.places?.find((p) => !all.places.includes(p));
    if (unknown !== undefined) throw new Error(`Unknown place "${unknown}". The places are: ${all.places.join(', ')}`);
    const target = args.list === undefined ? undefined : all.lists.find((l) => same(l.name, args.list));
    if (args.list !== undefined && !target) throw new Error(`There is no list "${args.list}". The lists are: ${all.lists.map((l) => l.name).join(', ')}`);
    // "pets" joins "Pets" instead of starting a second tag.
    const spellings = [...all.items, ...all.lists].flatMap((i) => i.tags);
    return { ...all, target, tags: args.tags?.map((c) => spellings.find((s) => same(s, c)) ?? c) };
  }

  // Puts an item on a list. One that joins a list with places gets those, unless others are asked for.
  async function need(i, { lists, target }, where) {
    const to = target ?? lists.find((l) => l.id === i.list_id) ?? lists[0];
    const joins = to.id !== i.list_id && to.places.length > 0;
    return (await api('PUT', `/items/${i.id}/need`, { needed: true, list_id: to.id, places: where ?? (joins ? to.places : i.places) })).item;
  }

  tool('list_items', 'List items', READ,
    'Items in Honeydew, with the lists and places there are. By default only items needed now; set all to true to include the rest.',
    { all: z.boolean().default(false), search: z.string().optional().describe('Only items whose name or tag contains this'), list: list.optional() },
    async (args) => {
      const { items, lists, places: known, target } = await load({ list: args.list });
      const text = (args.search ?? '').trim().toLowerCase();
      const wanted = items.filter((i) => (args.all || i.needed_at !== null) && (!target || i.list_id === target.id)
        && [i.name, ...i.tags].some((s) => s.toLowerCase().includes(text)));
      return { items: wanted.map((i) => item(i, lists)), lists: lists.map(listView), places: known };
    });

  tool('add_item', 'Add an item', CHANGE,
    'Put an item on a list to get, by name. An item that is already in Honeydew is reused, not added twice. Without a list it stays on the one it is on, or goes on the first one.',
    {
      name, list: list.optional(), places: places.optional(),
      tags: tags.optional().describe('Tags to give it, besides any it has already'),
      needed: z.boolean().default(true).describe('False only saves the item in Honeydew, without putting it on a list'),
    },
    async (args) => {
      if (!args.needed && (args.list !== undefined || args.places?.length)) throw new Error('Only a needed item can have a list or places');
      const all = await load(args);
      const existing = all.items.find((i) => same(i.name, args.name));
      const extra = all.tags ?? [];
      let result = existing ?? (await api('POST', '/items', { name: args.name, tags: extra })).item;
      if (existing && extra.some((c) => !existing.tags.includes(c))) {
        result = (await api('PUT', `/items/${existing.id}`, { tags: [...existing.tags, ...extra] })).item;
      }
      if (args.needed) result = await need(result, all, args.places);
      return { item: item(result, all.lists), already_existed: Boolean(existing) };
    });

  tool('update_item', 'Change an item', CHANGE,
    'Rename an item, mark it needed or got (needed), move it to another list or take it off its list, or set its places or tags. What is left out stays as it is.',
    {
      id, name: name.optional(), needed: z.boolean().optional(), places: places.optional(),
      list: list.nullable().optional().describe('The name of a list that exists, or null to take the item off its list. It stays in Honeydew.'),
      tags: tags.optional().describe('Replaces the tags it has'),
    },
    async (args) => {
      const off = args.list === null;
      if (off && (args.needed || args.places?.length)) throw new Error('An item on no list can\'t be needed or have places');
      const all = await load({ ...args, list: args.list ?? undefined });
      let result = all.items.find((i) => i.id === args.id);
      if (!result) throw new Error('That item was deleted');
      const needed = !off && (args.needed ?? result.needed_at !== null);
      if (!needed && !off && (args.list !== undefined || args.places?.length)) throw new Error('Only a needed item can have a list or places. Set needed to true as well.');
      if (args.name !== undefined || args.tags) {
        result = (await api('PUT', `/items/${args.id}`, { name: args.name, tags: all.tags })).item;
      }
      if (off) result = (await api('PUT', `/items/${args.id}/need`, { needed: false, list_id: null })).item;
      else if (args.needed === false) result = (await api('PUT', `/items/${args.id}/need`, { needed: false })).item;
      if (needed && (args.needed || args.list !== undefined || args.places)) result = await need(result, all, args.places);
      return { item: item(result, all.lists) };
    });

  tool('delete_item', 'Delete an item', DELETE,
    'Delete an item and its photo from Honeydew for good. To mark it as got, use update_item with needed set to false instead.',
    { id },
    async (args) => {
      await api('DELETE', `/items/${args.id}`);
      return { deleted: args.id };
    });

  // ---------- lists ----------

  tool('add_list', 'Add a list', ADD, 'Make a new list to get, such as "Today".',
    { name, places: z.array(z.string()).default([]).describe('Places that items put on this list get. Empty for none.'), tags: tags.optional() },
    async (args) => {
      const all = await load(args);
      return { list: listView((await api('POST', '/lists', { ...args, tags: all.tags })).list) };
    });

  tool('update_list', 'Change a list', CHANGE,
    'Rename a list, or set its tags or the places that items put on it get. What is left out stays as it is. Items already on it keep their places.',
    { id, name: name.optional(), places: places.optional(), tags: tags.optional().describe('Replaces the tags it has') },
    async ({ id: listId, ...changes }) => {
      const all = await load(changes);
      const { list: changed } = await api('PUT', `/lists/${listId}`, { ...changes, tags: all.tags });
      return { list: listView(changed) };
    });

  tool('delete_list', 'Delete a list', DELETE, 'Delete a list for good. Its items move to the first list left. The last list can\'t be deleted.',
    { id },
    async (args) => {
      await api('DELETE', `/lists/${args.id}`);
      return { deleted: args.id };
    });

  // ---------- tasks ----------

  tool('list_tasks', 'List tasks', READ,
    'Tasks in Honeydew. By default only those still to do; set all to true to include finished ones.',
    { all: z.boolean().default(false) },
    async ({ all }) => {
      const { tasks, places: known } = await api('GET', '/tasks');
      return { tasks: tasks.filter((t) => all || t.done_at === null).map(task), places: known };
    });

  tool('add_task', 'Add a task', ADD, 'Add something that needs doing.',
    { name, places: places.optional(), repeat_days: repeatDays.optional() },
    async (args) => ({ task: task((await api('POST', '/tasks', args)).task) }));

  tool('update_task', 'Change a task', CHANGE,
    'Rename a task, mark it done or not done, or set its places or how often it repeats. One that repeats is marked not done by itself when it is due. What is left out stays as it is.',
    { id, name: name.optional(), done: z.boolean().optional(), places: places.optional(), repeat_days: repeatDays.optional() },
    async ({ id: taskId, ...changes }) => ({ task: task((await api('PUT', `/tasks/${taskId}`, changes)).task) }));

  tool('delete_task', 'Delete a task', DELETE,
    'Delete a task from Honeydew for good. To finish it, use update_task with done set to true instead.',
    { id },
    async (args) => {
      await api('DELETE', `/tasks/${args.id}`);
      return { deleted: args.id };
    });

  // ---------- people ----------

  tool('nudge', 'Nudge the others', ADD,
    'Send a notification now to the other people who share Honeydew, about one task or item, or about everything left if neither is given. A repeating task that was done comes back early. Use it only when the person asks for a nudge: adding something already notifies the others. Answers whom it reached and whom it missed.',
    { task_id: id.optional(), item_id: id.optional() },
    async (args) => {
      if (args.task_id && args.item_id) throw new Error('Nudge about one task or one item at a time');
      return api('POST', '/nudge', { task: args.task_id, item: args.item_id });
    });

  return server;
}
