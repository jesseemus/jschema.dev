import JSZip from 'jszip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { confirmExport, createZip, parseJsonFiles, readJsonFiles, readZipJsonFiles } from '../src/utils/fileImport';
import { fetchAllSchemas, fetchSchemaText } from '../src/utils/schemaLoader';
import { createFiles, FileStore } from '../src/workspace/fileStore';

const EXACT = '{ "maximum": 9223372036854775807,\r\n\t"multipleOf": 1.0, "title": "\\u00e4\u00e4" }\n';

const zipFile = async (zip: JSZip) => new File([await zip.generateAsync({ type: 'arraybuffer' })], 'a.zip');

afterEach(() => vi.unstubAllGlobals());

describe('import and export', () => {
    it('keeps every character from import to export', async () => {
        const zip = new JSZip().file('v1/big.json', EXACT).file('readme.txt', 'x').file('__MACOSX/._big.json', '\0');
        const store = new FileStore();
        store.replaceAll(createFiles(parseJsonFiles(await readZipJsonFiles(await zipFile(zip))).parsed));
        store.add(await readJsonFiles([new File([EXACT], 'dropped.json'), new File(['x'], 'x.txt')], 'v2'));
        expect(store.getState().paths).toEqual(['v1/big.json', 'v2/dropped.json']);

        const exported = await JSZip.loadAsync(await createZip(store.getState().files).generateAsync({ type: 'uint8array' }));
        expect(await exported.file('v1/big.json')?.async('string')).toBe(EXACT);
        expect(await exported.file('v2/dropped.json')?.async('string')).toBe(EXACT);
    });

    it('exports the current text of an invalid file', async () => {
        const store = new FileStore();
        store.replaceAll(createFiles([{ path: 'a.json', content: '{}' }]));
        store.write('a.json', '{"wip');
        expect(await createZip(store.getState().files).file('a.json')?.async('string')).toBe('{"wip');
    });

    it('names the invalid files before the export', () => {
        const confirm = vi.fn(() => false);
        vi.stubGlobal('confirm', confirm);
        expect(confirmExport([])).toBe(true);
        expect(confirm).not.toHaveBeenCalled();
        expect(confirmExport(['v1/bad.json'])).toBe(false);
        expect(confirm).toHaveBeenCalledWith(expect.stringContaining('v1/bad.json'));
    });

    it('reports files that are not valid JSON', () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const { parsed, failed } = parseJsonFiles([{ path: 'a', content: '{' }, { path: 'b', content: '1' }]);
        expect(parsed.map(file => file.path)).toEqual(['b']);
        expect(failed).toEqual(['a']);
    });
});

describe('loading by URL', () => {
    it('keeps the exact text and skips files that fail', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.stubGlobal('fetch', async (url: string) =>
            url === '/ok' ? new Response(EXACT) : new Response(url === '/html' ? '<html>' : '{}', { status: url === '/html' ? 200 : 404 }));
        expect(await fetchSchemaText('/ok')).toBe(EXACT);
        await expect(fetchSchemaText('/missing')).rejects.toThrow('404');
        const list = ['/ok', '/html', '/missing'].map(url => ({ name: `${url}.json`, url, lastModified: '' }));
        expect(await fetchAllSchemas(list)).toEqual([{ path: '/ok.json', content: EXACT }]);
    });
});
