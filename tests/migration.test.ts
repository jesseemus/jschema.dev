import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceDb } from '../src/workspace/workspaceDb';
import { A, B, EXAMPLES, fakeStorage, keysOf, openTab, textsOf, useEmptyBrowser } from './helpers';

const oldProfile = (edits: unknown = {
    [A]: '{"title": "Edited"}',
    [B]: '{"title": "Unfin',
    'gone/dropped.json': '{"maximum": 9223372036854775807}',
}) => fakeStorage({
    schemavisu_editedContent: typeof edits === 'string' ? edits : JSON.stringify(edits),
    schemavisu_openTabs: JSON.stringify([B, A, 'nowhere.json']),
    schemavisu_activeFile: A,
    other: 'x',
});

beforeEach(() => {
    useEmptyBrowser();
    vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('migration from localStorage', () => {
    it('merges the edits over the examples, also of files that are gone', async () => {
        const storage = oldProfile();
        const tab = await openTab({ storage });
        const expected = {
            [B]: '{"title": "Unfin',
            [A]: '{"title": "Edited"}',
            'gone/dropped.json': '{"maximum": 9223372036854775807}',
        };
        expect(textsOf(tab)).toEqual(expected);
        expect(tab.store.getState().schemas.get(B)).toEqual({ title: 'Example B' });
        expect(tab.store.getState()).toMatchObject({ openTabs: [B, A], activeFile: A });
        expect(tab.hasUserContent()).toBe(true);
        expect(keysOf(storage)).toEqual(['other']);
        expect(textsOf(await openTab())).toEqual(expected);
    });

    it('takes over only the tabs if nothing was edited', async () => {
        const storage = oldProfile({});
        const tab = await openTab({ storage });
        expect(tab.hasUserContent()).toBe(false);
        expect(keysOf(storage)).toEqual(['other']);
        expect((await openTab()).store.getState().openTabs).toEqual([B, A]);
    });

    it('keeps the old data until it is saved', async () => {
        const storage = oldProfile();
        const db = new WorkspaceDb();
        const save = vi.spyOn(db, 'saveFiles').mockRejectedValue(new DOMException('full', 'QuotaExceededError'));
        const tab = await openTab({ storage, db });
        expect(textsOf(tab)[A]).toBe('{"title": "Edited"}');
        expect(storage.length).toBe(4);

        save.mockRestore();
        await tab.flush();
        expect(keysOf(storage)).toEqual(['other']);
    });

    it('keeps the old data without IndexedDB', async () => {
        vi.stubGlobal('indexedDB', undefined);
        const storage = oldProfile();
        const tab = await openTab({ storage });
        tab.store.write(A, '1');
        await tab.flush();
        expect(storage.length).toBe(4);
        vi.unstubAllGlobals();
    });

    it('leaves unreadable data where it is', async () => {
        const storage = oldProfile('{"v1/a.schema.json": "cut o');
        const tab = await openTab({ storage });
        expect(textsOf(tab)[A]).toBe(EXAMPLES[1].content);
        expect(keysOf(storage)).toEqual(['schemavisu_editedContent', 'other']);
    });

    it('ignores broken tab data', async () => {
        const storage = oldProfile();
        storage.setItem('schemavisu_openTabs', '"broken"');
        expect((await openTab({ storage })).store.getState().openTabs).toEqual([A]);
    });

    it('never replaces saved files, and adds different old edits next to them', async () => {
        const saved = await openTab();
        saved.store.write(A, '"new"');
        await saved.flush();

        const storage = oldProfile({ [A]: '"old"', [B]: EXAMPLES[0].content, 'c.json': '3' });
        const tab = await openTab({ storage });
        const expected = {
            [B]: EXAMPLES[0].content, [A]: '"new"', 'v1/a-recovered.schema.json': '"old"', 'c.json': '3',
        };
        expect(textsOf(tab)).toEqual(expected);
        expect(keysOf(storage)).toEqual(['other']);
        expect(textsOf(await openTab())).toEqual(expected);
    });

    it('does not duplicate files if removing the old data was interrupted', async () => {
        await openTab({ storage: oldProfile() });
        const storage = oldProfile();
        const tab = await openTab({ storage });
        expect(tab.store.getState().files.size).toBe(3);
        expect(keysOf(storage)).toEqual(['other']);
    });

    it('survives two browser tabs migrating at once', async () => {
        const storage = oldProfile();
        const [first, second] = await Promise.all([openTab({ storage }), openTab({ storage })]);
        expect([first.getProblem(), second.getProblem()]).toEqual([null, null]);
        expect(textsOf(first)).toEqual(textsOf(second));
        expect(first.store.getState().files.size).toBe(3);
        expect(keysOf(storage)).toEqual(['other']);
    });

    it('keeps edits that an old version of the app writes during the migration', async () => {
        const storage = oldProfile();
        const db = new WorkspaceDb();
        const saveFiles = db.saveFiles.bind(db);
        vi.spyOn(db, 'saveFiles').mockImplementation(changes => {
            storage.setItem('schemavisu_editedContent', JSON.stringify({ [A]: '"later"' }));
            return saveFiles(changes);
        });
        await openTab({ storage, db });
        expect(Object.values(textsOf(await openTab({ storage })))).toContain('"later"');
    });
});
