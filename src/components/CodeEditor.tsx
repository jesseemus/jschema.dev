import React, { lazy, Suspense } from 'react';
import type { EditorProps } from '@monaco-editor/react';

// A failed download must not take the rest of the app down with it.
const LoadFailed: React.FC<EditorProps> = () => <p>Could not load the editor. Reload the page to try again.</p>;

const MonacoEditor = lazy<React.ComponentType<EditorProps>>(() => import('../utils/monacoEditor').catch(() => ({ default: LoadFailed })));

export const CodeEditor: React.FC<EditorProps> = (props) => (
    <Suspense fallback="Loading...">
        <MonacoEditor {...props} />
    </Suspense>
);
