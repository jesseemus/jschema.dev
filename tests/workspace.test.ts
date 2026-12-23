import { IDBObjectStore } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFiles } from '../src/workspace/fileStore';
import { Workspace } from '../src/workspace/workspace';
import { WorkspaceDb } from '../src/workspace/workspaceDb';
import { A, B, EXAMPLES, fakeStorage, openTab, textsOf, useEmptyBrowser } from './helpers';

const BIG = '{"maximum": 9223372036854775807}';

beforeEach(() => {
    useEmptyBrowser();
    vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('saving and restoring', () => {
    it('shows the examples first, without counting them as user content', async () => {
        const tab = await openTab();
        expect(textsOf(tab)).toEqual({ [A]: EXAMPLES[1].content, [B]: EXAMPLES[0].content });
        expect(tab.hasUserContent()).toBe(false);
        expect((await new WorkspaceDb().load()).files).toBeNull();
    });

    it('restores the exact texts, their order and the open tabs', async () => {
        const tab = await openTab();
        tab.store.add([{ path: 'z.json', content: BIG }, { path: 'c.json', content: '{}' }]);
        tab.store.write(A, '{"title": "wip"');
        tab.store.remove(B);
        tab.store.openTab('z.json');
        tab.store.openTab(A);
        await tab.flush();
        expect(tab.hasUnsavedChanges()).toBe(false);

        const reloaded = await openTab();
        expect(Object.entries(textsOf(reloaded))).toEqual([[A, '{"title": "wip"'], ['z.json', BIG], ['c.json', '{}']]);
        expect(reloaded.store.getState().schemas.get(A)).toEqual({ title: 'Example A' });
        expect(reloaded.store.getState()).toMatchObject({ openTabs: ['z.json', A], activeFile: A });
        expect(reloaded.hasUserContent()).toBe(true);
    });

    it('saves edits made while another save is running, in order', async () => {
        const tab = await openTab();
        for (let i = 0; i < 50; i++) {
            tab.store.write(A, String(i));
            if (i % 7 === 0) await new Promise(resolve => setTimeout(resolve));
        }
        await tab.flush();
        expect(textsOf(await openTab())[A]).toBe('49');
    });

    it('stays cleared', async () => {
        const tab = await openTab();
        tab.store.replaceAll(new Map());
        await tab.flush();
        expect(textsOf(await openTab())).toEqual({});
    });

    it('goes back to the examples', async () => {
        const tab = await openTab();
        tab.store.replaceAll(createFiles([{ path: 'mine.json', content: '1' }]));
        await tab.flush();
        expect(await tab.resetToExamples()).toBe(true);
        await tab.flush();
        expect(tab.hasUserContent()).toBe(false);
        expect(Object.keys(textsOf(await openTab()))).toEqual([B, A]);
        expect((await new WorkspaceDb().load()).files).toBeNull();
    });

    it('keeps the files if the examples can not be loaded', async () => {
        const tab = await openTab({ loadExamples: async () => ({ files: [EXAMPLES[0]], complete: false }) });
        tab.store.write(B, '1');
        expect(await tab.resetToExamples()).toBe(false);
        expect(textsOf(tab)).toEqual({ [B]: '1' });
    });
});

describe('two browser tabs', () => {
    it('stops saving instead of overwriting the other tab', async () => {
        const first = await openTab();
        const second = await openTab();
        first.store.write(A, '"first"');
        await first.flush();
        second.store.write(B, '"second"');
        await second.flush();

        expect(first.getProblem()).toBeNull();
        expect(second.getProblem()).toBe('conflict');
        expect(second.hasUnsavedChanges()).toBe(true);
        expect(textsOf(second)[B]).toBe('"second"');
        expect(textsOf(await openTab())).toMatchObject({ [A]: '"first"', [B]: EXAMPLES[0].content });
    });

    it('can continue with the saved version', async () => {
        const [first, second] = [await openTab(), await openTab()];
        first.store.write(A, '"first"');
        await first.flush();
        second.store.write(B, '"second"');
        await second.flush();
        await second.loadSaved();
        expect(second.getProblem()).toBeNull();
        expect(textsOf(second)).toMatchObject({ [A]: '"first"', [B]: EXAMPLES[0].content });

        second.store.write(B, '"again"');
        await second.flush();
        expect(textsOf(await openTab())).toEqual({ [A]: '"first"', [B]: '"again"' });
    });

    it('can replace the saved version, which the first tab then notices', async () => {
        const [first, second] = [await openTab(), await openTab()];
        first.store.add([{ path: 'first.json', content: '1' }]);
        await first.flush();
        second.store.write(B, '"second"');
        await second.flush();
        await second.overwriteSaved();
        expect(second.getProblem()).toBeNull();
        expect(textsOf(await openTab())).toEqual({ [A]: EXAMPLES[1].content, [B]: '"second"' });

        first.store.write('first.json', '2');
        await first.flush();
        expect(first.getProblem()).toBe('conflict');
    });

    it('notices a reset and a clear in the other tab', async () => {
        const [first, second] = [await openTab(), await openTab()];
        first.store.write(A, '1');
        await first.flush();
        await first.resetToExamples();
        await first.flush();
        second.store.write(A, '2');
        await second.flush();
        expect(second.getProblem()).toBe('conflict');
    });

    it('does not mind which tabs are open', async () => {
        const [first, second] = [await openTab(), await openTab()];
        first.store.openTab(A);
        await first.flush();
        second.store.openTab(B);
        await second.flush();
        expect(second.getProblem()).toBeNull();
    });
});

describe('when saving is not possible', () => {
    it('works in memory without storage', async () => {
        vi.stubGlobal('indexedDB', undefined);
        const tab = await openTab();
        expect(tab.getProblem()).toBe('unavailable');
        expect(tab.hasUnsavedChanges()).toBe(false);
        tab.store.write(A, '1');
        expect(textsOf(tab)[A]).toBe('1');
        expect(tab.hasUnsavedChanges()).toBe(true);
        vi.unstubAllGlobals();
    });

    it('never writes over a workspace that could not be read', async () => {
        const db = new WorkspaceDb();
        vi.spyOn(db, 'load').mockRejectedValue(new Error('broken'));
        const save = vi.spyOn(db, 'saveFiles');
        const tab = await openTab({ db });
        tab.store.write(A, '1');
        await tab.flush();
        expect(save).not.toHaveBeenCalled();
    });

    it('reports a full storage, keeps the edits and saves them later', async () => {
        const db = new WorkspaceDb();
        const save = vi.spyOn(db, 'saveFiles').mockRejectedValue(new DOMException('full', 'QuotaExceededError'));
        const tab = await openTab({ db });
        tab.store.write(A, '1');
        await tab.flush();
        expect(tab.getProblem()).toBe('full');
        expect(tab.hasUnsavedChanges()).toBe(true);

        save.mockRestore();
        tab.store.write(B, '2');
        await tab.flush();
        expect(tab.getProblem()).toBeNull();
        expect(textsOf(await openTab())).toEqual({ [A]: '1', [B]: '2' });
    });

    it('saves all changes or none', async () => {
        const tab = await openTab();
        tab.store.write(A, '1');
        await tab.flush();
        // The transaction breaks off after the old files are deleted and before the new one is there
        const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(function (this: IDBObjectStore) {
            this.transaction.abort();
            return {} as IDBRequest;
        });
        tab.store.replaceAll(createFiles([{ path: 'new.json', content: '{}' }]));
        await tab.flush();
        put.mockRestore();
        expect(tab.getProblem()).toBe('failed');
        expect(Object.keys(textsOf(await openTab()))).toEqual([B, A]);
    });
});

describe('a workspace from a link', () => {
    it('leaves the saved workspace and the old edits alone', async () => {
        const mine = await openTab();
        mine.store.write(A, '"mine"');
        await mine.flush();

        const storage = fakeStorage({ schemavisu_editedContent: '{"x.json":"1"}' });
        const readLegacyData = vi.fn();
        const linked = new Workspace({ readLegacyData });
        await linked.start(async () => [{ path: 'linked.json', content: BIG }]);
        expect(textsOf(linked)).toEqual({ 'linked.json': BIG });
        expect(linked.hasUnsavedChanges()).toBe(false);
        linked.store.write('linked.json', '1');
        await linked.flush();
        expect(linked.getProblem()).toBe('temporary');
        expect(linked.hasUnsavedChanges()).toBe(true);
        expect(readLegacyData).not.toHaveBeenCalled();
        expect(storage.length).toBe(1);
        expect(textsOf(await openTab())[A]).toBe('"mine"');
    });
});

it('lets changes wait until the files are loaded', async () => {
    const tab = new Workspace({
        loadExamples: async () => {
            await new Promise(resolve => setTimeout(resolve, 20));
            return { files: EXAMPLES, complete: true };
        },
        readLegacyData: () => null,
    });
    const dropped = tab.ready.then(() => tab.store.add([{ path: 'mine.json', content: '{}' }]));
    await Promise.all([tab.start(), dropped]);
    expect(Object.keys(textsOf(tab))).toEqual([B, A, 'mine.json']);
    await tab.flush();
    expect(textsOf(await openTab())).toHaveProperty(['mine.json']);
});
