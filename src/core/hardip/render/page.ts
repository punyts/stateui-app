/** The papers a PDF is printed on */
export const PAPERS = ['letter', 'a4', 'legal'] as const;
export type Paper = (typeof PAPERS)[number];

/** A paper's size in points (1/72 inch), portrait */
export const PAPER_POINTS: Readonly<Record<Paper, { readonly width: number; readonly height: number }>> = {
    letter: { width: 612, height: 792 },
    a4: { width: 595.28, height: 841.89 },
    legal: { width: 612, height: 1008 }
};

/** The orientations of a page */
export const ORIENTATIONS = ['portrait', 'landscape'] as const;
export type Orientation = (typeof ORIENTATIONS)[number];

/** The file name a PDF gets when none is asked for */
export const DEFAULT_PDF_NAME = 'document.pdf';

/** A state path of a node under a screen: `$.screens.<screen>.` and keys */
const NODE_PATH = /^\$\.screens\.([A-Za-z_][A-Za-z0-9_-]{0,99})(?:\.[A-Za-z0-9_-]{1,200}){1,64}$/;
/** A file name: letters, digits, spaces, `.`, `_` and `-` */
const FILE_NAME = /^[\p{L}\p{N} ._-]{1,120}$/u;

/** A page to print: the app page at `url`, and in it the `document` or `slideDeck` node at a state path, on a paper */
export interface RenderPage {
    /** The app's view page, with the screen to open */
    readonly url: string;
    /** The state path of the node to print, `$.screens.report.root.children.doc` */
    readonly node: string;
    readonly paper: Paper;
    readonly landscape: boolean;
}

/** What an app asks to print, read: the node, its screen, the paper, the orientation and the file name (ending `.pdf`) */
export interface RenderRequest {
    readonly node: string;
    readonly screen: string;
    readonly paper: Paper;
    readonly landscape: boolean;
    readonly name: string;
}

/** A paper's size in points, turned for landscape */
export function pageSize(paper: Paper, landscape: boolean): { readonly width: number; readonly height: number } {
    const portrait = PAPER_POINTS[paper];
    return landscape ? { width: portrait.height, height: portrait.width } : portrait;
}

/**
 * A print request `{ node, name?, paper?, orientation? }` read: `node` a state path under a screen, `paper` one of
 * `PAPERS` (default letter), `orientation` portrait or landscape, `name` a file name (default `document.pdf`, `.pdf`
 * added when missing). A request that is none is a reason, holding no value
 */
export function readRenderRequest(request: unknown): { readonly request: RenderRequest } | { readonly reason: string } {
    const asked = (request !== null && typeof request === 'object' ? request : {}) as Record<string, unknown>;
    const node = asked['node'];
    const screen = typeof node === 'string' ? NODE_PATH.exec(node)?.[1] : undefined;
    if (screen === undefined || typeof node !== 'string') return { reason: 'A pdf request names the state path of a document or slide deck under a screen: { node: "$.screens.<screen>.root…" }.' };
    const paper = asked['paper'] ?? 'letter';
    if (!(PAPERS as readonly unknown[]).includes(paper)) return { reason: `A paper is one of ${PAPERS.join(', ')}.` };
    const orientation = asked['orientation'];
    if (orientation !== undefined && !(ORIENTATIONS as readonly unknown[]).includes(orientation)) return { reason: 'An orientation is portrait or landscape.' };
    const name = asked['name'] ?? DEFAULT_PDF_NAME;
    if (typeof name !== 'string' || !FILE_NAME.test(name)) return { reason: 'A pdf name is up to 120 letters, digits, spaces, dots, _ and -.' };
    return { request: { node, screen, paper: paper as Paper, landscape: orientation === 'landscape', name: name.toLowerCase().endsWith('.pdf') ? name : `${name}.pdf` } };
}
