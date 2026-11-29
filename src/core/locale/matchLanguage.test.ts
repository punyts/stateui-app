import { appLanguages, matchLanguage } from './matchLanguage.js';

describe('matchLanguage', () => {
    it('should take the tag of the highest weight the app holds', () => {
        // Arrange
        const codes = ['en', 'de', 'pt-BR'];

        // Act
        const found = matchLanguage('fr;q=0.9, pt-BR;q=0.8, de;q=0.5', codes);

        // Assert
        expect(found).toBe('pt-BR');
    });

    it('should match a region the app lacks to its primary language, the plain code first', () => {
        // Arrange
        const codes = ['en', 'pt-BR', 'pt'];

        // Act
        const found = matchLanguage('pt-PT', codes);

        // Assert
        expect(found).toBe('pt');
    });

    it('should match a plain tag to a regional code, case aside', () => {
        // Arrange
        const codes = ['en', 'pt-BR'];

        // Act
        const found = matchLanguage('PT', codes);

        // Assert
        expect(found).toBe('pt-BR');
    });

    it('should answer undefined for a header that asks for none of the codes, a wildcard or q=0', () => {
        // Arrange
        const codes = ['en', 'de'];

        // Act
        const found = [matchLanguage('fr, it', codes), matchLanguage('*', codes), matchLanguage('de;q=0', codes), matchLanguage(undefined, codes)];

        // Assert
        expect(found).toEqual([undefined, undefined, undefined, undefined]);
    });
});

describe('appLanguages', () => {
    it('should list the default first, then the languages of the app node and screen overlays', () => {
        // Arrange
        const body = { locale: 'de', locales: { fr: {} }, screens: { cart: { locales: { 'pt-BR': {}, fr: {} } } } };

        // Act
        const codes = appLanguages(body);

        // Assert
        expect(codes).toEqual(['de', 'fr', 'pt-BR']);
    });

    it('should take English as the default of a body that names none', () => {
        // Arrange
        const body = { screens: {} };

        // Act
        const codes = appLanguages(body);

        // Assert
        expect(codes).toEqual(['en']);
    });
});
