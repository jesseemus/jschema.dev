import JSZip from 'jszip';

export interface ImportedFile {
    path: string;
    content: string;
}

const stripBom = (text: string): string => text.replace(/^\uFEFF/, '');

// An unreadable file is returned as empty content, which is then reported as invalid JSON
const readText = async (read: () => Promise<string>, path: string): Promise<string> => {
    try {
        return stripBom(await read());
    } catch (e) {
        console.error(`Failed to read ${path}:`, e);
        return '';
    }
};

// Read all .json files among the given files, placing them in the given folder ('' for the root)
export const readJsonFiles = (files: File[], folder: string = ''): Promise<ImportedFile[]> =>
    Promise.all(
        files
            .filter(file => file.name.endsWith('.json'))
            .map(async file => ({
                path: folder ? `${folder}/${file.name}` : file.name,
                content: await readText(() => file.text(), file.name),
            }))
    );

export const readZipJsonFiles = async (file: File): Promise<ImportedFile[]> => {
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    // macOS adds a binary "__MACOSX/._name.json" entry next to every file
    const entries = zip.filter((path, entry) => !entry.dir && path.endsWith('.json') && !path.startsWith('__MACOSX/'));
    return Promise.all(
        entries.map(async entry => ({
            path: entry.name,
            content: await readText(() => entry.async('string'), entry.name),
        }))
    );
};

// Parse the files, and list the ones that are not valid JSON
export const parseJsonFiles = (files: ImportedFile[]) => {
    const parsed: (ImportedFile & { schema: unknown })[] = [];
    const failed: string[] = [];
    files.forEach(file => {
        try {
            parsed.push({ ...file, schema: JSON.parse(file.content) });
        } catch (e) {
            console.error(`Failed to parse ${file.path}:`, e);
            failed.push(file.path);
        }
    });
    return { parsed, failed };
};

// All files with their exact text
export const createZip = (files: ReadonlyMap<string, { text: string }>): JSZip => {
    const zip = new JSZip();
    files.forEach(({ text }, path) => zip.file(path, text));
    return zip;
};

const MAX_LISTED_FILES = 10;

const listPaths = (paths: string[]): string => {
    const lines = paths.slice(0, MAX_LISTED_FILES).map(path => `- ${path}`);
    if (paths.length > MAX_LISTED_FILES) lines.push(`...and ${paths.length - MAX_LISTED_FILES} more`);
    return lines.join('\n');
};

export const alertFailedFiles = (paths: string[]): void => {
    if (paths.length === 1) {
        alert(`Failed to parse JSON file: ${paths[0]}. Make sure it's valid JSON.`);
    } else if (paths.length > 1) {
        alert(`Failed to parse ${paths.length} JSON files. Make sure they are valid JSON:\n${listPaths(paths)}`);
    }
};

export const confirmReplace = (paths: string[]): boolean => {
    if (paths.length === 0) return true;
    if (paths.length === 1) return confirm(`"${paths[0]}" already exists. Replace it?`);
    return confirm(`${paths.length} files already exist. Replace them?\n${listPaths(paths)}`);
};

export const confirmExport = (invalidPaths: string[]): boolean =>
    invalidPaths.length === 0 ||
    confirm(`These files are not valid JSON. They are exported as they are:\n${listPaths(invalidPaths)}\n\nExport anyway?`);

export const confirmReplaceAll = (fileCount: number): boolean =>
    confirm(`This replaces all the schemas you have now (${fileCount}), including your changes. This cannot be undone. Continue?`);
