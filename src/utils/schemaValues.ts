export const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

// "type" can be any JSON value while a schema is being edited; only strings and lists of strings are shown
export const formatType = (type: unknown, fallback: string): string => {
    if (typeof type === 'string') return type || fallback;
    if (Array.isArray(type)) return type.filter(t => typeof t === 'string').join(',') || fallback;
    return fallback;
};
