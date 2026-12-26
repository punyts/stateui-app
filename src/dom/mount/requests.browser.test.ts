import { pageBrowser } from './requests.js';

describe('pageBrowser: the address in Chromium', () => {
    const start = location.pathname + location.search;
    afterEach(() => history.replaceState(null, '', start));

    it('should push an entry holding what the request gives, replace one without push, and answer the address', async () => {
        // Arrange
        const browser = pageBrowser(document.body);
        const signal = new AbortController().signal;
        const length = history.length;

        // Act
        const pushed = await browser('address', { go: '/edit/a1/screens/home?open=prefs,share#1,2,0.5', push: true, entry: { opened: 'prefs' } }, signal);
        const replaced = await browser('address', { go: '/edit/a1' }, signal);

        // Assert
        expect(pushed.value).toEqual({ path: '/edit/a1/screens/home', query: { open: 'prefs,share' }, hash: '1,2,0.5', entry: { opened: 'prefs' } });
        expect(replaced.value).toEqual({ path: '/edit/a1', query: {}, hash: '', entry: { opened: 'prefs' } });
        expect(history.length).toBe(length + 1);
    });

    it('should refuse to move the address off the origin', async () => {
        // Arrange
        const browser = pageBrowser(document.body);

        // Act
        const moved = browser('address', { go: '//elsewhere.test/x' }, new AbortController().signal);

        // Assert
        await expect(moved).rejects.toThrow();
    });

    it('should answer null to going back, and refuse a kind the window does not answer', async () => {
        // Arrange
        const browser = pageBrowser(document.body);
        const signal = new AbortController().signal;
        await browser('address', { go: '/edit/b1', push: true }, signal);

        // Act
        const back = await browser('address', { back: true }, signal);
        const icons = browser('icons', { icons: {} }, signal);

        // Assert
        expect(back.value).toBeNull();
        await expect(icons).rejects.toThrow('does not answer');
    });
});

describe('pageBrowser: values kept in Chromium', () => {
    it("should keep a page's values under its scope, so another page of the origin reads none of them", async () => {
        // Arrange
        const editor = pageBrowser(document.body, undefined, 'magnetic-editor');
        const home = pageBrowser(document.body, undefined, 'magnetic-home');

        // Act
        await editor('kept', { key: 'frame.a1', value: { width: 390 } });
        const own = await editor('kept', { key: 'frame.a1' });
        const other = await home('kept', { key: 'frame.a1' });

        // Assert
        expect(own).toEqual({ value: { width: 390 } });
        expect(other).toEqual({ value: null });
        expect(localStorage.getItem('stateui.kept.magnetic-editor.frame.a1')).toBe('{"width":390}');
        localStorage.removeItem('stateui.kept.magnetic-editor.frame.a1');
    });
});
