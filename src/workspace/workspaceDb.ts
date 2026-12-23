// The saved workspace in IndexedDB: one record per file, and one record that says what the workspace consists of.
import type { Files, OpenFiles, WorkspaceFile } from './fileStore';
import { parseFile } from './fileStore';

const DB_NAME = 'jschema-workspace';
const FILES = 'files';
const META = 'meta';
const OPEN_TIMEOUT_MS = 5000;

interface FileRecord {
    path: string;
    text: string;
    // Last valid text, only if the current one is invalid
    validText?: string | null;
}

interface WorkspaceRecord {
    // Random, and different after every save. A counter would start again when the site data is cleared.
    revision: string;
    // null: the unchanged examples, which are not stored
    paths: string[] | null;
    missingExamples: string[];
}

export interface SavedWorkspace {
    // null if nothing is saved
    revision: string | null;
    // null for the unchanged examples
    files: Files | null;
    // Examples that could not be loaded when the files were saved
    missingExamples: string[];
    // Files that should be there, but have no content
    lostFiles: string[];
    open: OpenFiles;
    // Edits from localStorage that the files already contain
    mergedEdits: string | null;
}

export interface FileChanges {
    // What the changes are based on, or "any" to replace whatever is stored
    baseRevision: string | null | 'any';
    // Complete new content, null for the unchanged examples
    files: Files | null;
    // What the database contains at baseRevision
    stored: Files;
    missingExamples: readonly string[];
    mergedEdits: string | null;
}

// The saved workspace was changed by another browser tab
export class ConflictError extends Error {}

const createRevision = (): string =>
    Array.from(crypto.getRandomValues(new Uint32Array(4)), part => part.toString(16)).join('-');

const toRecord = (path: string, file: WorkspaceFile): FileRecord =>
    file.error === null ? { path, text: file.text } : { path, text: file.text, validText: file.validText };

const fromRecord = ({ text, validText }: FileRecord): WorkspaceFile =>
    parseFile(text, typeof validText === 'string' ? parseFile(validText) : undefined);

const asOpenFiles = (value: Partial<OpenFiles> | undefined): OpenFiles => ({
    openTabs: value?.openTabs ?? [],
    activeFile: value?.activeFile ?? null,
});

const openDatabase = (): Promise<IDBDatabase> =>
    new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 1);
        let timedOut = false;
        const timer = setTimeout(() => {
            timedOut = true;
            reject(new Error('IndexedDB does not respond'));
        }, OPEN_TIMEOUT_MS);
        request.onupgradeneeded = () => {
            request.result.createObjectStore(FILES, { keyPath: 'path' });
            request.result.createObjectStore(META);
        };
        request.onsuccess = () => {
            clearTimeout(timer);
            if (timedOut) request.result.close();
            else resolve(request.result);
        };
        request.onerror = () => {
            clearTimeout(timer);
            reject(request.error ?? new Error('IndexedDB is not available'));
        };
    });

export class WorkspaceDb {
    #connection: Promise<IDBDatabase> | null = null;

    async load(): Promise<SavedWorkspace> {
        let workspace: WorkspaceRecord | undefined;
        let open: Partial<OpenFiles> | undefined;
        let mergedEdits: string | undefined;
        let records: FileRecord[] = [];
        await this.#transaction('readonly', tx => {
            const meta = tx.objectStore(META);
            meta.get('workspace').onsuccess = e => { workspace = (e.target as IDBRequest).result; };
            meta.get('open').onsuccess = e => { open = (e.target as IDBRequest).result; };
            meta.get('mergedEdits').onsuccess = e => { mergedEdits = (e.target as IDBRequest).result; };
            tx.objectStore(FILES).getAll().onsuccess = e => { records = (e.target as IDBRequest).result; };
        });
        const { revision = null, paths = null, missingExamples = [] } = workspace ?? {};
        // "paths" gives the order, the records themselves come sorted by path
        const byPath = new Map(records.map(record => [record.path, record]));
        const lostFiles: string[] = [];
        const files = paths && new Map(paths.flatMap(path => {
            const record = byPath.get(path);
            if (!record) lostFiles.push(path);
            return record ? [[path, fromRecord(record)] as const] : [];
        }));
        return {
            revision, files, missingExamples, lostFiles, open: asOpenFiles(open), mergedEdits: mergedEdits ?? null,
        };
    }

    // Save the files, all of the changes or none, and return the new revision
    async saveFiles(changes: FileChanges): Promise<string> {
        const { baseRevision, files, stored, missingExamples, mergedEdits } = changes;
        const isReplacing = baseRevision === 'any';
        const revision = createRevision();
        let conflict = false;
        const write = (tx: IDBTransaction) => {
            const store = tx.objectStore(FILES);
            if (isReplacing) store.clear();
            const before: Files = isReplacing ? new Map() : stored;
            const after: Files = files ?? new Map();
            before.forEach((_, path) => {
                if (!after.has(path)) store.delete(path);
            });
            after.forEach((file, path) => {
                if (before.get(path) !== file) store.put(toRecord(path, file));
            });
            const workspace: WorkspaceRecord = {
                revision, paths: files && [...files.keys()], missingExamples: [...missingExamples],
            };
            const meta = tx.objectStore(META);
            meta.put(workspace, 'workspace');
            if (mergedEdits === null) meta.delete('mergedEdits');
            else meta.put(mergedEdits, 'mergedEdits');
        };
        try {
            await this.#transaction('readwrite', tx => {
                tx.objectStore(META).get('workspace').onsuccess = e => {
                    const current = (e.target as IDBRequest<WorkspaceRecord | undefined>).result?.revision ?? null;
                    conflict = !isReplacing && current !== baseRevision;
                    if (conflict) tx.abort();
                    else write(tx);
                };
            });
        } catch (e) {
            throw conflict ? new ConflictError('The saved workspace was changed by another tab') : e;
        }
        return revision;
    }

    // Which tabs are open is not worth a conflict: the last one wins
    saveOpenFiles({ openTabs, activeFile }: OpenFiles): Promise<void> {
        return this.#transaction('readwrite', tx => {
            tx.objectStore(META).put({ openTabs: [...openTabs], activeFile }, 'open');
        });
    }

    async #transaction(mode: IDBTransactionMode, run: (tx: IDBTransaction) => void): Promise<void> {
        const db = await this.#connect();
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction([FILES, META], mode);
            tx.oncomplete = () => resolve();
            tx.onabort = () => reject(tx.error ?? new Error('The transaction was aborted'));
            run(tx);
        });
    }

    #connect(): Promise<IDBDatabase> {
        this.#connection ??= openDatabase().then(
            db => {
                // Closed by the browser, for example when site data is cleared: open it again on next use
                db.onclose = () => { this.#connection = null; };
                db.onversionchange = () => {
                    db.close();
                    this.#connection = null;
                };
                return db;
            },
            e => {
                this.#connection = null;
                throw e;
            }
        );
        return this.#connection;
    }
}
