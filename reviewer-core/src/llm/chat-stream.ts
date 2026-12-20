import type OpenAI from 'openai';

/** Collect structured JSON, keeping reasoning out of the result and live log. */
export async function collectChatStream(
  stream: AsyncIterable<OpenAI.Chat.Completions.ChatCompletionChunk>,
  onOutput: () => void,
) {
  let content = '';
  let started = false;
  let usage: OpenAI.CompletionUsage | undefined;
  let finished = false;
  for await (const chunk of stream) {
    const error = (chunk as { error?: { message?: string } }).error;
    if (error) throw new Error(error.message ?? 'Provider stream failed');
    if (chunk.usage) usage = chunk.usage;
    const choice = chunk.choices[0];
    if (!choice) continue; // final usage-only frame
    if (String(choice.finish_reason) === 'error') throw new Error('Provider stream failed');
    if (choice.finish_reason) finished = true;
    const delta = choice.delta as typeof choice.delta & {
      reasoning?: string;
      reasoning_content?: string;
      reasoning_details?: unknown[];
    };
    if (!started && (delta.content || delta.reasoning || delta.reasoning_content || delta.reasoning_details?.length || delta.refusal)) {
      started = true;
      onOutput();
    }
    content += delta.content ?? '';
  }
  if (!finished) throw new Error('Provider stream ended before completion');
  return { choices: [{ message: { content } }], usage };
}
