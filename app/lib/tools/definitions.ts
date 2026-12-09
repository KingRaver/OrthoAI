// lib/tools/definitions.ts - JSON Schemas
import type { ChatCompletionTool } from 'openai/resources';

export const weatherTool: ChatCompletionTool[] = [{
  type: 'function',
  function: {
    name: 'get_weather',
    description: 'Get current weather for a city',
    parameters: {
      type: 'object',
      properties: {
        city: {
          type: 'string',
          description: 'City name (e.g., "New York")'
        }
      },
      required: ['city']
    }
  }
}];

export const calcTool: ChatCompletionTool[] = [{
  type: 'function',
  function: {
    name: 'calculator',
    description: 'Perform mathematical calculations including basic arithmetic, advanced functions (sqrt, sin, cos, log), and unit conversions',
    parameters: {
      type: 'object',
      properties: {
        expression: {
          type: 'string',
          description: 'Math expression to evaluate (e.g., "15 * 7 + 3", "sqrt(16)", "sin(pi/2)", "5 cm to inch")'
        }
      },
      required: ['expression']
    }
  }
}];
