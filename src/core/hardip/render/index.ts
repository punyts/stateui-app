/** The render primitive's core (docs/design/stateui-hard-ip-catalog.md): the page, its size and options, and `Printer` */
export { DEFAULT_PDF_NAME, ORIENTATIONS, PAPERS, PAPER_POINTS, pageSize, readRenderRequest } from './page.js';
export type { Orientation, Paper, RenderPage, RenderRequest } from './page.js';
export { MockPrinter, PrintFailed } from './printer.js';
export type { Printer } from './printer.js';
