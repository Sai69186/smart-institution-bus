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
  const primaryKey = (options.provider || process.env.LLM_PROVIDER || 'gemini').toLowerCase();
  const primary = PROVIDERS[primaryKey];

  if (!primary) {
    throw new Error(`Unsupported LLM provider "${primaryKey}". Supported: ${Object.keys(PROVIDERS).join(', ')}`);
  }

  // Try requested provider first; if it fails (invalid key / quota / outage)
  // automatically try any other configured provider with an API key set.
  const hasKey = {
    gemini: Boolean(process.env.GEMINI_API_KEY),
    groq:   Boolean(process.env.GROQ_API_KEY),
    openai: Boolean(process.env.OPENAI_API_KEY),
    claude: Boolean(process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY),
  };

  const candidates = options.provider
    ? [primaryKey]
    : [primaryKey, ...Object.keys(PROVIDERS).filter(k => k !== primaryKey && hasKey[k])];

  let lastErr = null;
  for (const key of candidates) {
    const startTime = Date.now();
    try {
      const text = await PROVIDERS[key].generate(messages, systemPrompt, options);
      return {
        text,
        provider: key,
        latencyMs: Date.now() - startTime,
      };
    } catch (err) {
      lastErr = err;
      console.warn(`[LLMService] Provider "${key}" failed: ${err.message}`);
    }
  }
  throw lastErr;
}

module.exports = {
  generate,
  PROVIDERS: Object.keys(PROVIDERS),
};
