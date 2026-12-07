const { z } = require('zod');

const nonNegativeInt = z.number().int().min(0);

const generateRequestSchema = z.object({
  prompt: z.string().trim().min(1).max(2000).default('Generate response'),
  api_calls: z.number().int().min(1).max(1000).default(1),
  input_tokens: nonNegativeInt.default(0),
  cached_input_tokens: nonNegativeInt.default(0),
  output_tokens: nonNegativeInt.default(0),
  reasoning_tokens: nonNegativeInt.default(0),
});

const checkoutRequestSchema = z.object({
  plan_id: z.enum(['pro']).default('pro'),
});

module.exports = {
  generateRequestSchema,
  checkoutRequestSchema,
};
