export type McpConfigFormat = 'mcp-json' | 'editor-json';

function endpoint(origin: string): string {
  const url = new URL(origin);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('MCP endpoint must use http or https');
  }
  return `${url.origin}/mcp`;
}

export function buildMcpClientConfig(
  format: McpConfigFormat,
  origin: string,
  apiKey: string,
): string {
  if (!apiKey.trim()) throw new Error('API key is required');
  const server = {
    type: 'http',
    url: endpoint(origin),
    headers: { Authorization: `Bearer ${apiKey}` },
  };
  const config = format === 'editor-json'
    ? { servers: { concord: server } }
    : { mcpServers: { concord: server } };
  return `${JSON.stringify(config, null, 2)}\n`;
}
