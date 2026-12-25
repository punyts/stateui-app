/** The closed lists of the shared articulation properties: one vocabulary every component uses */
export const ARTICULATION_LISTS = {
    tone: ['neutral', 'accent', 'secondary', 'tertiary', 'danger', 'warning', 'success', 'info'],
    category: ['1', '2', '3', '4', '5', '6', '7', '8'],
    variant: ['solid', 'soft', 'outline', 'underline', 'ghost', 'link'],
    size: ['sm', 'md', 'lg'],
    density: ['compact', 'comfortable', 'spacious'],
    elevation: ['flat', 'raised', 'overlay'],
    corners: ['rounded', 'pill', 'square'],
    textRole: ['display', 'title', 'heading', 'body', 'label', 'caption', 'code'],
    iconStyle: ['outline', 'filled']
} as const;

/** One plain sentence on what each articulation property changes, given to every shape that has it */
export const ARTICULATION_DESCRIPTIONS = {
    tone: 'The colour family the component draws in: neutral, the accent, secondary and tertiary brand colours, or the danger, warning, success and info status colours',
    category: 'One of the theme\'s eight category colours, 1 to 8, for colours of equal weight such as tags; it wins over tone',
    variant: 'How strongly the component is drawn: solid filled, soft tinted, outline bordered, ghost bare until hovered, link as text',
    size: 'The size of the component: sm, md or lg scale its height, text and spacing together',
    density: 'How much space the component leaves around and between its parts: compact, comfortable or spacious',
    elevation: 'How far the component stands off the page: flat, raised with a light shadow, overlay with the shadow of a floating layer',
    corners: 'The shape of the corners: rounded by the radius tokens, pill fully round, square with none',
    textRole: 'The text style the component uses, from the theme: display, title, heading, body, label, caption or code',
    iconStyle: 'How the icons inside the component are drawn: outline, or filled where the icon has a filled form; unset, they follow the component around them',
    hidden: 'Leaves the component out of the screen while true'
} as const;

/** A shared property a shape declares in `shared`; each has a closed list of values */
export type SharedName = keyof typeof ARTICULATION_LISTS;

/** The shared properties a shape may declare, in vocabulary order */
export const SHARED_NAMES = Object.keys(ARTICULATION_LISTS) as SharedName[];

/** `hidden` is a boolean every component has; a shape does not declare it */
export const HIDDEN = 'hidden';

/** Every articulation property: the shared names and `hidden` */
export type ArticulationName = SharedName | typeof HIDDEN;

/** Every articulation property name, `hidden` last */
export const ARTICULATION_NAMES: readonly ArticulationName[] = [...SHARED_NAMES, HIDDEN];

/** True when the name is one of the shared properties that take a closed list */
export function isSharedName(name: string): name is SharedName {
    return Object.hasOwn(ARTICULATION_LISTS, name);
}

/** True when the name is a shared property or `hidden`: a component's own property may not use it */
export function isArticulationName(name: string): name is ArticulationName {
    return isSharedName(name) || name === HIDDEN;
}

/** The allowed values of a shared property, as a fresh list */
export function closedList(name: SharedName): string[] {
    return [...ARTICULATION_LISTS[name]];
}

/** The host attribute of a property: the name in kebab case, so `textRole` is `text-role` */
export function attributeName(property: string): string {
    return property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}
