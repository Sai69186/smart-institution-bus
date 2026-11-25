/**
 * llmService.js — Common LLM Interface
 * Dispatches prompt generation to the configured LLM provider (Gemini, Claude, OpenAI).
 */

const gemini = require('./geminiService');
const claude = require('./claudeService');
const openai = require('./openaiService');
const groq   = require('./groqService');

const PROVIDERS = {
  gemini,
  groq,
  claude,
  openai,
};

/**
 * Generate completion across providers with unified signature.
 *
 * @param {Array<{role:'user'|'assistant', content:string}>} messages
 * @param {string} systemPrompt
 * @param {object} options
 *   - provider: 'gemini' | 'claude' | 'openai' (defaults to process.env.LLM_PROVIDER || 'gemini')
 *   - model: string
 *   - maxTokens: number
 *   - temperature: number
 * @returns {Promise<{text: string, provider: string, latencyMs: number}>}
 */
async function generate(messages, systemPrompt = '', options = {}) {
  const providerKey = (options.provider || process.env.LLM_PROVIDER || 'gemini').toLowerCase();
  const provider = PROVIDERS[providerKey];

  if (!provider) {
    throw new Error(`Unsupported LLM provider "${providerKey}". Supported: ${Object.keys(PROVIDERS).join(', ')}`);
  }

  const startTime = Date.now();
  try {
    const text = await provider.generate(messages, systemPrompt, options);
    const latencyMs = Date.now() - startTime;
    return {
      text,
      provider: providerKey,
      latencyMs,
    };
  } catch (err) {
    // If primary provider fails and fallback is enabled, optionally try secondary if configured
    console.warn(`[LLMService] Provider "${providerKey}" failed: ${err.message}`);
    throw err;
  }
}

module.exports = {
  generate,
  PROVIDERS: Object.keys(PROVIDERS),
};
