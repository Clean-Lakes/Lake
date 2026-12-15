import type {MCPServerConfig} from './contracts';

type Launch = Pick<MCPServerConfig, 'transport' | 'command' | 'args'>;

// Only the stock invocation relies on the default data location. A custom
// environment or argument list may already select a different profile.
export function usesDefaultMottyDirectory(server: Launch, envConfigured: boolean) {
  return !envConfigured && server.transport === 'stdio'
    && server.command === '/Applications/Motty.app/Contents/MacOS/motty'
    && server.args.length === 1 && server.args[0] === 'mcp-serve';
}
