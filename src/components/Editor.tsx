import React, { useState, useEffect, useCallback, useRef } from 'react';
import type { OnMount } from '@monaco-editor/react';
import { CodeEditor } from './CodeEditor';
import { FileExplorer } from './FileExplorer';
import { SchemaTab } from './SchemaTab';
import type { ImportedFile } from '../utils/fileImport';
import type { Files } from '../workspace/fileStore';
import { getJsonFileAtColumn } from '../utils/clickTarget';
import './SchemaTab.css';
import './MultiSchemaEditor.css';

interface JsonEditorProps {
    // Identifies the text being edited. The undo history ends where it changes.
    documentId: string;
    value: string;
    readOnly?: boolean;
    onChange: (value: string) => void;
    onPropertyClick?: (property: string) => void;
    paths: readonly string[];
    onAddFiles?: (files: ImportedFile[]) => void;
    onMoveFile?: (oldPath: string, newPath: string) => void;
    onDeleteFile?: (path: string) => void;
    onCopyFile?: (path: string) => void;
    onClearAll?: () => void;
    onResetToExamples?: () => void;
    onSwitchToMultiMode?: () => void;
    onDragStateReset?: () => void;
}

interface MultiSchemaEditorProps {
    files: Files;
    paths: readonly string[];
    openTabs: readonly string[];
    activeFile: string | null;
    onOpenFile: (path: string) => void;
    onCloseFile: (path: string) => void;
    onPropertyClick?: (property: string) => void;
    onSchemaChange: (path: string, content: string) => void;
    onAddFiles?: (files: ImportedFile[]) => void;
    onMoveFile?: (oldPath: string, newPath: string) => void;
    onDeleteFile?: (path: string) => void;
    onCopyFile?: (path: string) => void;
    onClearAll?: () => void;
    onResetToExamples?: () => void;
    onFileSelect?: (path: string) => void;
    onDragStateReset?: () => void;
}

// Helper to register $ref autocomplete
const registerRefAutocomplete = (monaco: any, paths: readonly string[]) => {
    return monaco.languages.registerCompletionItemProvider('json', {
        triggerCharacters: ['"', ':', ' ', '/'],
        provideCompletionItems: (model: any, position: any) => {
            const lineContent = model.getLineContent(position.lineNumber);
            const textUntilPosition = lineContent.substring(0, position.column - 1);
            
            // Check if we're in a $ref value context
            // Pattern 1: "$ref": "  or "$ref": "partial
            const refValueMatch = textUntilPosition.match(/"\$ref"\s*:\s*"([^"]*)$/);
            if (refValueMatch) {
                const existingValue = refValueMatch[1] || '';
                const quotePos = textUntilPosition.lastIndexOf('"');
                
                const suggestions = paths
                    .filter(path => path.toLowerCase().includes(existingValue.toLowerCase()))
                    .map(path => ({
                        label: path,
                        kind: monaco.languages.CompletionItemKind.Reference,
                        insertText: path,
                        range: {
                            startLineNumber: position.lineNumber,
                            endLineNumber: position.lineNumber,
                            startColumn: quotePos + 2,
                            endColumn: position.column
                        },
                        detail: 'Schema reference',
                        documentation: `Reference to ${path}`,
                        sortText: '0' + path,
                    }));
                
                return { suggestions };
            }
            
            // Pattern 2: cursor is between quotes in "$ref": ""
            const fullRefMatch = lineContent.match(/"\$ref"\s*:\s*"([^"]*)"/);
            if (fullRefMatch) {
                const colonPos = lineContent.indexOf(':', lineContent.indexOf('"$ref"'));
                const valueQuoteStart = lineContent.indexOf('"', colonPos);
                const valueQuoteEnd = lineContent.indexOf('"', valueQuoteStart + 1);
                
                if (position.column - 1 > valueQuoteStart && position.column - 1 <= valueQuoteEnd) {
                    const existingValue = lineContent.substring(valueQuoteStart + 1, position.column - 1);
                    
                    const suggestions = paths
                        .filter(path => path.toLowerCase().includes(existingValue.toLowerCase()))
                        .map(path => ({
                            label: path,
                            kind: monaco.languages.CompletionItemKind.Reference,
                            insertText: path,
                            range: {
                                startLineNumber: position.lineNumber,
                                endLineNumber: position.lineNumber,
                                startColumn: valueQuoteStart + 2,
                                endColumn: valueQuoteEnd + 1
                            },
                            detail: 'Schema reference',
                            documentation: `Reference to ${path}`,
                            sortText: '0' + path,
                        }));
                    
                    return { suggestions };
                }
            }
            
            return { suggestions: [] };
        }
    });
};

// Single-file editor component with optional file explorer
export const JsonEditor: React.FC<JsonEditorProps> = ({ 
    documentId,
    value, 
    readOnly,
    onChange, 
    onPropertyClick,
    paths,
    onAddFiles,
    onMoveFile,
    onDeleteFile,
    onCopyFile,
    onClearAll,
    onResetToExamples,
    onSwitchToMultiMode,
    onDragStateReset
}) => {
    const [isMaximized, setIsMaximized] = useState(false);
    const [openTabs, setOpenTabs] = useState<string[]>([]);
    const [activeFile, setActiveFile] = useState<string | null>(null);
    const [monacoInstance, setMonacoInstance] = useState<any>(null);
    const completionDisposableRef = React.useRef<any>(null);
    const [explorerWidth, setExplorerWidth] = useState(280);
    const [explorerHeight, setExplorerHeight] = useState(140);
    const [isResizing, setIsResizing] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);

    // Resize handlers
    const handleResizeStart = useCallback((e: React.MouseEvent) => {
        e.preventDefault();
        setIsResizing(true);
    }, []);

    const handleResizeMove = useCallback((e: MouseEvent) => {
        if (!isResizing) return;
        
        if (isMaximized) {
            // Horizontal resize (side-by-side)
            const newWidth = e.clientX;
            if (newWidth >= 200 && newWidth <= 600) {
                setExplorerWidth(newWidth);
            }
        } else {
            // Vertical resize (stacked)
            if (containerRef.current) {
                const containerRect = containerRef.current.getBoundingClientRect();
                const newHeight = e.clientY - containerRect.top;
                if (newHeight >= 100 && newHeight <= 400) {
                    setExplorerHeight(newHeight);
                }
            }
        }
    }, [isResizing, isMaximized]);

    const handleResizeEnd = useCallback(() => {
        setIsResizing(false);
    }, []);

    useEffect(() => {
        if (isResizing) {
            document.addEventListener('mousemove', handleResizeMove);
            document.addEventListener('mouseup', handleResizeEnd);
            return () => {
                document.removeEventListener('mousemove', handleResizeMove);
                document.removeEventListener('mouseup', handleResizeEnd);
            };
        }
    }, [isResizing, handleResizeMove, handleResizeEnd]);

    // Re-register autocomplete when the files change
    useEffect(() => {
        if (monacoInstance && paths.length > 0) {
            // Dispose old provider first
            if (completionDisposableRef.current) {
                completionDisposableRef.current.dispose();
                completionDisposableRef.current = null;
            }
            // Register new provider with updated paths
            completionDisposableRef.current = registerRefAutocomplete(monacoInstance, paths);
        }
        
        // Cleanup on unmount or when dependencies change
        return () => {
            if (completionDisposableRef.current) {
                completionDisposableRef.current.dispose();
                completionDisposableRef.current = null;
            }
        };
    }, [monacoInstance, paths]);

    const handleFileSelect = useCallback((path: string) => {
        // In single mode, clicking a file just navigates to it visually
        if (!openTabs.includes(path)) {
            setOpenTabs(prev => [...prev, path]);
        }
        setActiveFile(path);
        
        // Trigger property click to navigate in visualizer
        if (onPropertyClick) {
            const fileName = path.split('/').pop() || path;
            onPropertyClick(fileName);
        }
    }, [openTabs, onPropertyClick]);

    const handleEditorDidMount: OnMount = (editor, monaco) => {
        monaco.languages.json.jsonDefaults.setDiagnosticsOptions({
            validate: true,
            schemas: [],
        });
        
        // Store monaco instance for autocomplete registration
        setMonacoInstance(monaco);
        
        if (onPropertyClick) {
            editor.onMouseDown((e) => {
                const position = e.target.position;
                if (position) {
                    const model = editor.getModel();
                    if (model) {
                        const lineContent = model.getLineContent(position.lineNumber);
                        
                        const jsonFile = getJsonFileAtColumn(lineContent, position.column);
                        if (jsonFile) {
                            onPropertyClick(jsonFile);
                            return;
                        }
                        
                        const word = model.getWordAtPosition(position);
                        if (word) {
                            onPropertyClick(word.word);
                        }
                    }
                }
            });
        }
    };

    const showExplorer = paths.length > 0 || onAddFiles;
    const canSwitchToMulti = paths.length > 0 && onSwitchToMultiMode;

    return (
        <div ref={containerRef} className={`json-editor-container ${isMaximized ? 'maximized' : ''} ${isResizing ? 'resizing' : ''}`}>
            {showExplorer && (
                <div 
                    className={`explorer-section ${isMaximized ? 'maximized' : ''}`}
                    style={isMaximized ? { width: `${explorerWidth}px` } : { height: `${explorerHeight}px` }}
                >
                    <FileExplorer
                        paths={paths}
                        activeFile={activeFile}
                        openTabs={openTabs}
                        onFileSelect={handleFileSelect}
                        onAddFiles={onAddFiles}
                        onMoveFile={onMoveFile}
                        onDeleteFile={onDeleteFile}
                        onCopyFile={onCopyFile}
                        onClearAll={onClearAll}
                        onResetToExamples={onResetToExamples}
                        isMaximized={isMaximized}
                        onToggleMaximize={() => setIsMaximized(!isMaximized)}
                        onSwitchToMultiMode={canSwitchToMulti ? onSwitchToMultiMode : undefined}
                        onDragStateReset={onDragStateReset}
                    />
                </div>
            )}
            {showExplorer && (
                <div 
                    className={`editor-resize-handle ${isMaximized ? 'horizontal' : 'vertical'}`}
                    onMouseDown={handleResizeStart}
                />
            )}
            <div className="editor-section">
                <CodeEditor
                    key={documentId}
                    height="100%"
                    defaultLanguage="json"
                    value={value}
                    onChange={text => text !== undefined && onChange(text)}
                    theme="vs-dark"
                    options={{
                        readOnly,
                        minimap: { enabled: false },
                        fontSize: 14,
                        scrollBeyondLastLine: false,
                        automaticLayout: true,
                    }}
                    onMount={handleEditorDidMount}
                />
            </div>
        </div>
    );
};

// Multi-schema editor with file explorer and tabs
export const MultiSchemaEditor: React.FC<MultiSchemaEditorProps> = ({
    files,
    paths,
    openTabs,
    activeFile,
    onOpenFile,
    onCloseFile,
    onPropertyClick,
    onSchemaChange,
    onAddFiles,
    onMoveFile,
    onDeleteFile,
    onCopyFile,
    onClearAll,
    onResetToExamples,
    onFileSelect: onFileSelectProp,
    onDragStateReset,
}) => {
    const [isMaximized, setIsMaximized] = useState(false);
    const [monacoInstance, setMonacoInstance] = useState<any>(null);
    const completionDisposableRef = React.useRef<any>(null);
    const [explorerWidth, setExplorerWidth] = useState(280);
    const [explorerHeight, setExplorerHeight] = useState(140);
    const [isResizing, setIsResizing] = useState(false);
    
    // Re-register autocomplete when the files change
    useEffect(() => {
        if (monacoInstance && paths.length > 0) {
            // Dispose old provider first
            if (completionDisposableRef.current) {
                completionDisposableRef.current.dispose();
                completionDisposableRef.current = null;
            }
            // Register new provider with updated paths
            completionDisposableRef.current = registerRefAutocomplete(monacoInstance, paths);
        }
        
        // Cleanup on unmount or when dependencies change
        return () => {
            if (completionDisposableRef.current) {
                completionDisposableRef.current.dispose();
                completionDisposableRef.current = null;
            }
        };
    }, [monacoInstance, paths]);

    // Resize handlers
    const containerRef = useRef<HTMLDivElement>(null);
    const handleResizeStart = useCallback((e: React.MouseEvent) => {
        e.preventDefault();
        setIsResizing(true);
    }, []);

    const handleResizeMove = useCallback((e: MouseEvent) => {
        if (!isResizing) return;
        
        if (isMaximized) {
            // Horizontal resize (side-by-side)
            const newWidth = e.clientX;
            if (newWidth >= 200 && newWidth <= 600) {
                setExplorerWidth(newWidth);
            }
        } else {
            // Vertical resize (stacked)
            if (containerRef.current) {
                const containerRect = containerRef.current.getBoundingClientRect();
                const newHeight = e.clientY - containerRect.top;
                if (newHeight >= 100 && newHeight <= 400) {
                    setExplorerHeight(newHeight);
                }
            }
        }
    }, [isResizing, isMaximized]);

    const handleResizeEnd = useCallback(() => {
        setIsResizing(false);
    }, []);

    useEffect(() => {
        if (isResizing) {
            document.addEventListener('mousemove', handleResizeMove);
            document.addEventListener('mouseup', handleResizeEnd);
            return () => {
                document.removeEventListener('mousemove', handleResizeMove);
                document.removeEventListener('mouseup', handleResizeEnd);
            };
        }
    }, [isResizing, handleResizeMove, handleResizeEnd]);

    const handleFileSelect = useCallback((path: string) => {
        onOpenFile(path);
        
        // Trigger zoom to node in visualizer
        if (onFileSelectProp) {
            onFileSelectProp(path);
        } else if (onPropertyClick) {
            const fileName = path.split('/').pop() || path;
            onPropertyClick(fileName);
        }
    }, [onOpenFile, onFileSelectProp, onPropertyClick]);

    const handleEditorDidMount: OnMount = useCallback((editor, monaco) => {
        monaco.languages.json.jsonDefaults.setDiagnosticsOptions({
            validate: true,
            schemas: [],
        });
        
        // Store monaco instance for autocomplete registration
        setMonacoInstance(monaco);
        
        if (onPropertyClick) {
            editor.onMouseDown((e) => {
                const position = e.target.position;
                if (position) {
                    const model = editor.getModel();
                    if (model) {
                        const lineContent = model.getLineContent(position.lineNumber);
                        
                        const jsonFile = getJsonFileAtColumn(lineContent, position.column);
                        if (jsonFile) {
                            onPropertyClick(jsonFile);
                            return;
                        }
                        
                        const word = model.getWordAtPosition(position);
                        if (word) {
                            onPropertyClick(word.word);
                        }
                    }
                }
            });
        }
    }, [onPropertyClick]);

    return (
        <div ref={containerRef} className={`multi-schema-editor ${isMaximized ? 'maximized' : ''} ${isResizing ? 'resizing' : ''}`}>
            <div 
                className={`explorer-section ${isMaximized ? 'maximized' : ''}`}
                style={isMaximized ? { width: `${explorerWidth}px` } : { height: `${explorerHeight}px` }}
            >
                <FileExplorer
                    paths={paths}
                    activeFile={activeFile}
                    openTabs={openTabs}
                    onFileSelect={handleFileSelect}
                    onAddFiles={onAddFiles}
                    onMoveFile={onMoveFile}
                    onDeleteFile={onDeleteFile}
                    onCopyFile={onCopyFile}
                    onClearAll={onClearAll}
                    onResetToExamples={onResetToExamples}
                    isMaximized={isMaximized}
                    onToggleMaximize={() => setIsMaximized(!isMaximized)}
                    onDragStateReset={onDragStateReset}
                />
            </div>
            <div 
                className={`editor-resize-handle ${isMaximized ? 'horizontal' : 'vertical'}`}
                onMouseDown={handleResizeStart}
            />
            <div className="editor-area">
                <div className="tab-bar">
                    {openTabs.length > 0 ? (
                        openTabs.map(path => (
                            <SchemaTab
                                key={path}
                                path={path}
                                isActive={path === activeFile}
                                isInvalid={files.get(path)?.error != null}
                                onSelect={() => onOpenFile(path)}
                                onClose={() => onCloseFile(path)}
                            />
                        ))
                    ) : (
                        <span className="empty-tabs">No files open</span>
                    )}
                </div>
                <div className="editor-content">
                    {activeFile ? (
                        <CodeEditor
                            key={activeFile}
                            height="100%"
                            defaultLanguage="json"
                            value={files.get(activeFile)?.text ?? ''}
                            onChange={text => text !== undefined && onSchemaChange(activeFile, text)}
                            theme="vs-dark"
                            options={{
                                minimap: { enabled: false },
                                fontSize: 14,
                                scrollBeyondLastLine: false,
                                automaticLayout: true,
                            }}
                            onMount={handleEditorDidMount}
                        />
                    ) : (
                        <div className="no-file-open">
                            <p>Select a file from the explorer to edit</p>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};
