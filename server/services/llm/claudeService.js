/**
 * claudeService.js — Anthropic Claude provider wrapper
 * Uses @anthropic-ai/sdk (installed in server/package.json).
 *
 * Exported: { generate }
 *   generate(messages, systemPrompt, options) → string
 */

const Anthropic = require('@anthropic-ai/sdk');

let _client = null;

function getClient() {
  if (!_client) {
    const key = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY;
    if (!key) throw new Error('ANTHROPIC_API_KEY / CLAUDE_API_KEY is not set in environment.');
    _client = new Anthropic({ apiKey: key });
  }
  return _client;
}

/**
 * @param {Array<{role:'user'|'assistant', content:string}>} messages
 * @param {string} systemPrompt
 * @param {object} options  — { model, maxTokens, temperature }
 * @returns {Promise<string>}
 */
async function generate(messages, systemPrompt = '', options = {}) {
  const client = getClient();
  const modelName = options.model || process.env.CLAUDE_MODEL || 'claude-3-5-sonnet-20241022';

  const response = await client.messages.create({
    model: modelName,
    max_tokens: options.maxTokens || 1024,
    temperature: options.temperature ?? 0.3,
    system: systemPrompt || undefined,
    messages: messages.map(m => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: m.content,
    })),
  });

  const block = response.content?.[0];
  return block && block.type === 'text' ? block.text : '';
}

module.exports = { generate };
