# Honeydew MCP server

Lets Claude read and change [Honeydew](https://github.com/alexjpaz-incubator/honeydew): items to get, lists, tags and tasks.

Address: `https://honeydew-mcp.agentjpaz.workers.dev/mcp`

## Connect

- **Claude (web, desktop and phone)**: on claude.ai, open Customize, Connectors, Add custom connector, and paste the address. Leave the
  OAuth fields empty. It then works in the phone app too.
- **Claude Code**: `claude mcp add --transport http honeydew https://honeydew-mcp.agentjpaz.workers.dev/mcp`, then `/mcp` to sign in.

Sign in the same way as in Honeydew.

## Tools

| | Read | Change | Delete |
|---|---|---|---|
| Items | `list_items` | `add_item`, `update_item` | `delete_item` |
| Lists | `list_items` | `add_list`, `update_list` | `delete_list` |
| Tasks | `list_tasks` | `add_task`, `update_task` | `delete_task` |

`nudge` sends the other people a notification. Adding an item or a task notifies them too, as in the app.

Photos are not included. `add_item` reuses an item with the same name.

## How it works

It holds no data. It calls the Honeydew Worker's HTTP API through a service binding, so Honeydew's rules apply, and passes on
the email of who is asking. A change to those routes that breaks this fails `npm test`, which runs the real Honeydew code
(`scripts/honeydew.mjs` fetches it to `.honeydew/`).

Cloudflare Access signs people in, with OAuth for MCP clients. The Worker
refuses a request that Access didn't sign in.
