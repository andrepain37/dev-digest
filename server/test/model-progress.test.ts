import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { OpenRouterProvider } from '@devdigest/reviewer-core';
import { OpenAIProvider } from '../src/adapters/llm/openai.js';
import { AnthropicProvider } from '../src/adapters/llm/anthropic.js';

const chat = [
  { choices: [{ delta: { role: 'assistant' } }] },
  { choices: [{ delta: { reasoning: 'not JSON' } }] },
  { choices: [{ delta: { content: '{"ok":' } }] },
  { choices: [{ delta: { content: 'true}' }, finish_reason: 'stop' }] },
  { choices: [], usage: { prompt_tokens: 10, completion_tokens: 7, cost: 0.01 } },
];
const anthropic = [
  { type: 'message_start', message: { role: 'assistant', content: [], usage: { input_tokens: 10 } } },
  { type: 'ping' },
  { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', name: 'Check', input: {} } },
  { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"ok":true}' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 7 } },
  { type: 'message_stop' },
];

it.each([new OpenRouterProvider('test'), new OpenAIProvider('test'), new AnthropicProvider('test')])(
  '$id signals output once and retains structured results and usage',
  async (provider) => {
    const events = provider.id === 'anthropic' ? anthropic : chat;
    const body = events.map((e) =>
      ('type' in e ? `event: ${e.type}\n` : '') + `data: ${JSON.stringify(e)}\n\n`,
    ).join('');
    // Exercise the SDK stream parsers without a live provider.
    const client = Reflect.get(provider, 'client');
    client.fetch = async () => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
    const onProgress = vi.fn();
    const result = await provider.completeStructured({
      model: 'test', schemaName: 'Check', schema: z.object({ ok: z.boolean() }),
      messages: [{ role: 'user', content: 'Check' }], onProgress, maxRetries: 0,
    });
    expect(onProgress.mock.calls).toEqual([['output']]);
    expect(result).toMatchObject({ data: { ok: true }, tokensIn: 10, tokensOut: 7 });
    if (provider.id === 'openrouter') expect(result.costUsd).toBe(0.01);
  },
);
