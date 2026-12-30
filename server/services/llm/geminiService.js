/**
 * geminiService.js — Google Gemini provider wrapper
 * Uses @google/generative-ai (already in server/node_modules).
 *
 * Exported: { generate }
 *   generate(messages, systemPrompt, options) → string
 *
 * messages format (same as OpenAI chat):
 *   [{ role: 'user'|'assistant', content: string }, ...]
 */

const { GoogleGenerativeAI } = require('@google/generative-ai');

let _client = null;

function getClient() {
  if (!_client) {
    const key = process.env.GEMINI_API_KEY;
    if (!key) throw new Error('GEMINI_API_KEY is not set in environment.');
    _client = new GoogleGenerativeAI(key);
  }
  return _client;
}

function sanitizeGeminiHistory(messages) {
  let latestUserMessage = '';
  const historyRaw = [];

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (i === messages.length - 1 && msg.role === 'user') {
      latestUserMessage = msg.content;
    } else {
      historyRaw.push({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: msg.content }],
      });
    }
  }

  if (!latestUserMessage && messages.length > 0) {
    latestUserMessage = messages[messages.length - 1].content;
    historyRaw.pop();
  }

  // 1. Remove any leading 'model' messages (Gemini strictly requires history to start with user)
  while (historyRaw.length > 0 && historyRaw[0].role === 'model') {
    historyRaw.shift();
  }

  // 2. Ensure strictly alternating user/model turns without consecutive duplicate roles
  const cleanHistory = [];
  for (const item of historyRaw) {
    if (cleanHistory.length === 0 || cleanHistory[cleanHistory.length - 1].role !== item.role) {
      cleanHistory.push(item);
    } else {
      cleanHistory[cleanHistory.length - 1].parts[0].text += '\n' + item.parts[0].text;
    }
  }

  // 3. Ensure last item in history is 'model' if history is non-empty
  while (cleanHistory.length > 0 && cleanHistory[cleanHistory.length - 1].role === 'user') {
    cleanHistory.pop();
  }

  return { cleanHistory, latestUserMessage };
}

/**
 * @param {Array<{role:'user'|'assistant', content:string}>} messages
 * @param {string} systemPrompt
 * @param {object} options  — { model, maxTokens, temperature }
 * @returns {Promise<string>}
 */
async function generate(messages, systemPrompt = '', options = {}) {
  const client = getClient();
  const modelName = options.model || process.env.GEMINI_MODEL || 'gemini-2.5-flash';

  const model = client.getGenerativeModel({
    model: modelName,
    systemInstruction: systemPrompt || undefined,
    generationConfig: {
      maxOutputTokens: options.maxTokens  || 1024,
      temperature:     options.temperature ?? 0.3,
    },
  });

  const { cleanHistory, latestUserMessage } = sanitizeGeminiHistory(messages);

  if (cleanHistory.length > 0) {
    const chat = model.startChat({ history: cleanHistory });
    const result = await chat.sendMessage(latestUserMessage || 'Please advise based on the transit context.');
    return result.response.text();
  } else {
    // Single turn direct generation (faster and avoids chat state requirements)
    const result = await model.generateContent(latestUserMessage || 'Please advise based on the transit context.');
    return result.response.text();
  }
}

module.exports = { generate };
