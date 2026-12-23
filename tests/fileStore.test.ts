import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFiles, FileStore } from '../src/workspace/fileStore';

const BIG = '{"maximum": 9223372036854775807}';
let store: FileStore;
const text = (path: string) => store.getState().files.get(path)?.text;

beforeEach(() => {
    store = new FileStore();
    store.replaceAll(createFiles([
        { path: 'a/one.schema.json', content: '{"title":"One"}' },
        { path: 'a/two.json', content: BIG },
        { path: 'three.json', content: '{}' },
    ]));
});

describe('content', () => {
    it('keeps the exact text and derives the value', () => {
        store.write('three.json', ' { "x" : 1.0 }\r\n');
        expect(text('three.json')).toBe(' { "x" : 1.0 }\r\n');
        expect(store.getState().schemas.get('three.json')).toEqual({ x: 1 });
        expect(text('a/two.json')).toBe(BIG);
    });

    it('keeps an invalid text and the last valid value', () => {
        const { schemas } = store.getState();
        store.write('a/one.schema.json', '{"title":');
        const file = store.getState().files.get('a/one.schema.json');
        expect(file).toMatchObject({ text: '{"title":', value: { title: 'One' }, validText: '{"title":"One"}' });
        expect(file?.error).toBeTruthy();
        expect(store.getState().schemas).toBe(schemas);

        store.write('a/one.schema.json', '');
        expect(store.getState().schemas.get('a/one.schema.json')).toEqual({ title: 'One' });
    });

    it('has the edits of all files at once, without any delay', () => {
        store.write('a/one.schema.json', '1');
        store.write('a/two.json', '2');
        expect([...store.getState().schemas.values()]).toEqual([1, 2, {}]);
    });

    it('does not bring back a deleted file with a late edit', () => {
        store.remove('three.json');
        store.write('three.json', '1');
        expect(text('three.json')).toBeUndefined();
    });

    it('notifies only about changes', () => {
        const listener = vi.fn();
        store.subscribe(listener);
        store.write('three.json', '{}');
        expect(listener).not.toHaveBeenCalled();
        store.write('three.json', '[]');
        expect(listener).toHaveBeenCalledOnce();
    });

    it('keeps the identity of paths while only texts change', () => {
        const { paths } = store.getState();
        store.write('three.json', '[]');
        expect(store.getState().paths).toBe(paths);
    });
});

describe('file operations use the current text', () => {
    beforeEach(() => store.write('a/one.schema.json', '{"unfinished"'));

    it('copies it, under a free name', () => {
        store.copy('a/one.schema.json');
        store.copy('a/one.schema.json');
        expect(text('a/one-copy.schema.json')).toBe('{"unfinished"');
        expect(text('a/one-copy-1.schema.json')).toBe('{"unfinished"');
    });

    it('moves it, with its tab and the single view', () => {
        store.openTab('a/one.schema.json');
        store.focus('a/one.schema.json');
        store.move('a/one.schema.json', 'b/one.schema.json');
        expect(text('b/one.schema.json')).toBe('{"unfinished"');
        expect(text('a/one.schema.json')).toBeUndefined();
        expect(store.getState()).toMatchObject({
            openTabs: ['b/one.schema.json'], activeFile: 'b/one.schema.json', focusedFile: 'b/one.schema.json',
        });
    });

    it('replaces the target of a move', () => {
        store.openTab('three.json');
        store.openTab('a/one.schema.json');
        store.move('a/one.schema.json', 'three.json');
        expect(text('three.json')).toBe('{"unfinished"');
        expect(store.getState().openTabs).toEqual(['three.json']);
    });

    it('adds and replaces files', () => {
        store.add([{ path: 'three.json', content: '3' }, { path: 'new.json', content: BIG }]);
        expect(text('three.json')).toBe('3');
        expect(text('new.json')).toBe(BIG);
        expect(text('a/one.schema.json')).toBe('{"unfinished"');
    });

    it('removes a file or a folder, but not what only starts with the same name', () => {
        store.add([{ path: 'ab.json', content: '1' }]);
        store.openTab('a/two.json');
        store.focus('a/two.json');
        store.remove('a');
        expect(store.getState()).toMatchObject({
            paths: ['three.json', 'ab.json'], openTabs: [], activeFile: null, focusedFile: null,
        });
    });
});

describe('tabs', () => {
    it('keeps the text when a tab is closed', () => {
        store.openTab('a/one.schema.json');
        store.openTab('a/two.json');
        store.openTab('three.json');
        store.write('a/two.json', '{"wip');
        store.openTab('a/two.json');
        store.closeTab('a/two.json');
        expect(text('a/two.json')).toBe('{"wip');
        expect(store.getState()).toMatchObject({ openTabs: ['a/one.schema.json', 'three.json'], activeFile: 'three.json' });
        store.closeTab('three.json');
        expect(store.getState().activeFile).toBe('a/one.schema.json');
        store.closeTab('a/one.schema.json');
        expect(store.getState().activeFile).toBeNull();
    });

    it('drops tabs of files that do not exist', () => {
        store.replaceAll(store.getState().files, { openTabs: ['gone.json', 'three.json'], activeFile: 'gone.json' });
        expect(store.getState()).toMatchObject({ openTabs: ['three.json'], activeFile: 'three.json' });
    });
});
