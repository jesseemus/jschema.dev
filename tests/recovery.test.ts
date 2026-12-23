import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { A, B, EXAMPLES, openTab, textsOf, useEmptyBrowser } from './helpers';

const [EXAMPLE_B, EXAMPLE_A] = EXAMPLES.map(example => example.content);

beforeEach(() => {
    useEmptyBrowser();
    vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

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
