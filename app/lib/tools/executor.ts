// lib/tools/executor.ts - Fixed role type issue
import type {
  ChatCompletionMessageParam,
  ChatCompletionToolMessageParam
} from 'openai/resources/chat';
import type { ChatCompletionMessageFunctionToolCall } from 'openai/resources/chat/completions';
import { getTools } from './enabled';

type FunctionArguments = Record<string, unknown>;
type ToolResult = string | Record<string, unknown> | Array<unknown> | number | boolean | null;
type ToolHandler = (args: FunctionArguments) => Promise<ToolResult>;

// Map tool names to handler file names
const toolHandlerMap: Record<string, string> = {
  'get_weather': 'weather',
  'calculator': 'calc',
  'code_exec': 'code-exec'
};

/**
 * R02-M3: a tool runs only if it is one the model was offered. The model's output is untrusted: it can
 * name any tool, so the list that `getTools()` returns (settings, ENABLE_GENERIC_TOOLS, ENABLE_CODE_EXEC)
 * decides what runs, not just what the model is told. Pass `allowedTools` to narrow it further.
 */
export async function executeTools(
  toolCalls: ChatCompletionMessageFunctionToolCall[],
  messages: ChatCompletionMessageParam[],
  options: { allowedTools?: readonly string[] } = {}
): Promise<ChatCompletionMessageParam[]> {
  const offered = new Set(getTools().map(tool => ('function' in tool ? tool.function.name : '')));
  const allowed = options.allowedTools
    ? new Set(options.allowedTools.filter(name => offered.has(name)))
    : offered;

  for (const toolCall of toolCalls) {
    if (toolCall.type !== 'function') {
      console.warn('Non-function tool call:', toolCall);
      continue;
    }

    const toolFn = toolCall.function;
    const toolName = toolFn.name;

    try {
      if (!allowed.has(toolName)) {
        throw new Error(`Tool ${toolName} is not enabled`);
      }

      // Map tool name to handler file name
      const handlerFileName = toolHandlerMap[toolName];
      if (!handlerFileName) {
        throw new Error(`Unknown tool: ${toolName}`);
      }

      console.log(`[Tool Executor] Loading handler for ${toolName} from ./handlers/${handlerFileName}`);

      const handlerModule = await import(`./handlers/${handlerFileName}`);
      const handler = handlerModule.default as ToolHandler;

      if (!handler) {
        throw new Error(`No default handler in ${handlerFileName}`);
      }
      
      let args: FunctionArguments;
      try {
        args = JSON.parse(toolFn.arguments ?? '{}');
        console.log(`[Tool Executor] Parsed arguments for ${toolName}:`, args);
      } catch (parseError: unknown) {
        void parseError;
        throw new Error(`Invalid tool arguments JSON: ${toolFn.arguments}`);
      }

      console.log(`[Tool Executor] Executing ${toolName}...`);
      const result = await handler(args);
      console.log(`[Tool Executor] ${toolName} result:`, result);

      // Use type assertion - SDK allows 'tool' role for tool responses
      const toolMessage: ChatCompletionToolMessageParam = {
        role: 'tool',
        tool_call_id: toolCall.id,
        content: typeof result === 'string' ? result : JSON.stringify(result)
      };
      messages.push(toolMessage);

    } catch (error) {
      console.error(`[Tool Executor] Tool ${toolName} failed:`, error);
      console.error(`[Tool Executor] Stack trace:`, error instanceof Error ? error.stack : 'No stack trace');

      const errorMessage: ChatCompletionToolMessageParam = {
        role: 'tool',
        tool_call_id: toolCall.id,
        content: JSON.stringify({
          error: error instanceof Error ? error.message : 'Execution failed',
          tool: toolName
        })
      };
      messages.push(errorMessage);
    }
  }

  console.log(`[Tool Executor] Completed ${toolCalls.length} tool call(s)`);
  return messages;
}
