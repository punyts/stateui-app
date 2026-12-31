import type { RenderPage } from './page.js';

/**
 * The render primitive's adapter (docs/design/stateui-hard-ip-catalog.md): prints a page's node to PDF, a document's
 * pages or a slide deck's slides one on each sheet. A node kind may give its printer more than the page (`Page`), such
 * as how the page signs in. It throws `PrintFailed` when the page or the node cannot be printed
 */
export interface Printer<Page extends RenderPage = RenderPage> {
    pdf(page: Page, signal?: AbortSignal): Promise<Uint8Array>;
}

/** A print that could not be made; its message is safe to show the app (paths and names, never content) */
export class PrintFailed extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'PrintFailed';
    }
}

/** A printer for tests: answers a small PDF and keeps each page */
export class MockPrinter<Page extends RenderPage = RenderPage> implements Printer<Page> {
    readonly pages: Page[] = [];

    constructor(private readonly answer: (page: Page) => Uint8Array | Promise<Uint8Array> = () => new TextEncoder().encode('%PDF-1.4\n%mock\n%%EOF\n')) {}

    async pdf(page: Page): Promise<Uint8Array> {
        this.pages.push(page);
        return this.answer(page);
    }
}
