import type { LossyBlockCodec } from '../../core/images/index.js';

/** A 2D canvas of the size: an offscreen canvas, else a detached canvas element */
function blockCanvas(width: number, height: number): OffscreenCanvas | HTMLCanvasElement {
    if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(width, height);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
}

/** The canvas as a WebP blob at the quality, or undefined when the browser encodes another type instead (Safari: PNG) */
async function webpBlob(canvas: OffscreenCanvas | HTMLCanvasElement, quality: number): Promise<Blob | undefined> {
    const blob =
        'convertToBlob' in canvas
            ? await canvas.convertToBlob({ type: 'image/webp', quality })
            : await new Promise<Blob | null>((resolve) => (canvas as HTMLCanvasElement).toBlob(resolve, 'image/webp', quality));
    return blob !== null && blob.type === 'image/webp' ? blob : undefined;
}

/**
 * The lossy block codec of the browser: a block is put on a canvas of its size and encoded with
 * `convertToBlob('image/webp')`, and decoded with `createImageBitmap` and read back from a canvas. A browser that does not
 * encode WebP gives undefined, and the block is deflated instead. It decodes and encodes; it reads no layout
 */
export const webpCodec: LossyBlockCodec = {
    async encode(pixels, width, height, quality) {
        const canvas = blockCanvas(width, height);
        const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
        if (context === null) return undefined;
        const data = context.createImageData(width, height);
        data.data.set(pixels);
        context.putImageData(data, 0, 0);
        const blob = await webpBlob(canvas, quality);
        return blob === undefined ? undefined : new Uint8Array(await blob.arrayBuffer());
    },
    async decode(bytes, width, height) {
        const bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/webp' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
        try {
            if (bitmap.width !== width || bitmap.height !== height) throw new Error('The picture is not the size of its block');
            const canvas = blockCanvas(width, height);
            const context = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
            if (context === null) throw new Error('No 2D canvas is available');
            context.drawImage(bitmap, 0, 0);
            return context.getImageData(0, 0, width, height).data;
        } finally {
            bitmap.close();
        }
    }
};
