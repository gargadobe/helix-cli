import decorate from './_blocks-ui/canonical.js';
import adapt from './_blocks-ui/adapter.js';

export default function decorateBlock(block) {
  return adapt(block, decorate);
}
