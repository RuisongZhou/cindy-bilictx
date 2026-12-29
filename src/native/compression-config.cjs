'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { visit } = require('jsonc-parser');

const maxBytes = 64 * 1024;
const nonnegativeNumber = value => Number.isFinite(value) && value >= 0;
const numberOrPercent = value => nonnegativeNumber(value)
  || (typeof value === 'string' && /^\d+(?:\.\d+)?%$/.test(value.trim()));
const boolean = value => typeof value === 'boolean';

// Native Bili field names for local tuning. No free-form strings, objects,
// provider settings or external summary configuration cross this boundary.
const validators = new Map([
  ...[
    'nudgeGrowthTokens', 'minPressureBenefitTokens', 'maxEstimateHoldRounds',
    'preserveRecentMessages', 'preserveRecentTokens', 'minCompressRange',
    'minCompressRangeChars', 'minSummaryLength', 'maxSummaryLength',
  ].map(key => [key, nonnegativeNumber]),
  ...[
    'modelContextLimit', 'maxContextLimit', 'emergencyThresholdPercent', 'outputHeadroomMaxPct',
  ].map(key => [key, numberOrPercent]),
  ...[
    'requireUsageSampleForPressure', 'requireNudge', 'requireRecommendation',
    'postComPressTail', 'tiers', 'visibilityMarkers', 'messageTimestamps',
    'streamSummary', 'injectTool', 'injectNudge', 'turnAligned',
  ].map(key => [key, boolean]),
]);

function invalidConfig() {
  throw new Error('Invalid compression-only configuration');
}

function readCompressionSettings(configDirectory) {
  const file = path.join(configDirectory, 'billion-candy', 'compress.jsonc');
  const entry = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!entry) return {};
  if (!entry.isFile() || entry.nlink !== 1 || entry.size > maxBytes) invalidConfig();

  const { O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = fs.constants;
  const fd = fs.openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1 || opened.size > maxBytes
      || opened.dev !== entry.dev || opened.ino !== entry.ino) invalidConfig();
    const bytes = Buffer.alloc(opened.size + 1);
    const length = fs.readSync(fd, bytes, 0, bytes.length, 0);
    if (length !== opened.size) invalidConfig();

    const compress = {};
    let root = false;
    let key, validate;
    // Reject unknown keys at the property name, before parsing their values.
    visit(bytes.toString('utf8', 0, length).replace(/^\uFEFF/, ''), {
      onObjectBegin() {
        if (root) invalidConfig();
        root = true;
      },
      onArrayBegin: invalidConfig,
      onObjectProperty(name) {
        key = name;
        validate = validators.get(name);
        if (!validate || Object.hasOwn(compress, name)) invalidConfig();
      },
      onLiteralValue(value) {
        if (!validate || !validate(value)) invalidConfig();
        compress[key] = value;
        validate = undefined;
      },
      onError: invalidConfig,
    }, { allowTrailingComma: true });
    if (!root) invalidConfig();
    return compress;
  } finally {
    fs.closeSync(fd);
  }
}

// Bili's own reader rejects a file with a key it does not know.
function nativeSettings({ turnAligned, ...settings }) {
  return settings;
}

// An explicit wish the local engine cannot meet keeps the chat on Bili. The
// other display and streaming switches have no effect on requests in Cindy.
function localBlocker(settings) {
  if (settings.messageTimestamps === true) return 'messageTimestamps';
}

module.exports = { readCompressionSettings, nativeSettings, localBlocker };
