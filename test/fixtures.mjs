// Synthetic text only; enough history for the real native kernel to offer a fold.
export const compressionTuning = {
  nudgeGrowthTokens: 1000, preserveRecentMessages: 2, preserveRecentTokens: 200,
  minCompressRangeChars: 1000, maxSummaryLength: 3000, messageTimestamps: false,
};

export function textConversation(turns = 35) {
  const words = length => Array.from({ length }, (_, index) => 'synthetic' + index).join(' ');
  return { model: 'synthetic-model', max_tokens: 100, system: 'Synthetic test assistant.',
    messages: Array.from({ length: turns }, (_, index) => [
      { role: 'user', content: 'Question ' + index + ': ' + words(300) },
      { role: 'assistant', content: 'Answer ' + index + ': ' + words(600) },
    ]).flat() };
}
