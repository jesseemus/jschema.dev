import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Examples } from '../src/workspace/examples';
import { createFiles } from '../src/workspace/fileStore';
import { WorkspaceDb } from '../src/workspace/workspaceDb';
import { A, B, EXAMPLES, examplesWithout, fakeStorage, keysOf, openTab, textsOf, useEmptyBrowser } from './helpers';

const [EXAMPLE_B, EXAMPLE_A] = EXAMPLES.map(example => example.content);
const editsOf = (edits: Record<string, string>) => fakeStorage({ schemavisu_editedContent: JSON.stringify(edits) });

beforeEach(() => {
    useEmptyBrowser();
    vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

describe('when some examples can not be loaded', () => {
    it('saves the edits and adds the missing examples on a later load', async () => {
        const tab = await openTab({ loadExamples: examplesWithout(A) });
        expect(tab.store.getState().missingExamples).toEqual([A]);
        tab.store.write(B, '"mine"');
        await tab.flush();

        const stillOffline = await openTab({ loadExamples: examplesWithout(A, B) });
        expect(textsOf(stillOffline)).toEqual({ [B]: '"mine"' });
        stillOffline.store.add([{ path: 'new.json', content: '1' }]);
        await stillOffline.flush();

        const expected = { [B]: '"mine"', 'new.json': '1', [A]: EXAMPLE_A };
        const online = await openTab();
        expect(textsOf(online)).toEqual(expected);
        expect(online.store.getState().missingExamples).toEqual([]);

        online.store.remove(A);
        await online.flush();
        expect(textsOf(await openTab())).toEqual({ [B]: '"mine"', 'new.json': '1' });
    });

    it('does not save anything while nothing was edited', async () => {
        await openTab({ loadExamples: examplesWithout(A, B) });
        expect(textsOf(await openTab())).toEqual({ [B]: EXAMPLE_B, [A]: EXAMPLE_A });
    });

    it('does not bring back what the user deleted', async () => {
        const tab = await openTab({ loadExamples: examplesWithout(A) });
        tab.store.remove(B);
        await tab.flush();
        expect(textsOf(await openTab())).toEqual({ [A]: EXAMPLE_A });
    });

    it.each([
        ['the folder is deleted', (tab: Awaited<ReturnType<typeof openTab>>) => tab.store.remove('v1')],
        ['everything is cleared', (tab: Awaited<ReturnType<typeof openTab>>) => tab.store.replaceAll(new Map())],
    ])('forgets the missing ones when %s', async (_, change) => {
        const tab = await openTab({ loadExamples: examplesWithout(A) });
        change(tab);
        await tab.flush();
        expect(textsOf(await openTab())).toEqual({});
    });

    it('forgets the missing ones when other files replace the workspace', async () => {
        const tab = await openTab({ loadExamples: examplesWithout(A) });
        tab.store.replaceAll(createFiles([{ path: 'zip.json', content: '1' }]));
        await tab.flush();
        expect(textsOf(await openTab())).toEqual({ 'zip.json': '1' });
    });

    it('does not replace a file of the user at the path of a missing example', async () => {
        const tab = await openTab({ loadExamples: examplesWithout(A) });
        tab.store.add([{ path: A, content: '"mine"' }]);
        tab.store.move(A, 'moved.json');
        await tab.flush();
        expect(textsOf(await openTab())).toEqual({ [B]: EXAMPLE_B, 'moved.json': '"mine"' });
    });

    it('migrates, but keeps the old data until the examples are complete', async () => {
        const storage = editsOf({ [B]: '"old"', 'gone.json': '1' });
        const tab = await openTab({ storage, loadExamples: examplesWithout(A) });
        expect(textsOf(tab)).toEqual({ [B]: '"old"', 'gone.json': '1' });
        expect(keysOf(storage)).toHaveLength(1);
        // Later changes must not be undone by the old data
        tab.store.write(B, '"newer"');
        tab.store.remove('gone.json');
        await tab.flush();
        expect(keysOf(storage)).toHaveLength(1);

        const online = await openTab({ storage });
        expect(textsOf(online)).toEqual({ [B]: '"newer"', [A]: EXAMPLE_A });
        expect(keysOf(storage)).toEqual([]);
        expect(textsOf(await openTab())).toEqual({ [B]: '"newer"', [A]: EXAMPLE_A });
    });

    it('does not show a part of the examples as the saved version', async () => {
        let loadExamples: () => Promise<Examples> = examplesWithout();
        const [first, second] = [await openTab(), await openTab({ loadExamples: () => loadExamples() })];
        first.store.write(A, '1');
        await first.flush();
        await first.resetToExamples();
        await first.flush();
        second.store.write(B, '"second"');
        await second.flush();
        expect(second.getProblem()).toBe('conflict');

        loadExamples = examplesWithout(A);
        expect(await second.loadSaved()).toBe('incomplete');
        expect(second.getProblem()).toBe('conflict');
        expect(textsOf(second)).toEqual({ [B]: '"second"', [A]: EXAMPLE_A });
        loadExamples = examplesWithout();
        expect(await second.loadSaved()).toBe('done');
        expect(textsOf(second)).toEqual({ [B]: EXAMPLE_B, [A]: EXAMPLE_A });
    });
});

describe('when the database is not the one this tab saved to', () => {
    it('notices that it was cleared and filled again', async () => {
        const first = await openTab();
        first.store.add([{ path: 'first.json', content: '1' }]);
        await first.flush();
        // Clearing site data replaces the database, but an open tab keeps its state
        await clearDatabase();
        const second = await openTab();
        second.store.add([{ path: 'second.json', content: '2' }]);
        await second.flush();

        first.store.write(A, '"first"');
        await first.flush();
        expect(first.getProblem()).toBe('conflict');
        expect(textsOf(first)).toMatchObject({ 'first.json': '1', [A]: '"first"' });
        const reloaded = await openTab();
        expect(textsOf(reloaded)).toEqual({ [B]: EXAMPLE_B, [A]: EXAMPLE_A, 'second.json': '2' });

        await first.overwriteSaved();
        expect(textsOf(await openTab())).toEqual(textsOf(first));
    });

    it('notices that it was cleared', async () => {
        const tab = await openTab();
        tab.store.write(A, '1');
        await tab.flush();
        await clearDatabase();
        tab.store.write(A, '2');
        await tab.flush();
        expect(tab.getProblem()).toBe('conflict');
    });

    it('names the files whose content is gone', async () => {
        const tab = await openTab();
        tab.store.write(A, '1');
        await tab.flush();
        await inDatabase(tx => tx.objectStore('files').delete(B));
        const reloaded = await openTab();
        expect(textsOf(reloaded)).toEqual({ [A]: '1' });
        expect(reloaded.lostFiles).toEqual([B]);
    });
});

describe('old edits that could not be migrated yet', () => {
    // Every save of the migration loses against another browser tab
    const openInConflict = async (storage: Storage) => {
        const db = new WorkspaceDb();
        const saveFiles = db.saveFiles.bind(db);
        const other = await openTab();
        let count = 0;
        const save = vi.spyOn(db, 'saveFiles').mockImplementation(async changes => {
            other.store.write(A, String(++count));
            await other.flush();
            return saveFiles(changes);
        });
        const tab = await openTab({ storage, db });
        save.mockRestore();
        expect(tab.getProblem()).toBe('conflict');
        return tab;
    };

    it('are carried over when the saved version is loaded', async () => {
        const storage = editsOf({ 'old.json': '"old"', [A]: '"old a"' });
        const tab = await openInConflict(storage);
        await tab.loadSaved();
        const expected = { [B]: EXAMPLE_B, [A]: '2', 'old.json': '"old"', 'v1/a-recovered.schema.json': '"old a"' };
        expect(textsOf(tab)).toEqual(expected);
        expect(keysOf(storage)).toEqual([]);
        expect(textsOf(await openTab())).toEqual(expected);
    });

    it('stay in localStorage if the saved version can not be stored with them', async () => {
        const storage = editsOf({ 'old.json': '"old"' });
        const tab = await openInConflict(storage);
        vi.spyOn(WorkspaceDb.prototype, 'saveFiles').mockRejectedValueOnce(new DOMException('full', 'QuotaExceededError'));
        await tab.loadSaved();
        expect(keysOf(storage)).toHaveLength(1);
        expect(tab.getProblem()).toBe('full');
        await tab.flush();
        expect(keysOf(storage)).toEqual([]);
        expect(textsOf(await openTab())).toHaveProperty(['old.json'], '"old"');
    });

    it('are saved when this tab replaces the saved version', async () => {
        const storage = editsOf({ 'old.json': '"old"' });
        const tab = await openInConflict(storage);
        await tab.overwriteSaved();
        expect(keysOf(storage)).toEqual([]);
        expect(textsOf(await openTab())).toHaveProperty(['old.json'], '"old"');
    });
});

describe('changes made while other files are loading', () => {
    const slowly = (release: Promise<unknown>) => {
        let isFirst = true;
        return async () => {
            if (!isFirst) await release;
            isFirst = false;
            return examplesWithout()();
        };
    };

    it.each([
        ['a dropped file', 'during.json'],
        ['an edit', A],
    ])('keep the workspace from being reset: %s', async (_, path) => {
        let release = () => {};
        const tab = await openTab({ loadExamples: slowly(new Promise<void>(resolve => { release = resolve; })) });
        const reset = tab.resetToExamples();
        tab.store.add([{ path, content: '"during"' }]);
        release();
        await reset;
        expect(textsOf(tab)[path]).toBe('"during"');
        expect(await reset).toBe('changed');
        await tab.flush();
        expect(textsOf(await openTab())[path]).toBe('"during"');
    });

    it('are not replaced by the saved version', async () => {
        const db = new WorkspaceDb();
        const [first, second] = [await openTab(), await openTab({ db })];
        first.store.write(A, '1');
        await first.flush();
        second.store.write(B, '2');
        await second.flush();
        const loading = second.loadSaved();
        second.store.add([{ path: 'during.json', content: '3' }]);
        await loading;
        expect(textsOf(second)).toHaveProperty(['during.json'], '3');
        expect(await loading).toBe('changed');
        expect(second.getProblem()).toBe('conflict');
    });
});

const inDatabase = async (run: (tx: IDBTransaction) => void): Promise<void> => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('jschema-workspace', 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    await new Promise<void>(resolve => {
        const tx = db.transaction(['files', 'meta'], 'readwrite');
        tx.oncomplete = () => resolve();
        run(tx);
    });
    db.close();
};

const clearDatabase = () => inDatabase(tx => {
    tx.objectStore('files').clear();
    tx.objectStore('meta').clear();
});
