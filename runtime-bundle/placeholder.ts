import type { Node } from '@punyts/stateui-app/core';

/** What a node is mounted as when its runtime package did not load: a muted line of `core`'s `text` */
export const PLACEHOLDER: Node = { component: 'text', _text: 'This part could not be loaded.', muted: true };
