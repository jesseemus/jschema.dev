import { useState, useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import {
  useNodesState,
  useEdgesState,
  type Edge,
  type Node,
  type ReactFlowInstance,
} from 'reactflow';
import { JsonEditor, MultiSchemaEditor } from './components/Editor';
import { Visualizer } from './components/Visualizer';
import { SchemaNode } from './components/SchemaNode';
import { SaveNotice } from './components/SaveNotice';
import { Layout, Loader2, X, ChevronLeft, ChevronRight, Home, ArrowDown, Download, Upload } from 'lucide-react';
import './App.css';
import { useSchemaGraph, type GraphSource } from './hooks/useSchemaGraph';
import { fetchSchemaList, fetchAllSchemas, fetchAndResolveSchema, type SchemaFile } from './utils/schemaLoader';
import {
  alertFailedFiles, confirmExport, confirmReplace, confirmReplaceAll, createZip, parseJsonFiles, readJsonFiles,
  readZipJsonFiles, type ImportedFile,
} from './utils/fileImport';
import { createFiles, parseFile, type WorkspaceFile } from './workspace/fileStore';
import { Workspace, type ReplaceResult } from './workspace/workspace';

const nodeTypes = {
  schemaNode: SchemaNode,
};

// Schemas to open instead of the saved ones
const URL_PARAM = new URLSearchParams(window.location.search).get('url');

// A schema loaded by URL. It is not one of the files, so editing it changes none of them.
interface RemoteSchema {
  id: number;
  original: string;
  file: WorkspaceFile;
}

// Where to go back to. The content always comes from the files.
interface NavigationState {
  label: string;
  focusedFile: string | null;
}

const isEdited = (remote: RemoteSchema | null): boolean => remote !== null && remote.file.text !== remote.original;

const confirmLeaveRemote = (remote: RemoteSchema | null): boolean =>
  !isEdited(remote) || confirm('Discard your changes to the schema loaded by URL?');

function App() {
  const [workspace] = useState(() => new Workspace());
  const { store } = workspace;
  const { files, paths, schemas, openTabs, activeFile, focusedFile, missingExamples } = useSyncExternalStore(store.subscribe, store.getState);
  const saveProblem = useSyncExternalStore(workspace.subscribeProblem, workspace.getProblem);
  const [remoteSchema, setRemoteSchema] = useState<RemoteSchema | null>(null);
  const viewMode = remoteSchema || focusedFile !== null ? 'single' : 'multi';
  const [fitRequest, setFitRequest] = useState(0);
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [loading, setLoading] = useState(true);
  const [schemaList, setSchemaList] = useState<SchemaFile[]>([]);
  const [showModal, setShowModal] = useState(false);
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [baseUrl, setBaseUrl] = useState(URL_PARAM ?? '');
  const [expandedNodes, setExpandedNodes] = useState<Set<string>>(new Set());
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEntityType, setSelectedEntityType] = useState<string | null>(null);
  const [isEditorMinimized, setIsEditorMinimized] = useState(window.innerWidth <= 768);
  const reactFlowInstance = useRef<ReactFlowInstance | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const dragCounterRef = useRef(0);
  const [editorPaneWidth, setEditorPaneWidth] = useState(viewMode === 'multi' ? 50 : 40);
  const [isResizingPane, setIsResizingPane] = useState(false);
  const [navigationHistory, setNavigationHistory] = useState<NavigationState[]>([]);

  const highlightedEdges = useMemo(() => {
    if (!selectedNodeId && !selectedEntityType) return edges;

    return edges.map(edge => {
      let isConnected = false;

      if (selectedNodeId) {
        isConnected = edge.source === selectedNodeId || edge.target === selectedNodeId;
      } else if (selectedEntityType) {
        const sourceNode = nodes.find(n => n.id === edge.source);
        const targetNode = nodes.find(n => n.id === edge.target);
        isConnected = sourceNode?.data.entityType === selectedEntityType ||
          targetNode?.data.entityType === selectedEntityType;
      }

      const originalColor = edge.style?.stroke || '#61dafb';
      const originalWidth = typeof edge.style?.strokeWidth === 'number' ? edge.style.strokeWidth : 1;

      return {
        ...edge,
        animated: isConnected,
        style: {
          ...edge.style,
          stroke: originalColor,
          strokeWidth: isConnected ? originalWidth * 2.5 : originalWidth,
          opacity: isConnected ? 1 : 0.15,
        }
      };
    });
  }, [edges, selectedNodeId, selectedEntityType, nodes]);

  const singleSchema = remoteSchema ? remoteSchema.file.value : schemas.get(focusedFile ?? '');
  const singleSource = useMemo((): GraphSource => ({ kind: 'one', schema: singleSchema }), [singleSchema]);
  const allSource = useMemo((): GraphSource => ({ kind: 'all', paths, schemas }), [paths, schemas]);

  useSchemaGraph({
    source: viewMode === 'single' ? singleSource : allSource,
    nodes,
    expandedNodes,
    fitRequest,
    onGraph: (newNodes: Node[], newEdges: Edge[]) => {
      setNodes(newNodes);
      setEdges(newEdges);
    },
    onFit: () => reactFlowInstance.current?.fitView({ padding: 0.2, duration: 300 }) ?? false,
  });

  const requestFit = useCallback(() => setFitRequest(count => count + 1), []);

  // Resize handlers for editor pane
  const handlePaneResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setIsResizingPane(true);
  }, []);

  const handlePaneResizeMove = useCallback((e: MouseEvent) => {
    if (!isResizingPane) return;
    const newWidth = (e.clientX / window.innerWidth) * 100;
    if (newWidth >= 20 && newWidth <= 80) {
      setEditorPaneWidth(newWidth);
    }
  }, [isResizingPane]);

  const handlePaneResizeEnd = useCallback(() => {
    setIsResizingPane(false);
  }, []);

  useEffect(() => {
    if (isResizingPane) {
      document.addEventListener('mousemove', handlePaneResizeMove);
      document.addEventListener('mouseup', handlePaneResizeEnd);
      return () => {
        document.removeEventListener('mousemove', handlePaneResizeMove);
        document.removeEventListener('mouseup', handlePaneResizeEnd);
      };
    }
  }, [isResizingPane, handlePaneResizeMove, handlePaneResizeEnd]);

  // Load the saved schemas, or the ones from the URL parameter
  useEffect(() => {
    const loadFromUrl = async (url: string): Promise<ImportedFile[]> => {
      try {
        const list = await fetchSchemaList(url);
        setSchemaList(list);
        return await fetchAllSchemas(list);
      } catch (e: any) {
        alert(`Error: ${e?.message || 'Failed to load schemas from URL parameter'}`);
        return [];
      }
    };

    void workspace.start(URL_PARAM ? () => loadFromUrl(URL_PARAM) : undefined).finally(() => {
      setLoading(false);
      requestFit();
    });
  }, [workspace, requestFit]);

  // Changes are saved as they are made. This covers the ones that could not be saved, or not yet.
  useEffect(() => {
    const saveNow = () => void workspace.flush();
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      saveNow();
      if (workspace.hasUnsavedChanges() || isEdited(remoteSchema)) e.preventDefault();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', saveNow);
    document.addEventListener('visibilitychange', saveNow);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', saveNow);
      document.removeEventListener('visibilitychange', saveNow);
    };
  }, [workspace, remoteSchema]);

  // Show all files. An edited schema that was loaded by URL stays open, because it exists nowhere else.
  const showAllFiles = useCallback(() => {
    store.focus(null);
    setRemoteSchema(remote => (isEdited(remote) ? remote : null));
    setNavigationHistory([]);
    requestFit();
  }, [store, requestFit]);

  const openRemoteSchema = async (url: string) => {
    const text = JSON.stringify(await fetchAndResolveSchema(url), null, 2);
    setRemoteSchema(remote => ({ id: (remote?.id ?? 0) + 1, original: text, file: parseFile(text) }));
  };

  const handleSingleEditorChange = (text: string) => {
    if (remoteSchema) {
      setRemoteSchema(remote => remote && { ...remote, file: parseFile(text, remote.file) });
    } else if (focusedFile !== null) {
      store.write(focusedFile, text);
    }
  };

  const handleEditorClick = useCallback((property: string) => {
    setNodes((currentNodes) => {
      console.log('handleEditorClick called with:', property);
      console.log('ReactFlow instance:', reactFlowInstance.current);
      console.log('Available nodes:', currentNodes.map(n => ({ id: n.id, label: n.data.label, schemaName: n.data.schemaName })));

      if (reactFlowInstance.current && currentNodes.length > 0) {
        const matchingNode = currentNodes.find(node =>
          node.id === property ||
          node.id.endsWith(property) ||
          node.id.endsWith('/' + property) ||
          node.id.toLowerCase().includes(property.toLowerCase()) ||
          node.data.schemaName === property ||
          node.data.schemaName?.endsWith(property) ||
          node.data.schemaName?.endsWith('/' + property) ||
          node.data.label?.toLowerCase().includes(property.toLowerCase())
        );

        console.log('Matching node found:', matchingNode);

        if (matchingNode) {
          console.log('Centering on node:', matchingNode.id, 'at position:', matchingNode.position);
          reactFlowInstance.current.setCenter(
            matchingNode.position.x + 100,
            matchingNode.position.y + 40,
            { zoom: 1, duration: 800 }
          );
          setSelectedNodeId(matchingNode.id);
        } else {
          console.log('No matching node found for:', property);
          console.log('Tried to match:', property);
        }
      } else {
        console.log('Conditions not met - instance:', !!reactFlowInstance.current, 'nodes:', currentNodes.length);
      }

      return currentNodes;
    });
  }, []);

  const handleLoadRemote = async () => {
    setShowUrlInput(true);
  };

  const handleFetchSchemas = async () => {
    if (!confirmLeaveRemote(remoteSchema)) return;
    setLoading(true);
    setShowUrlInput(false);

    try {
      try {
        const list = await fetchSchemaList(baseUrl);
        setSchemaList(list);
        setShowModal(true);
      } catch (listError) {
        console.log('Not a list URL, trying as direct schema');
        await openRemoteSchema(baseUrl);
      }
    } catch (e: any) {
      const message = e?.message || 'Failed to load schema';
      alert(`Error: ${message}\n\nPlease check the URL and ensure CORS is enabled.`);
    } finally {
      setLoading(false);
    }
  };

  const handleSelectSchema = async (url: string) => {
    if (!confirmLeaveRemote(remoteSchema)) return;
    setLoading(true);
    setShowModal(false);
    try {
      await openRemoteSchema(url);
    } catch (e: any) {
      const message = e?.message || 'Failed to load/resolve schema';
      alert(`Error: ${message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleLoadAllSchemas = async () => {
    if (schemaList.length === 0) {
      alert('Please load the schema list first');
      return;
    }

    setLoading(true);
    setShowModal(false);

    try {
      const loaded = createFiles(await fetchAllSchemas(schemaList));
      if (loaded.size === 0) {
        alert('Error: Failed to load all schemas');
        return;
      }
      if (workspace.hasUserContent() && !confirmReplaceAll(store.getState().files.size)) return;
      store.replaceAll(loaded);
      showAllFiles();
    } catch (e: any) {
      const message = e?.message || 'Failed to load all schemas';
      alert(`Error: ${message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleToggleNode = useCallback((nodeId: string) => {
    console.log('handleToggleNode called with:', nodeId);

    const newExpanded = new Set(expandedNodes);
    if (newExpanded.has(nodeId)) {
      newExpanded.delete(nodeId);
      console.log('Collapsing node');
    } else {
      newExpanded.add(nodeId);
      console.log('Expanding node');
    }
    setExpandedNodes(newExpanded);

    setNodes((currentNodes) =>
      currentNodes.map(node => ({
        ...node,
        data: {
          ...node.data,
          isExpanded: newExpanded.has(node.id),
          onToggle: () => handleToggleNode(node.id),
          isSelected: node.id === selectedNodeId,
          isEntityTypeSelected: selectedEntityType ? node.data.entityType === selectedEntityType : false
        }
      }))
    );
  }, [expandedNodes, selectedNodeId, selectedEntityType]);

  useEffect(() => {
    if (nodes.length > 0) {
      const connectedNodeIds = new Set<string>();

      if (selectedNodeId || selectedEntityType) {
        edges.forEach(edge => {
          if (selectedNodeId) {
            if (edge.source === selectedNodeId) {
              connectedNodeIds.add(edge.target);
            }
            if (edge.target === selectedNodeId) {
              connectedNodeIds.add(edge.source);
            }
          } else if (selectedEntityType) {
            const sourceNode = nodes.find(n => n.id === edge.source);
            const targetNode = nodes.find(n => n.id === edge.target);
            const sourceMatches = sourceNode?.data.entityType === selectedEntityType;
            const targetMatches = targetNode?.data.entityType === selectedEntityType;

            if (sourceMatches) {
              connectedNodeIds.add(edge.target);
            }
            if (targetMatches) {
              connectedNodeIds.add(edge.source);
            }
          }
        });
      }

      setNodes((currentNodes) =>
        currentNodes.map(node => ({
          ...node,
          data: {
            ...node.data,
            isSelected: selectedNodeId ? node.id === selectedNodeId : undefined,
            isEntityTypeSelected: selectedEntityType ? node.data.entityType === selectedEntityType : undefined,
            isConnected: connectedNodeIds.has(node.id)
          }
        }))
      );
    }
  }, [selectedNodeId, selectedEntityType, edges]);

  useEffect(() => {
    if (nodes.length > 0 && viewMode === 'multi') {
      setNodes((currentNodes) =>
        currentNodes.map(node => ({
          ...node,
          data: {
            ...node.data,
            onToggle: () => handleToggleNode(node.id)
          }
        }))
      );
    }
  }, [handleToggleNode, viewMode, edges]);

  const handleNodeClick = useCallback((_event: React.MouseEvent, node: Node) => {
    setSelectedNodeId(node.id);
    setSelectedEntityType(null);

    if (viewMode === 'multi') {
      store.openTab(node.id);
    }
  }, [viewMode, store]);

  const handlePaneClick = useCallback(() => {
    setSelectedNodeId(null);
    setSelectedEntityType(null);
  }, []);

  const handleDrillDown = useCallback(() => {
    if (viewMode !== 'multi' || !selectedNodeId || !files.has(selectedNodeId)) return;

    store.focus(selectedNodeId);
    setNavigationHistory([{ label: 'Root', focusedFile: null }]);
    setSelectedNodeId(null);
    setSelectedEntityType(null);
    requestFit();
  }, [viewMode, selectedNodeId, files, store, requestFit]);

  const handleNavigateBack = useCallback((index: number) => {
    if (index < 0 || index >= navigationHistory.length || !confirmLeaveRemote(remoteSchema)) return;

    setRemoteSchema(null);
    store.focus(navigationHistory[index].focusedFile);
    setNavigationHistory(navigationHistory.slice(0, index));
    setSelectedNodeId(null);
    setSelectedEntityType(null);
    requestFit();
  }, [navigationHistory, remoteSchema, store, requestFit]);

  const handleNavigateToRoot = useCallback(() => handleNavigateBack(0), [handleNavigateBack]);

  const handleSwitchToMultiMode = () => {
    if (!confirmLeaveRemote(remoteSchema)) return;
    setRemoteSchema(null);
    showAllFiles();
  };

  const handleMoveFile = useCallback((oldPath: string, newPath: string) => {
    if (store.getState().files.has(newPath) && !confirmReplace([newPath])) return;
    store.move(oldPath, newPath);
  }, [store]);

  const reportReplaced = (result: ReplaceResult) => {
    if (result === 'done') showAllFiles();
    else if (result === 'changed') alert('Your schemas changed while the others were loading, so they were not replaced. Try again if you still want to.');
    else alert('The examples could not be loaded. Your schemas are unchanged.');
  };

  const handleResetToExamples = async () => {
    setLoading(true);
    try {
      reportReplaced(await workspace.resetToExamples());
    } finally {
      setLoading(false);
    }
  };

  const handleLoadSaved = () => {
    if (!confirm('Discard the unsaved changes of this browser tab?')) return;
    workspace.loadSaved().then(reportReplaced, () => alert('The saved schemas could not be loaded.'));
  };

  const handleOverwriteSaved = () => {
    if (!confirm('Replace the saved schemas with the ones in this browser tab? The changes saved by the other tab are lost.')) return;
    workspace.overwriteSaved().catch(() => alert('The schemas could not be saved. Use Export ZIP to keep them.'));
  };

  const handleExportSchemas = useCallback(async () => {
    const { files } = store.getState();
    const invalidPaths = Array.from(files).filter(([, file]) => file.error !== null).map(([path]) => path);
    if (files.size === 0 || !confirmExport(invalidPaths)) return;

    const blob = await createZip(files).generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'schemas.zip';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [store]);

  // Add files to the current ones, asking before existing ones are replaced. Returns how many were added.
  const handleAddFiles = useCallback(async (importedFiles: ImportedFile[]): Promise<number> => {
    // Files can be dropped before the saved ones are loaded
    await workspace.ready;
    const { parsed, failed } = parseJsonFiles(importedFiles);
    alertFailedFiles(failed);

    const knownPaths = new Set(store.getState().paths);
    const newFiles: ImportedFile[] = [];
    const existingFiles: ImportedFile[] = [];
    parsed.forEach(file => {
      (knownPaths.has(file.path) ? existingFiles : newFiles).push(file);
      knownPaths.add(file.path);
    });

    const added = existingFiles.length > 0 && confirmReplace(existingFiles.map(file => file.path))
      ? [...newFiles, ...existingFiles]
      : newFiles;
    store.add(added);
    return added.length;
  }, [workspace, store]);

  const handleImportSchemas = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    
    setLoading(true);
    try {
      await workspace.ready;
      const { parsed, failed } = parseJsonFiles(await readZipJsonFiles(file));
      alertFailedFiles(failed);
      
      if (parsed.length === 0) {
        alert('No valid JSON schema files found in the ZIP');
        return;
      }
      
      if (workspace.hasUserContent() && !confirmReplaceAll(store.getState().files.size)) return;

      store.replaceAll(createFiles(parsed));
      setExpandedNodes(new Set());
      showAllFiles();
    } catch (e) {
      console.error('Failed to import ZIP:', e);
      alert('Failed to import ZIP file. Make sure it contains valid JSON schema files.');
    } finally {
      setLoading(false);
      // Reset file input so the same file can be selected again
      event.target.value = '';
    }
  }, [workspace, store, showAllFiles]);

  const handleDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    dragCounterRef.current++;
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      setIsDraggingOver(true);
    }
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    dragCounterRef.current--;
    if (dragCounterRef.current === 0) {
      setIsDraggingOver(false);
    }
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
  }, []);

  const resetDragState = useCallback(() => {
    setIsDraggingOver(false);
    dragCounterRef.current = 0;
  }, []);

  const handleDrop = useCallback(async (e: React.DragEvent) => {
    e.preventDefault();
    resetDragState();

    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;

    setLoading(true);
    try {
      const importedFiles: ImportedFile[] = [];

      for (const file of files) {
        if (file.name.endsWith('.zip')) {
          try {
            importedFiles.push(...await readZipJsonFiles(file));
          } catch (e) {
            console.error(`Failed to process ZIP ${file.name}:`, e);
            alert(`Failed to process ZIP file: ${file.name}`);
          }
        }
      }
      importedFiles.push(...await readJsonFiles(files));

      if (await handleAddFiles(importedFiles) > 0) showAllFiles();
    } catch (e) {
      console.error('Failed to process dropped files:', e);
      alert('Failed to process dropped files.');
    } finally {
      setLoading(false);
    }
  }, [handleAddFiles, resetDragState, showAllFiles]);

  let singleEditorText = loading ? '// Loading schemas...' : '// No schemas loaded\n// Add a file in the explorer, or drop .json files or a ZIP here';
  if (remoteSchema) singleEditorText = remoteSchema.file.text;
  else if (focusedFile !== null) singleEditorText = files.get(focusedFile)?.text ?? '';

  return (
    <div 
      className="app-container"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <header className="app-header">
        <div className="header-left">
          <div className="logo">
            <Layout className="icon" />
            <span>JSON Schema Visualizer</span>
          </div>
          <button
            className="btn-icon"
            onClick={() => setIsEditorMinimized(!isEditorMinimized)}
            title={isEditorMinimized ? 'Show Editor' : 'Hide Editor'}
          >
            {isEditorMinimized ? <ChevronRight size={20} /> : <ChevronLeft size={20} />}
          </button>

          {viewMode === 'single' && navigationHistory.length > 0 && (
            <div className="breadcrumb-container">
              <button
                className="breadcrumb-item clickable"
                onClick={handleNavigateToRoot}
                title="Navigate to root"
              >
                <Home size={14} />
              </button>
              {navigationHistory.map((item, index) => (
                <div key={index} className="breadcrumb-wrapper">
                  <ChevronRight size={14} className="breadcrumb-separator" />
                  <button
                    className="breadcrumb-item clickable"
                    onClick={() => handleNavigateBack(index)}
                    title={`Navigate back to ${item.label}`}
                  >
                    {item.label}
                  </button>
                </div>
              ))}
              <ChevronRight size={14} className="breadcrumb-separator" />
              <span className="breadcrumb-item current">Current</span>
            </div>
          )}
        </div>
        <div className="actions">
          <a
            href="https://github.com/jesseemus/jschema.dev"
            target="_blank"
            rel="noopener noreferrer"
            className="btn-github"
            title="View on GitHub"
          >
            <svg width="20" height="20" viewBox="0 0 98 96" xmlns="http://www.w3.org/2000/svg">
              <path fillRule="evenodd" clipRule="evenodd" d="M48.854 0C21.839 0 0 22 0 49.217c0 21.756 13.993 40.172 33.405 46.69 2.427.49 3.316-1.059 3.316-2.362 0-1.141-.08-5.052-.08-9.127-13.59 2.934-16.42-5.867-16.42-5.867-2.184-5.704-5.42-7.17-5.42-7.17-4.448-3.015.324-3.015.324-3.015 4.934.326 7.523 5.052 7.523 5.052 4.367 7.496 11.404 5.378 14.235 4.074.404-3.178 1.699-5.378 3.074-6.6-10.839-1.141-22.243-5.378-22.243-24.283 0-5.378 1.94-9.778 5.014-13.2-.485-1.222-2.184-6.275.486-13.038 0 0 4.125-1.304 13.426 5.052a46.97 46.97 0 0 1 12.214-1.63c4.125 0 8.33.571 12.213 1.63 9.302-6.356 13.427-5.052 13.427-5.052 2.67 6.763.97 11.816.485 13.038 3.155 3.422 5.015 7.822 5.015 13.2 0 18.905-11.404 23.06-22.324 24.283 1.78 1.548 3.316 4.481 3.316 9.126 0 6.6-.08 11.897-.08 13.526 0 1.304.89 2.853 3.316 2.364 19.412-6.52 33.405-24.935 33.405-46.691C97.707 22 75.788 0 48.854 0z" fill="currentColor"/>
            </svg>
          </a>
          <input
            type="file"
            id="import-zip-input"
            accept=".zip"
            style={{ display: 'none' }}
            onChange={handleImportSchemas}
          />
          <button
            className="btn-import"
            onClick={() => document.getElementById('import-zip-input')?.click()}
            title="Import schemas from ZIP"
            disabled={loading}
          >
            <Upload size={16} />
            Import ZIP
          </button>
          {files.size > 0 && (
            <button
              className="btn-export"
              onClick={handleExportSchemas}
              title="Export all schemas as ZIP"
            >
              <Download size={16} />
              Export ZIP
            </button>
          )}
          {selectedNodeId && (
            <button
              className="btn-drill-down"
              onClick={handleDrillDown}
              title="Drill down into this schema"
            >
              <ArrowDown size={16} />
              Drill Down
            </button>
          )}
          <button className="btn-primary" onClick={handleLoadRemote} disabled={loading}>
            {loading ? <Loader2 className="animate-spin" size={16} /> : 'Get schema from URI'}
          </button>
        </div>
      </header>
      <SaveNotice
        problem={saveProblem}
        hasUserContent={workspace.hasUserContent()}
        missingExampleCount={missingExamples.length}
        lostFiles={workspace.lostFiles}
        onLoadSaved={handleLoadSaved}
        onOverwriteSaved={handleOverwriteSaved}
      />
      <main className={`main-content ${isResizingPane ? 'resizing' : ''}`}>
        <div 
          className={`editor-pane ${isEditorMinimized ? 'minimized' : ''} ${viewMode === 'multi' ? 'multi-mode' : ''} ${isResizingPane ? 'resizing-pane' : ''}`}
          style={!isEditorMinimized ? { width: `${editorPaneWidth}%`, maxWidth: 'none' } : {}}
        >
          <div style={{ display: isEditorMinimized ? 'none' : 'contents' }}>
            {viewMode === 'multi' && files.size > 0 ? (
              <MultiSchemaEditor 
                files={files}
                paths={paths}
                openTabs={openTabs}
                activeFile={activeFile}
                onOpenFile={(path) => store.openTab(path)}
                onCloseFile={(path) => store.closeTab(path)}
                onPropertyClick={handleEditorClick}
                onSchemaChange={(path, content) => store.write(path, content)}
                onAddFiles={handleAddFiles}
                onMoveFile={handleMoveFile}
                onDeleteFile={(path) => store.remove(path)}
                onCopyFile={(path) => store.copy(path)}
                onClearAll={() => store.replaceAll(new Map())}
                onResetToExamples={handleResetToExamples}
                onFileSelect={(path) => {
                  // Zoom to the corresponding node when file is selected from explorer
                  const fileName = path.split('/').pop() || path;
                  handleEditorClick(fileName);
                }}
                onDragStateReset={resetDragState}
              />
            ) : (
              <JsonEditor 
                documentId={remoteSchema ? `url:${remoteSchema.id}` : `file:${focusedFile}`}
                value={singleEditorText}
                readOnly={viewMode === 'multi'}
                onChange={handleSingleEditorChange} 
                onPropertyClick={handleEditorClick}
                paths={paths}
                onAddFiles={handleAddFiles}
                onMoveFile={handleMoveFile}
                onDeleteFile={(path) => store.remove(path)}
                onCopyFile={(path) => store.copy(path)}
                onClearAll={() => store.replaceAll(new Map())}
                onResetToExamples={handleResetToExamples}
                onDragStateReset={resetDragState}
                onSwitchToMultiMode={viewMode === 'single' ? handleSwitchToMultiMode : undefined}
              />
            )}
          </div>
        </div>
        <div 
          className="pane-resize-handle"
          onMouseDown={handlePaneResizeStart}
          style={{ display: isEditorMinimized ? 'none' : undefined }}
        />
        <div className="visualizer-pane">
          <Visualizer
            nodes={nodes}
            edges={highlightedEdges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            nodeTypes={nodeTypes}
            onNodeClick={handleNodeClick}
            onPaneClick={handlePaneClick}
            onInit={(instance) => { reactFlowInstance.current = instance; }}
            selectedEntityType={selectedEntityType}
            onEntityTypeClick={(entityType) => {
              setSelectedNodeId(null);
              setSelectedEntityType(entityType === selectedEntityType ? null : entityType);
            }}
          />
        </div>
      </main>

      {loading && (
        <div className="loading-overlay">
          <div className="loading-spinner">
            <Loader2 className="animate-spin" size={48} />
            <p>Loading schemas...</p>
          </div>
        </div>
      )}

      {showUrlInput && (
        <div className="modal-overlay">
          <div className="modal-content">
            <div className="modal-header">
              <h3>Load Schema(s)</h3>
              <button onClick={() => setShowUrlInput(false)}><X size={20} /></button>
            </div>
            <div className="url-input-container">
              <label htmlFor="base-url">Schema URL:</label>
              <input
                id="base-url"
                type="text"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://your-storage.blob.core.windows.net/schemas"
                className="url-input"
              />
              <small>
                Enter a URL to blob storage with the schemas
              </small>

              <button
                className="btn-primary"
                onClick={handleFetchSchemas}
                disabled={loading || !baseUrl}
                style={{ marginTop: '15px' }}
              >
                {loading ? <Loader2 className="animate-spin" size={16} /> : 'Load'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showModal && (
        <div className="modal-overlay">
          <div className="modal-content">
            <div className="modal-header">
              <h3>Select a Schema</h3>
              <button onClick={() => setShowModal(false)}><X size={20} /></button>
            </div>
            <div className="schema-list-header">
              <button
                className="btn-secondary"
                onClick={handleLoadAllSchemas}
                disabled={loading}
                style={{ marginBottom: '10px', width: '100%' }}
              >
                {loading ? <Loader2 className="animate-spin" size={16} /> : 'Load All Schemas & Show Relationships'}
              </button>
            </div>
            <div className="schema-list">
              {schemaList.map((file) => (
                <div key={file.name} className="schema-item" onClick={() => handleSelectSchema(file.url)}>
                  <span className="schema-name">{file.name}</span>
                  <span className="schema-date">{file.lastModified}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {isDraggingOver && (
        <div className="drag-drop-overlay">
          <div className="drag-drop-content">
            <Upload size={64} />
            <h2>Drop JSON Schema Files Here</h2>
            <p>Supports .json files and .zip archives</p>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
