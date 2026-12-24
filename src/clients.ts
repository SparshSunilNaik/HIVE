import { join } from 'node:path';
import { root } from './local.ts';

/** How to connect HIVE to another program. Only text: HIVE never edits the settings of another program. */
export function clientGuide(client: string | undefined): string | null {
  const args = [join(root, 'src/cli.ts'), 'mcp'];
  const node = process.execPath;
  const shell = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replaceAll("'", `'\\''`)}'`);
  const command = [node, ...args].map(shell).join(' ');
  const json = (v: unknown) => JSON.stringify(v, null, 2);
  switch (client) {
    case 'claude': return `Claude Code, for one project. Run this in the folder of that project:

  claude mcp add --scope local hive -- ${command}

Check it with "claude mcp list", or type /mcp in Claude Code.
Remove it with: claude mcp remove --scope local hive`;
    case 'codex': return `Codex, for one project. Add this to .codex/config.toml in the folder of that project (Codex reads it when you trust the project):

[mcp_servers.hive]
command = ${JSON.stringify(node)}
args = ${JSON.stringify(args)}
tool_timeout_sec = 90

Check it with "codex mcp list" in that folder.
Remove it by deleting these lines.`;
    case 'pi': return `Pi, for one project. Run this in the folder of that project:

  pi mcp add -l hive -- ${command}

It writes .pi/mcp.json there. Remove it with: pi mcp remove -l hive`;
    case 'opencode': return `OpenCode 2, for one project. Add this to opencode.json in the folder of that project:

${json({ mcp: { servers: { hive: { type: 'local', command: [node, ...args] } } } })}

Remove it by deleting the "hive" entry.`;
    case 'other': return `Any program that starts MCP servers over standard input and output:

${json({ mcpServers: { hive: { command: node, args } } })}

The server prints one JSON object per line and needs no key in its settings: it reads HIVE's client key itself.`;
    default: return null;
  }
}
