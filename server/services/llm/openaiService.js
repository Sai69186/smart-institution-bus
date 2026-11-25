/**
 * openaiService.js — OpenAI provider wrapper
 * Uses openai SDK (installed in server/package.json).
 *
 * Exported: { generate }
 *   generate(messages, systemPrompt, options) → string
 */

const OpenAI = require('openai');

let _client = null;

function getClient() {
  if (!_client) {
    const key = process.env.OPENAI_API_KEY;
    if (!key) throw new Error('OPENAI_API_KEY is not set in environment.');
    _client = new OpenAI({ apiKey: key });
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
  const modelName = options.model || process.env.OPENAI_MODEL || 'gpt-4o-mini';

  const fullMessages = [];
  if (systemPrompt) {
    fullMessages.push({ role: 'system', content: systemPrompt });
  }
  for (const m of messages) {
    fullMessages.push({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: m.content,
    });
  }

  const completion = await client.chat.completions.create({
    model: modelName,
    messages: fullMessages,
    max_tokens: options.maxTokens || 1024,
    temperature: options.temperature ?? 0.3,
  });

  return completion.choices?.[0]?.message?.content || '';
}

module.exports = { generate };
