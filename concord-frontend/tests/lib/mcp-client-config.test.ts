import { describe, expect, it } from 'vitest';
import { buildMcpClientConfig } from '@/lib/mcp-client-config';

describe('buildMcpClientConfig', () => {
  it('builds generic .mcp.json with a bearer header', () => {
    expect(JSON.parse(buildMcpClientConfig('mcp-json', 'https://example.test/path', 'ck_test'))).toEqual({
      mcpServers: {
        concord: {
          type: 'http',
          url: 'https://example.test/mcp',
          headers: { Authorization: 'Bearer ck_test' },
        },
      },
    });
  });

  it('builds editor mcp.json with the servers key', () => {
    expect(JSON.parse(buildMcpClientConfig('editor-json', 'http://localhost:5050', 'ck_test'))).toEqual({
      servers: {
        concord: {
          type: 'http',
          url: 'http://localhost:5050/mcp',
          headers: { Authorization: 'Bearer ck_test' },
        },
      },
    });
  });

  it('rejects missing keys and non-http origins', () => {
    expect(() => buildMcpClientConfig('mcp-json', 'https://example.test', ' ')).toThrow();
    expect(() => buildMcpClientConfig('mcp-json', 'file:///tmp', 'ck_test')).toThrow();
  });
});
