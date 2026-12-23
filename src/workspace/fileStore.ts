// The only place that holds file content. A file is its exact text; everything else is derived from it.
import type { ImportedFile } from '../utils/fileImport';

export interface WorkspaceFile {
    readonly text: string;
    // Parsed content of the last valid text, undefined if the file has never been valid JSON
    readonly value: unknown;
    readonly validText: string | null;
    // Why the current text is not valid JSON
    readonly error: string | null;
}

export type Files = ReadonlyMap<string, WorkspaceFile>;

export interface OpenFiles {
    readonly openTabs: readonly string[];
    readonly activeFile: string | null;
}

export interface WorkspaceState extends OpenFiles {
    readonly files: Files;
    // Derived from files. They keep their identity while their content stays the same.
    readonly paths: readonly string[];
    readonly schemas: ReadonlyMap<string, unknown>;
    // File shown alone, null when all files are shown
    readonly focusedFile: string | null;
    // Examples that could not be loaded yet and still belong to the files
    readonly missingExamples: readonly string[];
}

// An invalid text keeps the value of the previous version
export const parseFile = (text: string, previous?: WorkspaceFile): WorkspaceFile => {
    try {
        return { text, value: JSON.parse(text), validText: text, error: null };
    } catch (e) {
        return {
            text,
            value: previous?.value,
            validText: previous?.validText ?? null,
            error: e instanceof Error ? e.message : String(e),
        };
    }
};

export const createFiles = (files: Iterable<ImportedFile>): Files =>
    new Map(Array.from(files, ({ path, content }) => [path, parseFile(content)]));

// First free "name-suffix.schema.json", "name-suffix-1.schema.json", ... next to the given file
export const freePath = (path: string, suffix: string, files: Files): string => {
    const dir = path.slice(0, path.lastIndexOf('/') + 1);
    const baseName = path.slice(dir.length).replace(/(\.schema)?\.json$/, '');
    let candidate = `${dir}${baseName}-${suffix}.schema.json`;
    for (let counter = 1; files.has(candidate); counter++) {
        candidate = `${dir}${baseName}-${suffix}-${counter}.schema.json`;
    }
    return candidate;
};

export const sameItems = <T>(a: readonly T[], b: readonly T[]): boolean =>
    a.length === b.length && a.every((item, i) => Object.is(item, b[i]));

export const NOTHING_OPEN: OpenFiles = { openTabs: [], activeFile: null };

const EMPTY: WorkspaceState = {
    ...NOTHING_OPEN,
    files: new Map(),
    paths: [],
    schemas: new Map(),
    focusedFile: null,
    missingExamples: [],
};

export class FileStore {
    #state = EMPTY;
    readonly #listeners = new Set<() => void>();

    readonly getState = (): WorkspaceState => this.#state;

    readonly subscribe = (listener: () => void): (() => void) => {
        this.#listeners.add(listener);
        return () => this.#listeners.delete(listener);
    };

    replaceAll(files: Files, open: OpenFiles = NOTHING_OPEN, missingExamples: readonly string[] = []): void {
        this.#update({ files, ...open, focusedFile: null, missingExamples });
    }

    // Change the text of an existing file. A deleted file is not brought back by a late edit.
    write(path: string, text: string): void {
        const file = this.#state.files.get(path);
        if (!file || file.text === text) return;
        this.#update({ files: new Map(this.#state.files).set(path, parseFile(text, file)) });
    }

    // Add files, replacing the ones that have the same path
    add(added: Iterable<ImportedFile>): void {
        const newFiles = createFiles(added);
        if (newFiles.size > 0) this.#update({ files: new Map([...this.#state.files, ...newFiles]) });
    }

    // Replaces the file at newPath, if there is one
    move(oldPath: string, newPath: string): void {
        const file = this.#state.files.get(oldPath);
        if (!file || oldPath === newPath) return;
        const files = new Map(this.#state.files);
        files.delete(oldPath);
        files.set(newPath, file);
        const rename = (path: string | null) => (path === oldPath ? newPath : path);
        this.#update({
            files,
            openTabs: [...new Set(this.#state.openTabs.map(tab => (tab === oldPath ? newPath : tab)))],
            activeFile: rename(this.#state.activeFile),
            focusedFile: rename(this.#state.focusedFile),
        });
    }

    copy(path: string): void {
        const file = this.#state.files.get(path);
        if (!file) return;
        this.#update({ files: new Map(this.#state.files).set(freePath(path, 'copy', this.#state.files), file) });
    }

    // Remove a file, or a folder with everything in it
    remove(path: string): void {
        const { files, missingExamples } = this.#state;
        const isRemoved = files.has(path)
            ? (key: string) => key === path
            : (key: string) => key.startsWith(`${path}/`);
        const kept = [...files].filter(([key]) => !isRemoved(key));
        if (kept.length === files.size) return;
        this.#update({
            files: new Map(kept),
            missingExamples: missingExamples.filter(key => !isRemoved(key)),
        });
    }

    openTab(path: string): void {
        if (this.#state.files.has(path)) this.#update({ activeFile: path });
    }

    // Closing a tab only changes what is shown, the file keeps its text
    closeTab(path: string): void {
        const { openTabs, activeFile } = this.#state;
        const remaining = openTabs.filter(tab => tab !== path);
        const next = remaining[Math.min(openTabs.indexOf(path), remaining.length - 1)] ?? null;
        this.#update({ openTabs: remaining, activeFile: activeFile === path ? next : activeFile });
    }

    focus(path: string | null): void {
        this.#update({ focusedFile: path });
    }

    #update(change: Partial<WorkspaceState>): void {
        const previous = this.#state;
        const next = { ...previous, ...change };
        const { files } = next;

        if (files !== previous.files) {
            const paths = [...files.keys()];
            const values = Array.from(files.values(), file => file.value);
            const samePaths = sameItems(paths, previous.paths);
            if (!samePaths) next.paths = paths;
            if (!samePaths || !sameItems(values, [...previous.schemas.values()])) {
                next.schemas = new Map(paths.map((path, i) => [path, values[i]]));
            }
        }

        if (next.missingExamples.some(path => files.has(path))) {
            next.missingExamples = next.missingExamples.filter(path => !files.has(path));
        }

        const openTabs = next.openTabs.filter(tab => files.has(tab));
        if (next.activeFile === null || !files.has(next.activeFile)) next.activeFile = openTabs[0] ?? null;
        else if (!openTabs.includes(next.activeFile)) openTabs.push(next.activeFile);
        next.openTabs = sameItems(openTabs, previous.openTabs) ? previous.openTabs : openTabs;
        if (next.focusedFile !== null && !files.has(next.focusedFile)) next.focusedFile = null;

        this.#state = next;
        this.#listeners.forEach(listener => listener());
    }
}
