/** The media primitive's core (docs/design/stateui-hard-ip-catalog.md): expiring links, body limits, content types, and `ObjectStore` */
export { DEFAULT_LINK_MINUTES, MAX_LINK_MINUTES, linkClaims, linkMinutes, mediaBodyFits, mediaFileRefProblem, readLinkClaims, servedMediaType } from './links.js';
export type { MediaFileRef, MediaLinkTarget } from './links.js';
export type { KeptFile, ObjectStore, StoredFile } from './store.js';
