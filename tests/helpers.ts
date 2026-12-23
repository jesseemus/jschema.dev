import { IDBFactory } from 'fake-indexeddb';
import type { ImportedFile } from '../src/utils/fileImport';
import type { Examples } from '../src/workspace/examples';
import { readLegacyData } from '../src/workspace/legacyStorage';
import { Workspace, type WorkspaceOptions } from '../src/workspace/workspace';
import { WorkspaceDb } from '../src/workspace/workspaceDb';

export const A = 'v1/a.schema.json';
export const B = 'v1/b.schema.json';
export const EXAMPLES: ImportedFile[] = [
    { path: B, content: '{"title": "Example B"}' },
    { path: A, content: '{"title": "Example A"}' },
];

// The examples, of which some could not be fetched
export const examplesWithout = (...missing: string[]) => async (): Promise<Examples> => ({
    files: EXAMPLES.filter(({ path }) => !missing.includes(path)),
    missing,
});

export const useEmptyBrowser = (): void => {
    globalThis.indexedDB = new IDBFactory();
};

export const fakeStorage = (content: Record<string, string> = {}): Storage => {
    const items = new Map(Object.entries(content));
    return {
        get length() { return items.size; },
        key: index => [...items.keys()][index] ?? null,
        getItem: key => items.get(key) ?? null,
        setItem: (key, value) => void items.set(key, value),
        removeItem: key => void items.delete(key),
        clear: () => items.clear(),
    };
};

export const keysOf = (storage: Storage): string[] =>
    Array.from({ length: storage.length }, (_, i) => storage.key(i) ?? '');

// Every call is a new browser tab on the same profile
export const openTab = async (options: WorkspaceOptions & { storage?: Storage } = {}): Promise<Workspace> => {
    const { storage = fakeStorage(), ...rest } = options;
    const workspace = new Workspace({
        db: new WorkspaceDb(),
        loadExamples: examplesWithout(),
        readLegacyData: () => readLegacyData(() => storage),
        ...rest,
    });
    await workspace.start();
    return workspace;
};

export const textsOf = ({ store }: Workspace): Record<string, string> =>
    Object.fromEntries(Array.from(store.getState().files, ([path, file]) => [path, file.text]));
