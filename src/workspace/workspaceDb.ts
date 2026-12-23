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
    // Incremented by every change of the files, in any browser tab
    revision: number;
    // null: the unchanged examples, which are not stored
    paths: string[] | null;
}

export interface SavedWorkspace {
    revision: number;
    files: Files | null;
    open: OpenFiles;
}

export interface FileChanges {
    // Revision the changes are based on, null to replace whatever is stored
    baseRevision: number | null;
    // Complete new content, null for the unchanged examples
    files: Files | null;
    // What the database contains at baseRevision
    stored: Files;
}

// The saved workspace was changed by another browser tab
export class ConflictError extends Error {}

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
        let records: FileRecord[] = [];
        await this.#transaction('readonly', tx => {
            const meta = tx.objectStore(META);
            meta.get('workspace').onsuccess = e => { workspace = (e.target as IDBRequest).result; };
            meta.get('open').onsuccess = e => { open = (e.target as IDBRequest).result; };
            tx.objectStore(FILES).getAll().onsuccess = e => { records = (e.target as IDBRequest).result; };
        });
        if (!workspace) return { revision: 0, files: null, open: asOpenFiles(open) };

        const { revision, paths } = workspace;
        // "paths" gives the order, the records themselves come sorted by path
        const byPath = new Map(records.map(record => [record.path, record]));
        const files = paths && new Map(paths.flatMap(path => {
            const record = byPath.get(path);
            return record ? [[path, fromRecord(record)] as const] : [];
        }));
        return { revision, files, open: asOpenFiles(open) };
    }

    // Save the files, all of the changes or none, and return the new revision
    async saveFiles({ baseRevision, files, stored }: FileChanges): Promise<number> {
        let revision = 0;
        let conflict = false;
        const write = (tx: IDBTransaction) => {
            const store = tx.objectStore(FILES);
            if (baseRevision === null) store.clear();
            const before: Files = baseRevision === null ? new Map() : stored;
            const after: Files = files ?? new Map();
            before.forEach((_, path) => {
                if (!after.has(path)) store.delete(path);
            });
            after.forEach((file, path) => {
                if (before.get(path) !== file) store.put(toRecord(path, file));
            });
            const workspace: WorkspaceRecord = { revision, paths: files && [...files.keys()] };
            tx.objectStore(META).put(workspace, 'workspace');
        };
        try {
            await this.#transaction('readwrite', tx => {
                tx.objectStore(META).get('workspace').onsuccess = e => {
                    const current: number = (e.target as IDBRequest<WorkspaceRecord | undefined>).result?.revision ?? 0;
                    conflict = baseRevision !== null && current !== baseRevision;
                    revision = current + 1;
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
