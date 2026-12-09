import type { BlockCompressor } from '../../core/images/index.js';
import { webpCodec } from './webp.js';

/** Reads a stream to its end into one array, refusing more than `maxBytes` (the stream is cancelled past it) */
async function readAll(stream: ReadableStream<Uint8Array>, maxBytes: number): Promise<Uint8Array> {
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > maxBytes) {
            await reader.cancel();
            throw new Error('The block inflates to more bytes than it has pixels');
        }
        chunks.push(value);
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const chunk of chunks) {
        out.set(chunk, at);
        at += chunk.length;
    }
    return out;
}

/** The bytes fed to a transform at a time, so a block that inflates past its cap is stopped after little work */
const SLICE_BYTES = 1024;

/** Runs bytes through a transform stream, fed a slice at a time as the transform asks for more */
function pipe(bytes: Uint8Array, transform: CompressionStream | DecompressionStream, maxBytes: number): Promise<Uint8Array> {
    let at = 0;
    const source = new ReadableStream<Uint8Array>(
        {
            pull(controller) {
                if (at >= bytes.length) {
                    controller.close();
                    return;
                }
                controller.enqueue(bytes.slice(at, at + SLICE_BYTES));
                at += SLICE_BYTES;
            }
        },
        { highWaterMark: 1 }
    );
    return readAll(source.pipeThrough(transform as unknown as ReadableWritablePair<Uint8Array, Uint8Array>), maxBytes);
}

/**
 * The block compressor of the browser: `deflate` (zlib) through `CompressionStream` and `DecompressionStream`, which
 * Node has as well, and lossy `webp` blocks through a canvas (`webpCodec`, browser only). A block's inflated bytes are
 * capped at its pixels, so a block never decodes to more
 */
export const streamCompressor: BlockCompressor = {
    deflate: (bytes) => pipe(bytes, new CompressionStream('deflate'), Number.MAX_SAFE_INTEGER),
    inflate: (bytes, maxBytes) => pipe(bytes, new DecompressionStream('deflate'), maxBytes),
    lossy: webpCodec
};
