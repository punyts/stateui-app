import { describe, expect, it } from 'vitest';
import type { ComponentLibrary } from '../resolve/index.js';
import type { AppDocument, JsonObject } from '../types.js';
import { validateDocument } from '../validate/index.js';
import { activeAfterSwitch, shadowedTokens, startTheme, themeOverlays, themeSource, themeTokens } from './appThemes.js';
import './index.js';
import { buildOverlayCatalog } from './overlays/catalog.js';

function deepFreeze<T>(value: T): T {
    if (value !== null && typeof value === 'object') {
        for (const child of Object.values(value)) deepFreeze(child);
        Object.freeze(value);
    }
    return value;
}

/** Two themes: \`sea\` with a night and a dusk mode and a bold brand, \`sand\` with only its own night */
const DOCUMENT = deepFreeze({
    app: { component: 'box' },
    theme: { tokens: { color: { accent: { base: '#0050a0' } } } },
    themes: {
        night: { kind: 'mode', tokens: { color: { surface: { base: '#101820' } } } },
        dusk: { kind: 'mode', tokens: { color: { surface: { base: '#303040' } } } },
        bold: { kind: 'brand', tokens: { palette: { neutral: { '50': '#fafaff' } } } }
    },
    appThemes: {
        sea: {
            tokens: { color: { accent: { base: '#0050a0' } } },
            overlays: {
                night: { kind: 'mode', tokens: { color: { surface: { base: '#101820' } } } },
                dusk: { kind: 'mode', tokens: { color: { surface: { base: '#303040' } } } },
                bold: { kind: 'brand', tokens: { palette: { neutral: { '50': '#fafaff' } } } }
            }
        },
        sand: { tokens: { color: { accent: { base: '#a05000' } } }, overlays: { night: { kind: 'mode', tokens: { color: { surface: { base: '#201810' } } } } } }
    }
}) as unknown as AppDocument;

const library = Object.freeze({ box: { tier: 'root', tag: 'x-box', shape: { properties: {}, events: [], commands: [] } } }) as unknown as ComponentLibrary;

function switchTo(name: string, active: Record<string, string>): Record<string, string> {
    const source = themeSource(DOCUMENT, name);
    return activeAfterSwitch(active, buildOverlayCatalog(source.overlays).overlays, source.overlays);
}

describe('startTheme and themeSource', () => {
    it('should start on the requested theme, then the document choice, then the first theme', () => {
        // Arrange
        const chosen = { ...DOCUMENT, theme: { ...DOCUMENT.theme, active: { theme: 'sand' } } };

        // Act, Assert
        expect(startTheme(DOCUMENT, 'sand')).toBe('sand');
        expect(startTheme(DOCUMENT, 'gone')).toBe('sea');
        expect(startTheme(chosen)).toBe('sand');
        expect(startTheme({ app: { component: 'box' } } as AppDocument)).toBeUndefined();
    });

    it('should give the named theme tokens and overlays, and the document own without one', () => {
        // Act
        const sand = themeSource(DOCUMENT, 'sand');
        const own = themeSource({ ...DOCUMENT, appThemes: undefined } as unknown as AppDocument, undefined);

        // Assert
        expect(sand.tokens).toEqual({ color: { accent: { base: '#a05000' } } });
        expect(Object.keys(sand.overlays ?? {})).toEqual(['night']);
        expect(own.tokens).toEqual(DOCUMENT.theme?.tokens);
        expect(Object.keys(own.overlays ?? {})).toEqual(['night', 'dusk', 'bold']);
    });
});

describe('activeAfterSwitch', () => {
    it('should keep a name the new theme has, shipped or its own, and keep system', () => {
        // Act
        const active = switchTo('sand', { mode: 'night', brand: 'default', motion: 'system' });

        // Assert
        expect(active).toEqual({ mode: 'night', brand: 'default', motion: 'system' });
    });

    it('should fall back to the new theme first own overlay of the kind', () => {
        // Act
        const active = switchTo('sand', { mode: 'dusk', brand: 'default', motion: 'full' });

        // Assert
        expect(active.mode).toBe('night');
    });

    it('should fall back to system for mode and motion and to the shipped default for brand when the theme has none of its own', () => {
        // Arrange
        const plain = { ...DOCUMENT, appThemes: { ...DOCUMENT.appThemes, plain: { tokens: {} } } } as unknown as AppDocument;
        const source = themeSource(plain, 'plain');

        // Act
        const active = activeAfterSwitch({ mode: 'dusk', brand: 'bold', motion: 'slow' }, buildOverlayCatalog(source.overlays).overlays, source.overlays);

        // Assert
        expect(active).toEqual({ mode: 'system', brand: 'default', motion: 'system' });
    });
});

describe('themeOverlays and themeTokens', () => {
    const SOURCE = deepFreeze({
        tokens: { color: { accent: { base: '#0050a0' }, surface: { base: '#f0f0f0' } }, radius: { sm: '3px' } },
        overlays: { dark: { kind: 'mode', tokens: { color: { accent: { base: '#80c0ff' } } } } }
    }) as { tokens: JsonObject; overlays: Record<string, { kind: string; tokens: JsonObject }> };

    it('should lay a token set for one mode over the theme tokens, and the theme tokens over the shipped overlay', () => {
        // Arrange
        const names = { mode: 'dark', brand: 'default', motion: 'full' };

        // Act
        const tree = themeTokens(SOURCE, names) as unknown as { color: { accent: { base: string }; surface: { base: string } }; radius: { sm: string } };

        // Assert
        expect(tree.color.accent.base).toBe('#80c0ff');
        expect(tree.color.surface.base).toBe('#f0f0f0');
        expect(tree.radius.sm).toBe('3px');
    });

    it('should give a mode without its own token the theme token, not the shipped one', () => {
        // Arrange
        const names = { mode: 'light', brand: 'default', motion: 'full' };

        // Act
        const tree = themeTokens(SOURCE, names) as unknown as { color: { accent: { base: string } } };

        // Assert
        expect(tree.color.accent.base).toBe('#0050a0');
    });

    it('should keep a shipped overlay the theme leaves alone over its tokens: dark without its own, contrast and reduced', () => {
        // Arrange
        const source = { tokens: { color: { accent: { base: '#0050a0' } }, motion: { duration: { base: '300ms' } } } };

        // Act
        const dark = themeTokens(source, { mode: 'dark', brand: 'default', motion: 'full' }) as unknown as { color: { accent: { base: string } }; motion: { duration: { base: string } } };
        const contrast = themeTokens(source, { mode: 'contrast', brand: 'default', motion: 'reduced' }) as unknown as { color: { accent: { base: string } }; motion: { duration: { base: string } } };
        const reduced = themeOverlays(source)['motion']?.['reduced']?.tokens as { motion: { duration: { base: string } } };

        // Assert
        expect(dark.color.accent.base).toBe('{palette.blue.400}');
        expect(dark.motion.duration.base).toBe('300ms');
        expect(contrast.color.accent.base).toBe('{palette.blue.800}');
        expect(contrast.motion.duration.base).toBe('0ms');
        expect(reduced.motion.duration.base).toBe('0ms');
    });

    it('should carry in each overlay the theme tokens of its kind only, under its own refinement', () => {
        // Arrange / Act
        const overlays = themeOverlays(SOURCE);

        // Assert
        const light = overlays['mode']?.['light']?.tokens as { color: { accent: { base: string } }; radius?: unknown };
        const dark = overlays['mode']?.['dark']?.tokens as { color: { accent: { base: string }; surface: { base: string } } };
        expect(light.color.accent.base).toBe('#0050a0');
        expect(light.radius).toBeUndefined();
        expect(dark.color.accent.base).toBe('#80c0ff');
        expect(dark.color.surface.base).toBe('#f0f0f0');
        expect((overlays['brand']?.['default']?.tokens as { radius: { sm: string } }).radius.sm).toBe('3px');
    });
});

describe('the theme validator with appThemes', () => {
    it('should accept a known theme in theme.active and look its overlay names up in that theme', () => {
        // Arrange
        const document = { ...DOCUMENT, theme: { ...DOCUMENT.theme, active: { theme: 'sand', mode: 'night' } } } as unknown as AppDocument;

        // Act
        const result = validateDocument(document, library);

        // Assert
        expect(result.errors.filter((error) => error.severity !== 'warning')).toEqual([]);
    });

    it('should refuse a theme the app does not list, naming the app themes', () => {
        // Arrange
        const document = { ...DOCUMENT, theme: { ...DOCUMENT.theme, active: { theme: 'forest' } } } as unknown as AppDocument;

        // Act
        const errors = validateDocument(document, library).errors.filter((error) => error.code === 'SUI-STATE-INVALID');

        // Assert
        expect(errors.map((error) => error.message)).toEqual([
            'Property "theme" at $.theme.active.theme does not fit the shape of "the app\'s themes (sea, sand)"'
        ]);
    });

    it('should report an overlay of a later theme at its own path', () => {
        // Arrange
        const appThemes = { ...DOCUMENT.appThemes, sand: { tokens: {}, overlays: { default: { kind: 'brand', tokens: {} } } } } as unknown as JsonObject;
        const document = { ...DOCUMENT, appThemes } as unknown as AppDocument;

        // Act
        const errors = validateDocument(document, library).errors.filter((error) => error.code === 'SUI-THEME-OVERLAY');

        // Assert
        expect(errors.map((error) => error.statePath)).toEqual(['$.appThemes.sand.overlays.default']);
    });

    it('should report a contrast warning of the first theme once, at the overlay it comes from', () => {
        // Arrange
        const night = { kind: 'mode', tokens: { color: { surface: { base: '#101820' }, text: { base: '#202830' } } } };
        const overlays = { ...DOCUMENT.appThemes!.sea!.overlays, night };
        const appThemes = { ...DOCUMENT.appThemes, sea: { ...DOCUMENT.appThemes!.sea, overlays } };
        const document = { ...DOCUMENT, themes: overlays, appThemes } as unknown as AppDocument;

        // Act
        const errors = validateDocument(document, library).errors.filter((error) => error.code === 'SUI-THEME-CONTRAST');

        // Assert
        const messages = errors.map((error) => error.message);
        expect(errors.map((error) => error.statePath)).toContain('$.appThemes.sea.overlays.night.tokens.color.text.base');
        expect(new Set(messages).size).toBe(messages.length);
        expect(errors.filter((error) => !error.statePath?.startsWith('$.appThemes.'))).toEqual([]);
    });
});

describe('shadowedTokens', () => {
    it('should name the base tokens the theme\'s own light overlay also sets, and not those its dark overlay sets', () => {
        // Arrange
        const source = {
            tokens: { color: { accent: { base: '#FFD814' } } },
            overlays: {
                light: { kind: 'mode', tokens: { color: { accent: { base: '#C2410C' } } } },
                dark: { kind: 'mode', tokens: { color: { surface: { base: '#111111' } } } }
            }
        } as unknown as Parameters<typeof shadowedTokens>[0];

        // Act
        const shadowed = shadowedTokens(source, ['color.accent.base', 'color.surface.base', 'color.accent']);

        // Assert
        expect(shadowed).toEqual([
            { path: 'color.accent.base', overlay: 'light' },
            { path: 'color.accent', overlay: 'light' }
        ]);
    });

    it('should name none for a theme without overlays of its own', () => {
        // Act
        const shadowed = shadowedTokens({ tokens: {} }, ['color.accent.base']);

        // Assert
        expect(shadowed).toEqual([]);
    });
});
