'use strict';

// A model that sees its own replies tagged copies the tags into new ones.
// Both engines keep refs out of assistant text and drop copies made earlier.
const refTags=/^\s*(?:<acp\b[^<>]*>m\d{5,}<\/acp>\s*)+/;
// Models also invent forms that were never rendered, such as <acp ref="m00004" />.
const echoedTags=/^\s*(?:(?:<acp\b[^<>]*>m\d{5,}<\/acp>|<acp\s[^<>]*\bm\d{5,}\b[^<>]*(?:\/>|>\s*<\/acp>))\s*)+/;
module.exports={refTags,echoedTags};
