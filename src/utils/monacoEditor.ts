// Bundles Monaco with the app instead of loading it from a CDN at runtime.
// Import this module lazily: it is large.
import { loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor/editor/editor.api.js';
import 'monaco-editor/features/register.all.js';
import { jsonDefaults } from 'monaco-editor/languages/features/json/register.js';
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import JsonWorker from 'monaco-editor/languages/features/json/json.worker.js?worker';

self.MonacoEnvironment = {
    getWorker: (_moduleId, label) => (label === 'json' ? new JsonWorker() : new EditorWorker()),
};

loader.config({
    monaco: { ...monaco, languages: { ...monaco.languages, json: { jsonDefaults } } },
});

export { default } from '@monaco-editor/react';
