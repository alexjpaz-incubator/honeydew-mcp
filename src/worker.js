import { createMcpHandler } from '@modelcontextprotocol/server';
import { honeydew } from './honeydew.js';
import { createServer } from './tools.js';

export default {
  async fetch(request, env, ctx) {
    // Set only when Cloudflare Access signed the person in; see the README.
    if (!ctx.access) return new Response('Sign in first\n', { status: 403 });
    if (new URL(request.url).pathname !== '/mcp') return new Response('The MCP server is at /mcp\n', { status: 404 });
    const identity = await ctx.access.getIdentity();
    return createMcpHandler(() => createServer(honeydew(env, identity?.email))).fetch(request);
  },
};
