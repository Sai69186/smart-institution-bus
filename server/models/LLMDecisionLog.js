const mongoose = require('mongoose');

/**
 * LLMDecisionLog — Stores audit trails of all LLM inferences, decisions,
 * latency, and contexts for evaluation and observability.
 */
const LLMDecisionLogSchema = new mongoose.Schema({
  institutionId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Institution',
    index: true,
    default: null,
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    index: true,
    default: null,
  },
  userRole: {
    type: String,
    enum: ['student', 'driver', 'admin', 'institution_admin', 'super_admin', 'anonymous'],
    default: 'anonymous',
  },
  requestType: {
    type: String,
    enum: [
      'boarding_recommendation',
      'risk_analysis',
      'route_explanation',
      'assistant_chat',
    ],
    required: true,
    index: true,
  },
  provider: {
    type: String,
    default: 'gemini',
  },
  model: {
    type: String,
    default: '',
  },
  inputContext: {
    type: mongoose.Schema.Types.Mixed,
    default: {},
  },
  rawResponse: {
    type: String,
    default: '',
  },
  decision: {
    type: String,
    default: '',
  },
  parsedResponse: {
    type: mongoose.Schema.Types.Mixed,
    default: {},
  },
  latencyMs: {
    type: Number,
    default: 0,
  },
  success: {
    type: Boolean,
    default: true,
    index: true,
  },
  error: {
    type: String,
    default: '',
  },
}, { timestamps: true });

LLMDecisionLogSchema.index({ institutionId: 1, requestType: 1, createdAt: -1 });

module.exports = mongoose.model('LLMDecisionLog', LLMDecisionLogSchema);
