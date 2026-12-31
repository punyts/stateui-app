import { describe, expect, it } from 'vitest';
import { MAX_UPLOAD_BYTES, MAX_WINDOW_SEGMENTS, MAX_WRITES, MESSAGE_BYTE_LIMITS, MESSAGE_TYPES, PROTOCOL_VERSION, isIconsMap, isWritablePath, validateMessage } from './protocol.js';

const base = (type: string, fields: Record<string, unknown> = {}) => ({ v: PROTOCOL_VERSION, nonce: 'n', type, ...fields });
const HASH = 'a'.repeat(64);
const record = (size: number, type = 'image/png') => ({ type, codec: '', size, segments: { s0: { at: 0, bytes: { '@bytes': HASH, size } } } });
const SEGMENTS = '$.screens.home.children.player.file.segments';

describe('a write by a node\u2019s id', () => {
    const write = (path: string, more: Record<string, unknown> = {}) => validateMessage({ v: PROTOCOL_VERSION, nonce: 'n', type: 'write', writes: [{ path, value: 1, ...more }] });

    it('should take #id.path and an optional one, and refuse an id alone, another separator, a forbidden step and optional: false', () => {
        // Act
        const taken = [write('#save.hidden'), write('#orders.filter.status'), write('#save.hidden', { optional: true })];
        const refused = [write('#save'), write('#save/hidden'), write('#save hidden'), write('#save.a$b'), write('#save.__proto__'), write('#save.hidden', { optional: false })];

        // Assert
        expect(taken.map((result) => result.ok)).toEqual([true, true, true]);
        expect(refused.map((result) => result.ok)).toEqual([false, false, false, false, false, false]);
    });
});

describe('runtime message validator', () => {
    it('should list the whole closed set', () => {
        expect([...MESSAGE_TYPES].sort()).toEqual(
            ['change', 'command', 'decide', 'error', 'event', 'fileExport', 'fileExported', 'grant', 'history', 'inspect', 'inspected', 'key', 'load', 'locale', 'mediaWindow', 'mediaWindowClose', 'mediaWindowed', 'ping', 'pong', 'raised', 'ready', 'theme', 'upload', 'uploadCancel', 'uploadProgress', 'uploaded', 'watch', 'watched', 'write']
        );
    });

    it.each([
        base('load', { document: { app: { component: 'panel' } }, state: { data: {}, app: {} }, icons: { a: { outline: ['M0 0'] } } }),
        base('load', { document: { app: { component: 'panel' } }, mode: 'full' }),
        base('load', { document: { app: { component: 'panel' } }, mounts: [{ path: '$.screens.home', value: { _text: 'a' } }, { own: true }, { path: '$.app.title' }] }),
        base('load', { document: { app: { component: 'panel' } }, chunks: { '3d': '0123456789abcdef' } }),
        base('load', { document: { app: { component: 'panel' } }, chunks: {} }),
        base('load', { document: { app: { component: 'panel' } }, active: { mode: 'dark', brand: 'acme' }, locale: 'de-CH', open: { screen: 'detail', params: { id: 'd1' } } }),
        base('load', {
            document: { app: { component: 'panel' } },
            instance: { app: {}, screens: { home: {} }, route: { screen: 'home', params: { id: 'p1' } }, theme: { active: { mode: 'dark' } }, data: { bag: {} } }
        }),
        base('write', { writes: [{ path: '$.data.a', value: 1 }, { path: '$.app.children.x', remove: true }] }),
        base('write', { writes: [{ path: '$.data.a', value: 1 }], logic: true }),
        base('write', { writes: [{ path: '$.runtime.sync', value: { mode: 'full', status: 'offline', waiting: 2 } }, { path: '$.theme.mode', value: 'dark' }] }),
        base('event', { name: 'sync.rejected', payload: { path: '$.data.a', reason: 'no' } }),
        base('event', { name: 'sync.requested', payload: { id: 'r-1', path: '$.data.a' } }),
        base('write', { writes: [{ path: '$.runtime.requests', value: { 'r-1': { id: 'r-1', path: '$.data.a', op: 'set', value: 1, status: 'pending', mine: true } } }] }),
        base('decide', { action: 'approve', id: 'r-1' }),
        base('decide', { action: 'reject', id: 'r-1', note: 'Not this week' }),
        base('decide', { action: 'withdraw', id: 'r-1' }),
        base('history', { step: 'undo' }),
        base('history', { step: 'redo' }),
        base('command', { target: '$.app.children.x', command: 'open', value: 'a' }),
        base('locale', { locale: 'de-CH' }),
        base('theme', { kind: 'mode', name: 'dark' }),
        base('ready'),
        base('change', { change: { id: 'c1', path: '$.data.a', op: 'set', value: 1 } }),
        base('change', { change: { id: 'c2', path: '$.app.children.x', op: 'delete' } }),
        base('raised', { id: 'save', event: 'press', value: { id: 1 } }),
        base('raised', { id: 'orders', event: 'activate', value: 'p1', row: { id: 'p1', name: 'Tea' } }),
        base('error', { errors: [{ code: 'SUI-RUN-WRITE', message: 'm', severity: 'error', statePath: '$.data.a' }] }),
        base('ping', { id: 1 }),
        base('pong', { id: 1 }),
        base('upload', { requestId: 1, path: '$.data.docs.records.r1.photo', name: 'a.txt', size: 3, mediaType: 'text/plain', data: new ArrayBuffer(3) }),
        base('upload', { requestId: 1, path: '$.data.x.list', name: 'a.png', size: 3, mediaType: '', data: new ArrayBuffer(3) }),
        base('uploadCancel', { requestId: 1 }),
        base('uploadProgress', { requestId: 1, loaded: 1, total: 3 }),
        base('uploaded', { requestId: 1, ok: true, path: '$.data.x.list.3', record: record(3) }),
        base('uploaded', { requestId: 1, ok: true, path: '$.data.x.notes', record: { type: 'text/markdown', size: 3, name: 'a.md', content: { p1: { _text: 'Hi' } } } }),
        base('uploaded', { requestId: 1, ok: false, code: 'quota', message: 'Full' }),
        base('uploaded', { requestId: 1, ok: false, code: 'refused', message: 'Refused' }),
        base('uploaded', { requestId: 1, ok: true, path: '$.data.x.clip', record: { ...record(3, 'video/webm'), codec: 'vp9', init: 'GkXfow', duration: 1.5, live: false } }),
        base('mediaWindow', { requestId: 1, path: SEGMENTS, from: 's4', count: 4 }),
        base('mediaWindowClose', { path: SEGMENTS }),
        base('mediaWindow', { requestId: 1, path: '$.runtime.assets.synty.darkFantasy.wagon.file.segments', from: 's0', count: 4 }),
        base('write', { writes: [{ path: '$.runtime.assets.synty.darkFantasy.wagon.file.segments.s0.bytes', value: 'Z2xURg' }, { path: '$.runtime.assets.pack.atlas.file.init', value: 'AA' }] }),
        base('mediaWindowed', { requestId: 1, ok: true }),
        base('mediaWindowed', { requestId: 1, ok: false, code: 'not_found', message: 'Gone' }),
        base('fileExport', { requestId: 1, source: '$.data.products', name: 'Products.csv', request: { columns: [{ key: 'name', field: 'name', title: 'Name' }] } }),
        base('fileExported', { requestId: 1, ok: true, rows: 0 }),
        base('fileExported', { requestId: 1, ok: false, code: 'too_large', message: 'Too many rows' })
    ])('should accept a valid $type message', (value) => {
        expect(validateMessage(value).ok).toBe(true);
    });

    it.each([
        ['not an object', 'x'],
        ['wrong version', { ...base('ping', { id: 1 }), v: 2 }],
        ['no nonce', { v: 1, type: 'ping', id: 1 }],
        ['extra field', base('ping', { id: 1, more: true })],
        ['load without app', base('load', { document: {} })],
        ['load with a mount at a data path', base('load', { document: { app: { component: 'panel' } }, mounts: [{ path: '$.data.items', value: 1 }] })],
        ['load with own placed twice', base('load', { document: { app: { component: 'panel' } }, mounts: [{ own: true }, { own: true }] })],
        ['load with an active name that is not text', base('load', { document: { app: { component: 'panel' } }, active: { mode: 1 } })],
        ['load with a locale that is not a language tag', base('load', { document: { app: { component: 'panel' } }, locale: 'not a tag' })],
        ['load opening a screen without a name', base('load', { document: { app: { component: 'panel' } }, open: { params: {} } })],
        ['load opening a screen with another field', base('load', { document: { app: { component: 'panel' } }, open: { screen: 'a', at: 1 } })],
        ['load with a chunk hash that is too short', base('load', { document: { app: { component: 'panel' } }, chunks: { '3d': '0123456789abcde' } })],
        ['load with an upper-case chunk hash', base('load', { document: { app: { component: 'panel' } }, chunks: { '3d': '0123456789ABCDEF' } })],
        ['load with a chunk path', base('load', { document: { app: { component: 'panel' } }, chunks: { '3d': '../0123456789abcd' } })],
        ['load with an unknown chunk', base('load', { document: { app: { component: 'panel' } }, chunks: { '2d': '0123456789abcdef' } })],
        ['load with chunks that are not an object', base('load', { document: { app: { component: 'panel' } }, chunks: ['0123456789abcdef'] })],
        ['load with an unknown mode', base('load', { document: { app: { component: 'panel' } }, mode: 'cloud' })],
        ['load with an instance without screens', base('load', { document: { app: { component: 'panel' } }, instance: { app: {} } })],
        ['load with a route without a screen', base('load', { document: { app: { component: 'panel' } }, instance: { app: {}, screens: {}, route: { params: {} } } })],
        ['event that is not an app event', base('event', { name: 'press' })],
        ['change without an id', base('change', { change: { path: '$.data.a', op: 'set', value: 1 } })],
        ['change with an unknown op', base('change', { change: { id: 'c', path: '$.data.a', op: 'push', value: 1 } })],
        ['change set without a value', base('change', { change: { id: 'c', path: '$.data.a', op: 'set' } })],
        ['change to $.runtime', base('change', { change: { id: 'c', path: '$.runtime.sync.status', op: 'set', value: 'x' } })],
        ['change to $.server', base('change', { change: { id: 'c', path: '$.server.token', op: 'set', value: 'x' } })],
        ['change with a long id', base('change', { change: { id: 'x'.repeat(129), path: '$.data.a', op: 'set', value: 1 } })],
        ['write with a logic flag that is not a boolean', base('write', { writes: [{ path: '$.data.a', value: 1 }], logic: 'yes' })],
        ['write to $.server', base('write', { writes: [{ path: '$.server.token', value: 1 }] })],
        ['write to $.runtime', base('write', { writes: [{ path: '$.runtime.icons.a', value: 1 }] })],
        ['write to an asset outside its bytes', base('write', { writes: [{ path: '$.runtime.assets.pack.wagon.file.type', value: 'x' }] })],
        ['write to a prototype path', base('write', { writes: [{ path: '$.data.__proto__.x', value: 1 }] })],
        ['write with value and remove', base('write', { writes: [{ path: '$.data.a', value: 1, remove: true }] })],
        ['write without value', base('write', { writes: [{ path: '$.data.a' }] })],
        ['too many writes', base('write', { writes: Array.from({ length: MAX_WRITES + 1 }, () => ({ path: '$.data.a', value: 1 })) })],
        ['bad locale', base('locale', { locale: 'not a locale' })],
        ['empty error list', base('error', { errors: [] })],
        ['raised id with spaces', base('raised', { id: 'a b', event: 'press' })],
        ['upload with a size that differs from the buffer', base('upload', { requestId: 1, path: '$.data.a', name: 'a', size: 4, mediaType: 'text/plain', data: new ArrayBuffer(3) })],
        ['upload whose data is a typed array', base('upload', { requestId: 1, path: '$.data.a', name: 'a', size: 3, mediaType: 'text/plain', data: new Uint8Array(3) })],
        ['upload without a media type', base('upload', { requestId: 1, path: '$.data.a', name: 'a', size: 3, data: new ArrayBuffer(3) })],
        ['upload without a path', base('upload', { requestId: 1, name: 'a', size: 3, mediaType: 'text/plain', data: new ArrayBuffer(3) })],
        ['upload to $.runtime', base('upload', { requestId: 1, path: '$.runtime.x', name: 'a', size: 3, mediaType: 'text/plain', data: new ArrayBuffer(3) })],
        ['upload to $.server', base('upload', { requestId: 1, path: '$.server.x', name: 'a', size: 3, mediaType: 'text/plain', data: new ArrayBuffer(3) })],
        ['upload to $', base('upload', { requestId: 1, path: '$', name: 'a', size: 3, mediaType: 'text/plain', data: new ArrayBuffer(3) })],
        ['upload to a path with a bad step', base('upload', { requestId: 1, path: '$.data.a b', name: 'a', size: 3, mediaType: 'text/plain', data: new ArrayBuffer(3) })],
        ['uploaded with an unknown code', base('uploaded', { requestId: 1, ok: false, code: 'nope', message: 'm' })],
        ['uploaded with a file reference', base('uploaded', { requestId: 1, ok: true, path: '$.data.a', record: { id: 'f', name: 'a', size: 3, type: 'image/png' } })],
        ['uploaded without a path', base('uploaded', { requestId: 1, ok: true, record: record(3) })],
        ['uploaded with a stream record', base('uploaded', { requestId: 1, ok: true, path: '$.data.a', record: { type: 'image/png', size: 3, source: `sha256:${HASH}` } })],
        ['uploaded with an integer-like segment key', base('uploaded', { requestId: 1, ok: true, path: '$.data.a', record: { ...record(3), segments: { 0: { at: 0, bytes: 'AA' } } } })],
        ['uploaded with an imported record of a binary type', base('uploaded', { requestId: 1, ok: true, path: '$.data.a', record: { type: 'image/png', size: 3, content: 'x' } })],
        ['uploaded with a record over the media limit', base('uploaded', { requestId: 1, ok: true, path: '$.data.a', record: record(MAX_UPLOAD_BYTES + 1) })],
        ['uploadProgress with loaded above total', base('uploadProgress', { requestId: 1, loaded: 4, total: 3 })],
        ['mediaWindow without a path', base('mediaWindow', { requestId: 1, from: 's0', count: 1 })],
        ['mediaWindow of a path that is not segments', base('mediaWindow', { requestId: 1, path: '$.data.a', from: 's0', count: 1 })],
        ['mediaWindow of $.runtime', base('mediaWindow', { requestId: 1, path: '$.runtime.a.segments', from: 's0', count: 1 })],
        ['mediaWindow of a prototype step', base('mediaWindow', { requestId: 1, path: '$.data.__proto__.segments', from: 's0', count: 1 })],
        ['mediaWindow from a key that is not a segment', base('mediaWindow', { requestId: 1, path: SEGMENTS, from: 's01', count: 1 })],
        ['mediaWindow of no segments', base('mediaWindow', { requestId: 1, path: SEGMENTS, from: 's0', count: 0 })],
        ['mediaWindow of too many segments', base('mediaWindow', { requestId: 1, path: SEGMENTS, from: 's0', count: MAX_WINDOW_SEGMENTS + 1 })],
        ['mediaWindow with requestId 0', base('mediaWindow', { requestId: 0, path: SEGMENTS, from: 's0', count: 1 })],
        ['mediaWindowClose with an extra field', base('mediaWindowClose', { path: SEGMENTS, from: 's0' })],
        ['mediaWindowed with an extra field', base('mediaWindowed', { requestId: 1, ok: true, data: 'x' })],
        ['mediaWindowed with an unknown code', base('mediaWindowed', { requestId: 1, ok: false, code: 'nope', message: 'm' })],
        ['decide with an unknown action', base('decide', { action: 'apply', id: 'r-1' })],
        ['decide without an id', base('decide', { action: 'approve' })],
        ['decide with a long id', base('decide', { action: 'approve', id: 'x'.repeat(65) })],
        ['decide approve with a note', base('decide', { action: 'approve', id: 'r-1', note: 'yes' })],
        ['decide reject with a long note', base('decide', { action: 'reject', id: 'r-1', note: 'x'.repeat(501) })],
        ['history with another step', base('history', { step: 'back' })],
        ['history with another key', base('history', { step: 'undo', value: 1 })],
        ['decide with another key', base('decide', { action: 'approve', id: 'r-1', value: 1 })],
        ['fileExport of a path outside data', base('fileExport', { requestId: 1, source: '$.server.keys', name: 'a.csv', request: { columns: [{ key: 'n', field: 'n', title: 'N' }] } })],
        ['fileExport with a name that is not a csv', base('fileExport', { requestId: 1, source: '$.data.a', name: 'a.exe', request: { columns: [{ key: 'n', field: 'n', title: 'N' }] } })],
        ['fileExport with rows', base('fileExport', { requestId: 1, source: '$.data.a', name: 'a.csv', request: { columns: [{ key: 'n', field: 'n', title: 'N' }], rows: [] } })],
        ['fileExported without rows', base('fileExported', { requestId: 1, ok: true })],
        ['uploaded without a requestId', base('uploaded', { ok: true, path: '$.data.a', record: record(3) })],
        ['failed uploaded without a message', base('uploaded', { requestId: 1, ok: false, code: 'internal' })]
    ])('should reject %s as invalid', (_name, value) => {
        expect(validateMessage(value)).toEqual({ ok: false, reason: 'invalid' });
    });

    it('should report an unknown type and an oversized message', () => {
        expect(validateMessage(base('explode'))).toEqual({ ok: false, reason: 'unknown' });
        expect(validateMessage(base('raised', { id: 'a', event: 'press', value: 'x'.repeat(70 * 1024) }))).toEqual({ ok: false, reason: 'oversized' });
    });

    it('should report an upload buffer over MAX_UPLOAD_BYTES as oversized and a long uploaded message as not valid', () => {
        // Arrange
        const data = new ArrayBuffer(MAX_UPLOAD_BYTES + 1);

        // Act and Assert
        expect(MAX_UPLOAD_BYTES).toBe(100 * 1024 * 1024);
        expect(validateMessage(base('upload', { requestId: 1, path: '$.data.a', name: 'a', size: data.byteLength, mediaType: 'text/plain', data }))).toEqual({ ok: false, reason: 'oversized' });
        expect(validateMessage(base('uploaded', { requestId: 1, ok: false, code: 'internal', message: 'x'.repeat(3000) })).ok).toBe(false);
    });

    it('should take an app event carrying a document larger than 64 KiB, as message.live does', () => {
        // Arrange: a document of about 400 KiB, as the editor's is
        const screens = Object.fromEntries(Array.from({ length: 400 }, (_, index) => [`s${index}`, { component: 'text', _text: 'x'.repeat(1000) }]));

        // Act
        const result = validateMessage(base('event', { name: 'message.live', payload: { document: { screens }, revision: 1, base: 'en', screen: null, drawn: false } }));

        // Assert
        expect(result.ok).toBe(true);
        expect(MESSAGE_BYTE_LIMITS.event).toBe(24 * 1024 * 1024);
    });

    it('should report a mediaWindow over the JSON limit as oversized, and take a write of one segment as text', () => {
        // Arrange
        const segment = 'A'.repeat(Math.ceil((2 * 1024 * 1024 * 4) / 3));

        // Act and Assert
        expect(validateMessage(base('mediaWindow', { requestId: 1, path: '$.data.' + 'x'.repeat(5000) + '.segments', from: 's0', count: 1 }))).toEqual({ ok: false, reason: 'oversized' });
        expect(MESSAGE_BYTE_LIMITS.mediaWindow).toBe(4 * 1024);
        expect(MESSAGE_BYTE_LIMITS.uploaded).toBe(512 * 1024);
        expect(validateMessage(base('write', { writes: [{ path: `${SEGMENTS}.s0`, value: { at: 0, bytes: segment } }] })).ok).toBe(true);
        expect(validateMessage(base('change', { change: { id: 'c1', path: `${SEGMENTS}.s0`, op: 'set', value: { at: 0, bytes: segment } } })).ok).toBe(true);
    });

    it('should treat a value that cannot be serialised as oversized or invalid, never throw', () => {
        const cyclic: Record<string, unknown> = {};
        cyclic['self'] = cyclic;

        expect(validateMessage(base('change', { change: { id: 'c', path: '$.data.a', op: 'set', value: cyclic } })).ok).toBe(false);
    });

    it('should accept writable paths only in the synced branches, the working values and the sync status', () => {
        expect(isWritablePath('$.data')).toBe(true);
        expect(isWritablePath('$.work.screens.list')).toBe(true);
        expect(isWritablePath('$.app.children.a.component')).toBe(true);
        expect(isWritablePath('$.theme.tokens')).toBe(true);
        expect(isWritablePath('$.locale')).toBe(true);
        expect(isWritablePath('$.runtime.sync.status')).toBe(true);
        expect(isWritablePath('$.runtime.access')).toBe(true);
        expect(isWritablePath('$.runtime.nodes.x')).toBe(false);
        expect(isWritablePath('$.runtime.requests')).toBe(true);
        expect(isWritablePath('$.runtime.icons')).toBe(false);
        expect(isWritablePath('$.server.token')).toBe(false);
        expect(isWritablePath('$.data..a')).toBe(false);
    });

    it('should check icons hold only path data', () => {
        expect(isIconsMap({ star: { outline: ['M12 2l3 7h7z', { d: 'M0 0', fill: true }], filled: ['M1 1'] } })).toBe(true);
        expect(isIconsMap({ star: { outline: ['url(javascript:1)'] } })).toBe(false);
        expect(isIconsMap({ star: { outline: [{ d: 'M0 0', onload: 'x' }] } })).toBe(false);
        expect(isIconsMap({ Star: { outline: [] } })).toBe(false);
        expect(isIconsMap({ star: { outline: [], extra: [] } })).toBe(false);
    });

    it('should take key chords and bare keys on load, Escape among them, and a key message that names one', () => {
        const document = { app: { component: 'panel' } };
        expect(validateMessage(base('load', { document, keys: ['mod+shift+e', 'alt+1', 'mod+k', 'v', 'escape', '-', '='] })).ok).toBe(true);
        expect(validateMessage(base('key', { key: 'mod+shift+e' })).ok).toBe(true);
        expect(validateMessage(base('key', { key: 'e' })).ok).toBe(true);
        for (const keys of [['shift+mod+e'], ['mod+shift+E'], ['mod+enter'], ['mod+ctrl+e'], ['Escape'], ['tab'], 'mod+e', Array.from({ length: 17 }, () => 'mod+e')]) {
            expect(validateMessage(base('load', { document, keys })).ok, JSON.stringify(keys)).toBe(false);
        }
        expect(validateMessage(base('key', { key: 'mod+e', extra: 1 })).ok).toBe(false);
    });

    it('should take a load naming the app its hard IP runs for and its direct connections, and refuse other shapes', () => {
        // Arrange
        const document = { app: { component: 'panel' } };
        const appId = '0b6e8c1a-3f1e-4a52-9a43-2f4f1c8f2d10';
        const connection = { name: 'weather', baseUrl: 'https://api.weather.example', auth: { kind: 'none' }, endpoints: [] };

        // Act and Assert
        expect(validateMessage(base('load', { document, hardIp: { appId } })).ok).toBe(true);
        expect(validateMessage(base('load', { document, hardIp: { appId, connections: [connection] } })).ok).toBe(true);
        for (const hardIp of [{}, { appId: 7 }, { appId, extra: 1 }, { appId, connections: 'weather' }, { appId, connections: ['weather'] }, appId]) {
            expect(validateMessage(base('load', { document, hardIp })).ok, JSON.stringify(hardIp)).toBe(false);
        }
    });

    it('should take the paths of a load and a grant only of their shapes', () => {
        // Arrange
        const document = { app: { component: 'panel' } };
        const url = 'https://magnetic.example/paths/1000000001/instance/0b6e8c1a-3f1e-4a52-9a43-2f4f1c8f2d10';
        const grant = 'N3guMGI2ZS4xNzAw.q1w2e3r4t5y6u7i8o9p0-_';

        // Act and Assert
        expect(validateMessage(base('load', { document, paths: { url, grant } })).ok).toBe(true);
        expect(validateMessage(base('load', { document, paths: { url: 'http://localhost:3000/paths/7/instance/a' } })).ok).toBe(true);
        expect(validateMessage(base('load', { document, streams: { url } })).ok).toBe(false);
        expect(validateMessage(base('load', { document, files: { url } })).ok).toBe(false);
        expect(validateMessage(base('grant', { grant })).ok).toBe(true);
        for (const paths of [
            { url: '/paths/7/instance/a' },
            { url: 'javascript:alert(1)' },
            { url: 'https://user:pw@magnetic.example/files' },
            { url: url + '?g=x' },
            { url: url + '#x' },
            { url, grant: 'no dots or spaces' },
            { url, grant: 'a.b.c' },
            { url, grant: 'a.' + 'b'.repeat(4095) },
            { url, extra: 1 },
            'https://magnetic.example/files'
        ]) {
            expect(validateMessage(base('load', { document, paths })).ok, JSON.stringify(paths)).toBe(false);
        }
        expect(validateMessage(base('grant', { grant: 'a.' + 'b'.repeat(4000) })).ok).toBe(true);
        expect(validateMessage(base('grant', { grant: 'x' })).ok).toBe(false);
        expect(validateMessage(base('grant', { grant, extra: 1 })).ok).toBe(false);
    });

    it('should take an inspect of a point or of paths, and an inspected answer with boxes', () => {
        const rect = { x: 0, y: 0, width: 10, height: 20 };
        expect(validateMessage(base('inspect', { id: 1, at: { x: 4, y: 5.5 } })).ok).toBe(true);
        expect(validateMessage(base('inspect', { id: 2, paths: ['$.screens.home'] })).ok).toBe(true);
        expect(validateMessage(base('inspect', { id: 3 })).ok).toBe(false);
        expect(validateMessage(base('inspect', { id: 3, at: { x: 1, y: 1 }, paths: [] })).ok).toBe(false);
        expect(validateMessage(base('inspect', { id: 3, at: { x: 'a', y: 1 } })).ok).toBe(false);
        expect(validateMessage(base('inspect', { id: 3, paths: Array.from({ length: 51 }, () => '$.app') })).ok).toBe(false);
        const node = { path: '$.app', component: 'panel', layout: 'column', rect, children: [{ path: '$.app.children.a', rect }] };
        expect(validateMessage(base('inspected', { id: 1, at: '$.app', nodes: [node] })).ok).toBe(true);
        expect(validateMessage(base('inspected', { id: 1, nodes: [] })).ok).toBe(true);
        expect(validateMessage(base('inspected', { id: 1, nodes: [{ ...node, rect: { x: 0 } }] })).ok).toBe(false);
        expect(validateMessage(base('inspected', { id: 1, nodes: [{ ...node, extra: true }] })).ok).toBe(false);
        const area = { rect, settings: { cols: '3', gap: 'md' }, flow: 'grid', gap: { row: 8, column: 8 }, columns: [10, 10, 10], rows: [20] };
        expect(validateMessage(base('inspected', { id: 1, nodes: [{ ...node, area }] })).ok).toBe(true);
        expect(validateMessage(base('inspected', { id: 1, nodes: [{ ...node, area: { ...area, flow: 'diagonal' } }] })).ok).toBe(false);
        expect(validateMessage(base('inspected', { id: 1, nodes: [{ ...node, area: { ...area, columns: ['10px'] } }] })).ok).toBe(false);
        expect(validateMessage(base('inspected', { id: 1, nodes: [{ ...node, area: { ...area, gap: { row: 1 } } }] })).ok).toBe(false);
    });

    it('should take a watch of paths, and a watched answer with a box per node', () => {
        const rect = { x: 0, y: 0, width: 10, height: 20 };
        expect(validateMessage(base('watch', { paths: ['$.app'] })).ok).toBe(true);
        expect(validateMessage(base('watch', { paths: [] })).ok).toBe(true);
        expect(validateMessage(base('watch', {})).ok).toBe(false);
        expect(validateMessage(base('watch', { paths: Array.from({ length: 51 }, () => '$.app') })).ok).toBe(false);
        expect(validateMessage(base('watched', { nodes: [{ path: '$.app', rect }] })).ok).toBe(true);
        expect(validateMessage(base('watched', { nodes: [{ path: '$.app', rect: { x: 0 } }] })).ok).toBe(false);
        expect(validateMessage(base('watched', { nodes: [{ path: '$.app', rect, extra: 1 }] })).ok).toBe(false);
        expect(validateMessage(base('watched', { nodes: [], floating: [rect] })).ok).toBe(true);
        expect(validateMessage(base('watched', { nodes: [], floating: [{ x: 0 }] })).ok).toBe(false);
        expect(validateMessage(base('watched', { nodes: [], floating: Array.from({ length: 17 }, () => rect) })).ok).toBe(false);
    });
});
