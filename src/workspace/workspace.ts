// The user's files, and keeping them saved. Every change of the store is written to IndexedDB right away, one
// write at a time. While a write runs, further changes are collected into the next one.
import type { ImportedFile } from '../utils/fileImport';
import { loadExamples, type Examples } from './examples';
import { createFiles, FileStore, NOTHING_OPEN, sameItems, type Files, type OpenFiles } from './fileStore';
import { applyEdits, readLegacyData, recoverEdits, type LegacyData } from './legacyStorage';
import { ConflictError, WorkspaceDb, type FileChanges, type SavedWorkspace } from './workspaceDb';

// Why changes are not being saved
export type SaveProblem =
    | 'unavailable' // storage can't be used, so a workspace saved earlier could not be loaded either
    | 'temporary' // opened from a link: the saved workspace is left alone
    | 'full' // out of storage space
    | 'failed'
    | 'conflict'; // another browser tab changed the saved workspace

// Whether other files are shown now. "incomplete": some examples could not be loaded. "changed": the user changed
// something while they were loading. The files are left as they are in both cases.
export type ReplaceResult = 'done' | 'incomplete' | 'changed';

export interface WorkspaceOptions {
    db?: WorkspaceDb;
    loadExamples?: () => Promise<Examples>;
    readLegacyData?: () => LegacyData | null;
}

const NO_FILES: Files = new Map();

const NOTHING_SAVED: SavedWorkspace = {
    revision: null, files: null, missingExamples: [], lostFiles: [], open: NOTHING_OPEN, mergedEdits: null,
};

const isSameOpen = (a: OpenFiles, b: OpenFiles): boolean =>
    a.activeFile === b.activeFile && sameItems(a.openTabs, b.openTabs);

export class Workspace {
    readonly store = new FileStore();
    // Settles when the first files are in the store. Changes must wait for it.
    readonly ready: Promise<void>;

    readonly #db: WorkspaceDb;
    readonly #loadExamples: () => Promise<Examples>;
    readonly #readLegacyData: () => LegacyData | null;
    readonly #listeners = new Set<() => void>();
    #resolveReady = () => {};
    #start: Promise<void> | null = null;

    #problem: SaveProblem | null = null;
    // Files that were loaded and not changed by the user, so nothing is lost with them
    #unchanged: Files = NO_FILES;
    #revision: string | null = null;
    // Content of the store at the last save, and the files that are in the database since then
    #saved: { files: Files; open: OpenFiles } = { files: this.store.getState().files, open: NOTHING_OPEN };
    #stored: Files = NO_FILES;
    #saving: Promise<void> | null = null;
    // Old edits, until they are saved together with everything they belong to
    #legacy: LegacyData | null = null;
    #lostFiles: readonly string[] = [];

    constructor(options: WorkspaceOptions = {}) {
        this.#db = options.db ?? new WorkspaceDb();
        this.#loadExamples = options.loadExamples ?? loadExamples;
        this.#readLegacyData = options.readLegacyData ?? readLegacyData;
        this.ready = new Promise(resolve => { this.#resolveReady = resolve; });
    }

    readonly getProblem = (): SaveProblem | null => this.#problem;

    // Saved files that could not be read back
    get lostFiles(): readonly string[] {
        return this.#lostFiles;
    }

    readonly subscribeProblem = (listener: () => void): (() => void) => {
        this.#listeners.add(listener);
        return () => this.#listeners.delete(listener);
    };

    // Load the saved workspace or the examples. With loadTemporary, show those files instead and save nothing.
    start(loadTemporary?: () => Promise<ImportedFile[]>): Promise<void> {
        this.#start ??= (loadTemporary ? this.#startTemporary(loadTemporary) : this.#startSaved())
            .finally(() => this.#resolveReady());
        return this.#start;
    }

    // Whether replacing all files would lose something
    hasUserContent(): boolean {
        const { files } = this.store.getState();
        return files.size > 0 && files !== this.#unchanged;
    }

    hasUnsavedChanges(): boolean {
        if (this.#isSavingOff()) return this.hasUserContent();
        return this.store.getState().files !== this.#saved.files;
    }

    // Save now, and try again if the last attempt failed
    async flush(): Promise<void> {
        this.#saving ??= this.#save();
        await this.#saving;
    }

    async resetToExamples(): Promise<ReplaceResult> {
        const before = this.store.getState().files;
        const { files, missing } = await this.#loadExamples();
        if (missing.length > 0) return 'incomplete';
        if (this.store.getState().files !== before) return 'changed';
        this.#showUnchanged(createFiles(files));
        return 'done';
    }

    // After a conflict: drop the changes of this browser tab
    async loadSaved(): Promise<ReplaceResult> {
        const before = this.store.getState().files;
        const saved = await this.#db.load();
        const examples = await this.#loadExamplesFor(saved);
        if (!saved.files && examples.missing.length > 0) return 'incomplete';
        if (this.store.getState().files !== before) return 'changed';
        this.#show(saved, examples);
        this.#setProblem(null);
        await this.flush();
        return 'done';
    }

    // After a conflict: drop the changes of the other browser tab
    async overwriteSaved(): Promise<void> {
        await this.#saving;
        await this.#saveFiles('any');
        this.#setProblem(null);
        await this.flush();
    }

    async #startTemporary(load: () => Promise<ImportedFile[]>): Promise<void> {
        this.#problem = 'temporary';
        this.#showUnchanged(createFiles(await load()));
        this.#setProblem('temporary');
    }

    async #startSaved(): Promise<void> {
        this.#legacy = this.#readLegacyData();
        let loaded: SavedWorkspace | null = null;
        try {
            loaded = await this.#db.load();
        } catch (e) {
            console.error('Failed to load the saved workspace:', e);
        }
        const saved = loaded ?? NOTHING_SAVED;
        this.#show(saved, await this.#loadExamplesFor(saved));
        if (!loaded) {
            this.#setProblem('unavailable');
            return;
        }

        this.store.subscribe(() => void this.flush());
        await this.flush();
        if (this.getProblem() === 'conflict') {
            // Another browser tab saved between the load and the migration, so migrate into its files instead
            await this.loadSaved().catch(e => console.error('Failed to load the saved workspace:', e));
        }
    }

    async #loadExamplesFor({ files, missingExamples }: SavedWorkspace): Promise<Examples> {
        return !files || missingExamples.length > 0 ? this.#loadExamples() : { files: [], missing: [] };
    }

    // Show the saved files, completed with old edits and with examples that were missing so far
    #show(saved: SavedWorkspace, examples: Examples): void {
        const { files, missingExamples, open } = saved;
        const exampleFiles = createFiles(examples.files);
        const legacy = this.#legacy;
        const isMerged = !legacy || legacy.rawEdits === saved.mergedEdits;
        const edits = isMerged ? new Map<string, string>() : legacy.edits;

        const base = files ?? exampleFiles;
        const found = [...exampleFiles].filter(([path]) => missingExamples.includes(path) && !base.has(path));
        const completed = found.length > 0 ? new Map([...base, ...found]) : base;
        const merged = files ? recoverEdits(completed, edits) : applyEdits(base, edits);
        const stillMissing = files ? missingExamples.filter(path => examples.missing.includes(path)) : examples.missing;

        this.#lostFiles = saved.lostFiles;
        this.#revision = saved.revision;
        this.#stored = files ?? NO_FILES;
        this.#saved = { files: base, open };
        if (!files) this.#unchanged = base;
        this.store.replaceAll(merged, legacy && open.openTabs.length === 0 ? legacy.open : open, stillMissing);
    }

    // The old data stays as a backup until the examples are complete
    #finishMigration(): void {
        if (!this.#legacy || this.store.getState().missingExamples.length > 0) return;
        this.#legacy.remove();
        this.#legacy = null;
    }

    #showUnchanged(files: Files): void {
        this.#unchanged = files;
        this.store.replaceAll(files);
    }

    #isSavingOff(): boolean {
        return this.#problem === 'unavailable' || this.#problem === 'temporary';
    }

    async #save(): Promise<void> {
        // Let flush() store this promise before "finally" can clear it
        await Promise.resolve();
        try {
            while (!this.#isSavingOff() && this.#problem !== 'conflict') {
                const { files, openTabs, activeFile } = this.store.getState();
                const open = { openTabs, activeFile };
                const sameOpen = isSameOpen(open, this.#saved.open);
                if (files === this.#saved.files && sameOpen) {
                    this.#finishMigration();
                    this.#setProblem(null);
                    return;
                }
                try {
                    if (files !== this.#saved.files) await this.#saveFiles(this.#revision);
                    if (!sameOpen) {
                        await this.#db.saveOpenFiles(open);
                        this.#saved.open = open;
                    }
                } catch (e) {
                    this.#fail(e);
                    // Not again until something changes
                    if (this.store.getState().files === files) return;
                }
            }
        } finally {
            this.#saving = null;
        }
    }

    async #saveFiles(baseRevision: FileChanges['baseRevision']): Promise<void> {
        const { files, missingExamples } = this.store.getState();
        const content = files === this.#unchanged ? null : files;
        this.#revision = await this.#db.saveFiles({
            baseRevision, files: content, stored: this.#stored, missingExamples,
            mergedEdits: this.#legacy?.rawEdits ?? null,
        });
        this.#stored = content ?? NO_FILES;
        this.#saved.files = files;
    }

    #fail(e: unknown): void {
        console.error('Failed to save the workspace:', e);
        if (e instanceof ConflictError) this.#setProblem('conflict');
        else this.#setProblem(e instanceof DOMException && e.name === 'QuotaExceededError' ? 'full' : 'failed');
    }

    // Also tells the listeners that a save has finished
    #setProblem(problem: SaveProblem | null): void {
        this.#problem = problem;
        this.#listeners.forEach(listener => listener());
    }
}
