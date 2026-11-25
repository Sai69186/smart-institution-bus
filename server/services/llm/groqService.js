/**
 * groqService.js — 100% Free Provider Wrapper (Meta Llama 3.3 / Llama 3.1 on Groq Cloud)
 * Groq uses the standard OpenAI-compatible API format and offers a free tier with no credit card.
 */

const OpenAI = require('openai');

let _client = null;

function getClient() {
  if (!_client) {
    const key = process.env.GROQ_API_KEY;
    if (!key) throw new Error('GROQ_API_KEY is not set in environment.');
    _client = new OpenAI({
      apiKey: key,
      baseURL: 'https://api.groq.com/openai/v1',
    });
  }
  return _client;
}

/**
 * @param {Array<{role:'user'|'assistant', content:string}>} messages
 * @param {string} systemPrompt
 * @param {object} options
 */
async function generate(messages, systemPrompt = '', options = {}) {
  const client = getClient();
  // Free fast model on Groq: llama-3.3-70b-versatile or llama-3.1-8b-instant
  const modelName = options.model || process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';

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
    temperature: options.temperature ?? 0.2,
  });

  return completion.choices?.[0]?.message?.content || '';
}

module.exports = { generate };
