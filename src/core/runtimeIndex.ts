/**
 * The exports of `@punyts/stateui-app/core` the browser runtime reads: all but the logic engine, models, versions,
 * blueprints, patterns, assembly and conversion. The runtime packages (runtime-bundle/build.ts) resolve `@punyts/stateui-app/core`
 * to this module, so `core` never holds that code; the `logic` package does (docs/design/stateui-runtime-packages.md)
 */
export { VERSION } from './version.js';
export { LOGIC_COMMANDS, LOGIC_COMMAND_KEYS, LOGIC_COMMAND_SHAPES, LOGIC_FUNCTION_NAMES } from './logicVocabulary.js';
export type { LogicCommandKey, LogicCommandName, LogicCommandShape } from './logicVocabulary.js';
export { ERROR_CATALOG, ERROR_PREFIXES, TEMPLATE_PLACEHOLDERS, buildError, isValid } from './errors/index.js';
export type { BuildError, CatalogEntry, ErrorCode, ErrorDetails, Severity, TemplatePlaceholder } from './errors/index.js';
export { ephemeralProblems, MAX_EPHEMERAL_PATHS, MAX_MARKED_PATHS } from './ephemeral/ephemeral.js';
export { metadataPaths, peersPath } from './meta/metadataPaths.js';
export type { MetadataPaths } from './meta/metadataPaths.js';
export type { EphemeralProblem } from './ephemeral/ephemeral.js';
export { MAX_APP_ICONS, MAX_APP_ICON_NAME_LENGTH, MAX_APP_ICON_PATHS, appIconNames, appIconProblems, isAppIconName } from './icons/appIcons.js';
export type { AppIcon, AppIconPath, AppIconProblem } from './icons/appIcons.js';
export { BASIC_FUNCTIONS, FUNCTION_KINDS, FUNCTION_PATH, FunctionTable, HOST_GROUP, catalogOf, functionPaths, hostCatalog, isFunctionPath } from './functions/index.js';
export type { FunctionCatalog, FunctionCode, FunctionEntry, FunctionKind, FunctionPointer, HostFunction, LoadedFunction } from './functions/index.js';
export { MAX_DATA_BYTES, MAX_DEPTH, MAX_DOCUMENT_BYTES, MAX_NODES, checkLimits } from './limits.js';
export type { PeerShare } from './types.js';
export { APP_EVENTS, DOCUMENT_KEYS, MESSAGE_PREFIX, META_KEYS, META_KEY_NAMES, PREFIXES, RESERVED_KEYS, RESERVED_KEY_NAMES, SYNC_NOTICES, isAppEvent } from './types.js';
export type { AppDocument, AppEventName, AppTheme, DocumentAsset, DocumentFileAsset, DocumentRecordsAsset, DocumentScreen, JsonObject, JsonValue, Node, ThemeOverlay, ThemeState } from './types.js';
export {
    COMMAND_NEEDS,
    PAYLOAD_KINDS,
    COMPONENT_CATEGORIES,
    MAX_COLOR_LENGTH,
    MAX_EDIT_FACES,
    MAX_EDIT_VERTICES,
    MAX_FACE_SIDES,
    MAX_PATH_COMMANDS,
    MAX_PATH_DATA_LENGTH,
    MAX_PATTERN_INPUT,
    MAX_PATTERN_LENGTH,
    MAX_POINTS,
    MAX_SKIN_BONES,
    MAX_PURPOSES,
    MAX_PURPOSE_LENGTH,
    MAX_SUMMARY_LENGTH,
    MIN_PURPOSES,
    OBJECT_FIELD_TYPES,
    checkPurposes,
    isComponentCategory,
    isRuntimePackageName,
    RUNTIME_PACKAGES,
    normalizePurpose,
    PROPERTY_KEYS,
    PROPERTY_TYPES,
    SHAPE_KEYS,
    VALIDATORS,
    BONE_NAME,
    isPolyMesh,
    isPose,
    isSkin,
    buildDefaults,
    colorForm,
    compileSafePattern,
    isSafePattern,
    collectComponentTokens,
    isSafeUrl,
    parseShape,
    reflectedProperties,
    typesOf,
    nodeChildren,
    validateNode
} from './shape/index.js';
export { DIAGRAM_PAINTS, DRAW_COLORS, DRAW_EFFECTS, DRAW_PATTERNS, DRAW_SHADINGS } from './theme/diagram.js';
export type { DrawEffect, DrawPattern } from './theme/diagram.js';
export type {
    Bounds,
    CollectedTokens,
    CommandNeed,
    PayloadKind,
    ColorForm,
    ComponentCategory,
    RuntimePackageName,
    FieldValidators,
    MediaOptions,
    KeyRule,
    NodeChild,
    ObjectField,
    ObjectFieldType,
    PropertyShape,
    PropertyType,
    RequiredWhen,
    RuleContext,
    Shape,
    ShapeResult,
    ShapeSource,
    ValidateContext,
    ValidatorOptions
} from './shape/index.js';
export { checkComposedExposes, checkExposes, exposedPathResolves, EXPOSES_KEY, parseComposed, withoutExposes } from './convention/composed.js';
export type { ExposedPath, ExposesIssue, ParsedComposed } from './convention/composed.js';
export { scanLibrary } from './convention/scanLibrary.js';
export type { ScanResult } from './convention/scanLibrary.js';
export type { ComponentFiles, ComponentTier, FileMap, ScannedComponent } from './convention/types.js';
export { RUNTIME_PATHS, applyLinks, disposeLinks, extractLinks, resolveRowLinks, runtimePath, setStoreLibrary, storeLibrary } from './links/index.js';
export type { ExtractOptions, ExtractResult, Link, LinkStore, ReferenceOptions, RowLinkOptions } from './links/index.js';
export { PROTOTYPE_KEYS, checkComposedNames, cloneJson, entryShape, isPrototypeKey, mergeValues, resolveNode } from './resolve/index.js';
export type {
    ComponentLibrary,
    ComposedEntry,
    DocumentComposed,
    LibraryEntry,
    ResolveOptions,
    ResolveResult,
    RootEntry,
    ShapeEntry
} from './resolve/index.js';
export { diffInstance, isMountPath, isRecordValue, isUnder, layInstances, layValues, MAX_MOUNTS, mountedLayers, mountOf, OWN_MOUNT, snapshotState } from './snapshot/index.js';
export type { MountLayer } from './snapshot/index.js';
export type { AppInstance, DeclaredProperties, InstanceBase, LaidInstance, SnapshotOptions, SnapshotStore, StateSnapshot } from './snapshot/index.js';
export {
    COMMAND_KEYS,
    MAX_REQUEST_ID,
    MAX_REQUEST_NOTE,
    REQUEST_COMMANDS,
    SYSTEM_COMMANDS,
    findProvider,
    findRowProvider,
    isSystemCommand,
    parseTarget,
    readCommand,
    readEntry,
    recordKeys,
    resolveTarget,
    validateOn
} from './on/index.js';
export type {
    Frame,
    Located,
    OnCommand,
    OnEntry,
    ParsedTarget,
    RecordKey,
    RequestDecision,
    ResolvedTree,
    SystemCommand,
    TreeNode,
    ValidateOnOptions
} from './on/index.js';
export { MAX_SCENES_PER_PAGE, PAINTS_PROPERTY, SCENE3D_COMPONENT, VECTOR_SHAPES, documentValidators, libraryFromCatalog, ownState, registerDocumentValidator, validateDocument, validatePaints, validateSceneCount, validateShapeLabels, validateVectorImages } from './validate/index.js';
export type {
    CatalogComponent,
    CatalogSource,
    DocumentValidation,
    DocumentValidationContext,
    DocumentValidator,
    ValidateDocumentOptions,
    AppMode
} from './validate/index.js';
export {
    DEFAULT_LEAVES,
    DEFAULT_TOKENS,
    MIN_CONTRAST,
    MIN_DATA_CONTRAST,
    TOKENS_STATE_PATH,
    TOKEN_TYPES,
    TokenNameError,
    checkContrast,
    componentTypeMap,
    contrastRatio,
    cssName,
    flattenTokens,
    hasInjection,
    inferComponentDefault,
    mergeOverDefaults,
    parseValue,
    referencesOf,
    toCssValue,
    tokenLayer,
    tokenTypeOf,
    validateReferences,
    validateTokenNames,
    validateTokenValue,
    KIND_GROUPS,
    OVERLAY_KINDS,
    OVERLAY_REASONS,
    SHIPPED_OVERLAYS,
    SYSTEM,
    SYSTEM_KINDS,
    THEME_KEY,
    THEME_VALIDATOR,
    themeTokenLookup,
    activeAfterSwitch,
    appThemeNames,
    buildOverlayCatalog,
    composeOverlays,
    hasAppTheme,
    hasOverlay,
    isOverlayKind,
    mergeTokenTrees,
    overlayError,
    startTheme,
    themeOverlays,
    themeSource,
    themeTokens,
    themeWords,
    validateAppThemes,
    validateNodeThemes,
    validateTheme,
    validateThemeOverlay,
    validateThemeOverlays,
    validateThemeTokens,
    validateTokens
} from './theme/index.js';
export type {
    ComponentDefaultResult,
    ComponentToken,
    OverlayCatalog,
    OverlayKind,
    ThemeOverlays,
    ThemeSource,
    TokenOverlay,
    ValidateOverlayOptions,
    TokenLayer,
    TokenLeaf,
    TokenTree,
    TokenType,
    TypeLookup,
    ValidateTokensOptions,
    ValuePart
} from './theme/index.js';
export {
    ARTICULATION_LISTS,
    ARTICULATION_NAMES,
    HIDDEN,
    SHARED_NAMES,
    attributeName,
    closedList,
    isArticulationName,
    isSharedName
} from './articulation/index.js';
export type { ArticulationName, SharedName } from './articulation/index.js';
export {
    MAX_MISSING_PER_LANGUAGE,
    appLanguages,
    applyOwnerLocale,
    buildAppOverlay,
    DEFAULT_LOCALE,
    extractBaseOverlay,
    LANGUAGE_CODE,
    TRANSLATION_LANGUAGES,
    isTextName,
    findUntranslated,
    isContentKey,
    isLanguageCode,
    matchLanguage,
    validateAppLocale,
    validateComponentOverlay,
    validateDocumentLocales,
    validateLocaleOverlay
} from './locale/index.js';
export type { AppOverlayOptions, ComponentOverlays, LocaleOverlayOptions, OwnerLocale, OwnerLocaleOptions, OwnerText } from './locale/index.js';
export {
    ALIGNS,
    BREAKPOINTS,
    COLLAPSE_BELOW,
    GAPS,
    LAYOUTS,
    LAYOUT_TYPES,
    REGIONS,
    fitsField,
    isLayoutType,
    validateLayouts,
    validatePlacements
} from './layout/index.js';
export type { Breakpoint, FieldSpec, LayoutDefinition, LayoutType } from './layout/index.js';
export { BM25_B, BM25_K1, FIELD_WEIGHTS, STOP_WORDS, SYNONYM_GROUPS, createSearchIndex, stem, synonymExpander, tokenize, words } from './search/index.js';
export type { SearchEntry, SearchFields, SearchHit, SearchIndex, SearchOptions, SynonymExpander } from './search/index.js';
export {
    BLOCK_COMPRESSIONS,
    BYTES_PER_PIXEL,
    CLEAR_BLOCK,
    COLOR_BLOCK,
    COMPRESSED_BLOCK,
    DEFAULT_BLOCK_SIZE,
    LOSSY_BLOCK,
    LOSSY_BLOCK_SIZE,
    LOSSY_QUALITY,
    MAX_BLOCK_SIZE,
    MAX_LOSSY_RASTER_SIDE,
    MAX_RASTER_SIDE,
    MIN_BLOCK_SIZE,
    PIXEL_ENCODINGS,
    RASTER_KEYS,
    RasterError,
    blockAt,
    blockGrid,
    blockPath,
    blocksOf,
    checkBlockSize,
    checkRasterSize,
    clearImage,
    colKey,
    copyBlock,
    decodeBlock,
    decodeImage,
    diffPixels,
    encodeBlock,
    encodeBlocks,
    encodeImage,
    encodingCovers,
    fromBase64Url,
    isBlockValue,
    isClearImage,
    isLossyImage,
    isPixelEncoding,
    isRasterImage,
    maxBlockText,
    maxPackedBytes,
    parseColKey,
    parseRowKey,
    pickPixelEncoding,
    placeBlock,
    readPictureSize,
    readRasterImage,
    rowBlocks,
    rowKey,
    toBase64Url
} from './images/index.js';
export type { BlockChange, BlockCompression, BlockCompressor, BlockRef, DecodeImageOptions, EncodeImageOptions, LossyBlockCodec, PictureSize, PictureType, PixelBuffer, PixelEncoding, RasterHeader, RasterImage, ReadRasterResult } from './images/index.js';
export {
    IDENTITY_MATRIX,
    MAX_FLATTEN_SEGMENTS,
    applyMatrix,
    flattenPath,
    formatPathData,
    formatPathNumber,
    parseNumberList,
    isIdentityMatrix,
    multiplyMatrix,
    parsePathData,
    pathBounds,
    transformPath,
    DEFAULT_MIRROR_WELD,
    MIRROR_AXES,
    SCULPT_BRUSHES,
    mirror,
    sculptDab,
    vertexNormals
} from './geometry/index.js';
export type { CustomGeometry, FlatSubpath, Matrix, MeshPoint, MeshUv, MirrorAxis, SculptBrush, SculptDab, PathBounds, PathCommand, PathCommandType, PathDataResult, PathPoint } from './geometry/index.js';
export {
    MAX_SVG_ATTRIBUTES,
    MAX_SVG_DEPTH,
    MAX_SVG_ELEMENTS,
    MAX_SVG_NAME,
    MAX_SVG_OUTPUT,
    MAX_SVG_PATH_DATA,
    MAX_SVG_POINTS,
    MAX_SVG_TEXT,
    MAX_SVG_VISITS,
    TEXT_COLOR_TOKEN,
    convertSvg,
    drawingOfVector,
    isVectorImage
} from './vector/index.js';
export type { ConvertSvgOptions, ConvertSvgResult, VectorImage, VectorViewBox } from './vector/index.js';
// by file, not the media barrel, so the upload parsers (mp4, webm, mp3) stay out of the runtime's core package
export { MAX_MEDIA_BYTES } from './media/types.js';
export type { ByteReference, MediaRecord, MediaRecordSegment } from './media/types.js';
export { base64UrlDecode, base64UrlEncode, isByteReference, isMediaRecord, segmentIndex, segmentKey, segmentKeys } from './media/record.js';
export { isImportedTextRecord } from './media/imports.js';
export { IMAGE_FILE_TYPES, MEDIA_ERROR_CODES, mediaErrorCode, mediaIdentity } from './media/stored.js';
export type { ReadStoredMedia, StoredMedia } from './media/stored.js';
export type { ImportedTextRecord } from './media/imports.js';
export { checkSharedData } from './validate/index.js';
export { MAX_PAGE_PATH, isPageTarget, pageHref, pagePathProblem } from './route/index.js';
export type { LeaveAdapter } from './route/index.js';
export { NAVIGATE_COMMAND, ROUTE_PATH, checkNavigate, initialRoute, isRouteRefusal, keptRoutes, paramDefaults, routeTo } from './route/index.js';
export type { NavigateProblem, RouteScreens, RouteState } from './route/index.js';
export { APP_COMPONENT, findAppNodes, screenPath } from './route/index.js';
export { FRAGMENT_PREFIX, formatFragment, parseFragment, sameRoute } from './route/index.js';
export { FIELD_PATTERN, FILTER_KINDS, SORT_DIRECTIONS, cellText, compareSortValues, fieldValue, foldText, isSortNothing, optionLabels, passesFilters, readFilters } from './records/index.js';
export type { FilterColumn, FilterKind, SortDirection } from './records/index.js';
export { EXPORT_NAME_PATTERN, EXPORT_SOURCE_PATTERN, MAX_EXPORT_COLUMNS, MAX_EXPORT_OPTIONS, MAX_EXPORT_ROWS, MAX_EXPORT_TEXT, exportColumnsOf, exportRecords, readExportRequest, toCsv } from './records/index.js';
export type { ExportColumn, RecordExport, RecordExportRequest } from './records/index.js';
export {
    CHARACTER_KEYS,
    FIELD_CHORDS,
    KEY_EVENT_PREFIX,
    KEY_UP_EVENT_PREFIX,
    KEY_MODIFIERS,
    KEY_NAMES,
    ariaShortcut,
    chordLabel,
    chordOfEvent,
    chordProblem,
    chordsOf,
    firesWhileTyping,
    isApplePlatform,
    isKeyEvent,
    keyBindings,
    keyEventPrefix,
    parseChord
} from './keys/index.js';
export type { KeyBinding, KeyChord, KeyModifier, KeyPress } from './keys/index.js';
export {
    MAX_TEXT_PLACEHOLDERS,
    PLURAL_COUNT,
    PLURAL_FORMS,
    TEXT_FORMATS,
    fillText,
    formatText,
    isPluralForms,
    placeholderProblem,
    pluralCategories,
    pluralForm,
    pluralFormsProblem,
    pluralLanguageProblem,
    textPlaceholders
} from './text/index.js';
export type { PluralForm, PluralForms, TemplatedText, TextFormat, TextPlaceholder } from './text/index.js';
