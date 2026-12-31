/** The media primitive's core (docs/design/stateui-hard-ip-catalog.md): expiring links, body limits, content types, and `MediaStore` */
export { DEFAULT_LINK_MINUTES, MAX_LINK_MINUTES, linkClaims, linkMinutes, mediaBodyFits, mediaFileRefProblem, readLinkClaims, servedMediaType } from './links.js';
export type { MediaFileRef, MediaLinkTarget } from './links.js';
export type { KeptFile, MediaStore, StoredFile } from './store.js';
