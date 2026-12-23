// Edits that earlier versions kept in localStorage. They are merged into the workspace once.
import { freePath, parseFile, type Files, type OpenFiles } from './fileStore';

const EDITED_CONTENT = 'schemavisu_editedContent';
const OPEN_TABS = 'schemavisu_openTabs';
const ACTIVE_FILE = 'schemavisu_activeFile';

export interface LegacyData {
    edits: Map<string, string>;
    // The edits as they are stored, null if there are none
    rawEdits: string | null;
    open: OpenFiles;
    // Delete the old data, except what an old version of the app has written since it was read
    remove: () => void;
}

const parseJson = (text: string | null): unknown => {
    try {
        return text === null ? null : JSON.parse(text);
    } catch {
        return undefined;
    }
};

// null if there is nothing to migrate
export const readLegacyData = (getStorage: () => Storage = () => localStorage): LegacyData | null => {
    try {
        const storage = getStorage();
        const raw = [EDITED_CONTENT, OPEN_TABS, ACTIVE_FILE].map(key => [key, storage.getItem(key)] as const);
        if (raw.every(([, value]) => value === null)) return null;
        const [editsText, tabsText, activeFile] = raw.map(([, value]) => value);

        const parsedEdits = parseJson(editsText);
        const readable = typeof parsedEdits === 'object';
        if (!readable) console.error(`${EDITED_CONTENT} can't be read, so it is left in localStorage`);
        const edits = new Map(
            Object.entries(readable && parsedEdits ? parsedEdits : {}).map(([path, text]) => [
                path,
                typeof text === 'string' ? text : JSON.stringify(text, null, 2),
            ])
        );
        const tabs = parseJson(tabsText);
        return {
            edits,
            rawEdits: readable ? editsText : null,
            open: {
                openTabs: Array.isArray(tabs) ? tabs.filter(tab => typeof tab === 'string') : [],
                activeFile,
            },
            remove: () => {
                raw.forEach(([key, value]) => {
                    if (key === EDITED_CONTENT && !readable) return;
                    if (storage.getItem(key) === value) storage.removeItem(key);
                });
            },
        };
    } catch (e) {
        console.error('Failed to read localStorage:', e);
        return null;
    }
};

// Put the old edits over the examples they were made in
export const applyEdits = (examples: Files, edits: ReadonlyMap<string, string>): Files => {
    if (edits.size === 0) return examples;
    const files = new Map(examples);
    edits.forEach((text, path) => files.set(path, parseFile(text, files.get(path))));
    return files;
};

// Add old edits to an already saved workspace. There is no telling which version is newer, so a different one is
// added next to the saved file. This happens if an old version of the app was still open after the migration.
export const recoverEdits = (saved: Files, edits: ReadonlyMap<string, string>): Files => {
    const files = new Map(saved);
    edits.forEach((text, path) => {
        const existing = files.get(path);
        if (existing?.text === text) return;
        files.set(existing ? freePath(path, 'recovered', files) : path, parseFile(text));
    });
    return files.size === saved.size ? saved : files;
};
