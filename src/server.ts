import { McpServer } from "@modelcontextprotocol/server";
import { SERVER_NAME, SERVER_VERSION } from "./constants.js";
import { instrumentToolLogging } from "./logging/instrument.js";
import { registerPrompts } from "./prompts.js";
import { registerResources } from "./resources.js";
import { registerConfigTools } from "./tools/config.js";
import { registerConnectionTools } from "./tools/connections.js";
import { registerExecTools } from "./tools/exec.js";
import { registerForwardingTools } from "./tools/forwarding.js";
import { registerHostTools } from "./tools/hosts.js";
import { registerSecurityTools } from "./tools/security.js";
import { registerSftpTools } from "./tools/sftp.js";
import { registerShellTools } from "./tools/shells.js";

/** Factory used by both stdio and HTTP transports. */
export function createServer(): McpServer {
  // Capabilities (listChanged / subscribe) are advertised as tools/resources/prompts register.
  const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION,
  });

  // Audit logging must wrap registerTool before any tool is registered.
  instrumentToolLogging(server);

  registerHostTools(server);
  registerConfigTools(server);
  registerConnectionTools(server);
  registerExecTools(server);
  registerShellTools(server);
  registerSftpTools(server);
  registerForwardingTools(server);
  registerSecurityTools(server);
  registerResources(server);
  registerPrompts(server);

  return server;
}
