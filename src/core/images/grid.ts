import type { BlockRef, RasterHeader } from './types.js';

/** The key of block row `row` (`r0`); never integer-like, so ordered maps keep it in place */
export const rowKey = (row: number): string => `r${row}`;

/** The key of block column `col` (`c0`) */
export const colKey = (col: number): string => `c${col}`;

const ROW_KEY = /^r(0|[1-9]\d*)$/;
const COL_KEY = /^c(0|[1-9]\d*)$/;

/** The row number of a row key, or undefined */
export function parseRowKey(key: string): number | undefined {
    const match = ROW_KEY.exec(key);
    return match === null ? undefined : Number(match[1]);
}

/** The column number of a column key, or undefined */
export function parseColKey(key: string): number | undefined {
    const match = COL_KEY.exec(key);
    return match === null ? undefined : Number(match[1]);
}

/** How many rows and columns of blocks an image of this size has */
export function blockGrid(header: Pick<RasterHeader, 'width' | 'height' | 'block'>): { rows: number; cols: number } {
    return { rows: Math.ceil(header.height / header.block), cols: Math.ceil(header.width / header.block) };
}

/** The block at row `row` and column `col`, cut to the image at the right and bottom edges */
export function blockAt(header: Pick<RasterHeader, 'width' | 'height' | 'block'>, row: number, col: number): BlockRef {
    const x = col * header.block;
    const y = row * header.block;
    return {
        row,
        col,
        rowKey: rowKey(row),
        colKey: colKey(col),
        x,
        y,
        width: Math.min(header.block, header.width - x),
        height: Math.min(header.block, header.height - y)
    };
}

/** Every block of the image, row by row, left to right */
export function blocksOf(header: Pick<RasterHeader, 'width' | 'height' | 'block'>): BlockRef[] {
    const { rows, cols } = blockGrid(header);
    const refs: BlockRef[] = [];
    for (let row = 0; row < rows; row += 1) for (let col = 0; col < cols; col += 1) refs.push(blockAt(header, row, col));
    return refs;
}

/** The blocks of one row, left to right */
export function rowBlocks(header: Pick<RasterHeader, 'width' | 'height' | 'block'>, row: number): BlockRef[] {
    const { cols } = blockGrid(header);
    const refs: BlockRef[] = [];
    for (let col = 0; col < cols; col += 1) refs.push(blockAt(header, row, col));
    return refs;
}

/** The path of a block below its image: `pixels.r<row>.c<col>` */
export const blockPath = (ref: Pick<BlockRef, 'rowKey' | 'colKey'>): string => `pixels.${ref.rowKey}.${ref.colKey}`;
