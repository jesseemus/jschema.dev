import { useEffect, useRef } from 'react';
import type { Edge, Node, XYPosition } from 'reactflow';
import { layoutGraph, schemaToGraph } from '../utils/graphUtils';
import { createSchemaGraph, extractAllReferences } from '../utils/schemaRelationships';

// What the graph shows: all schemas with their relationships, or the structure of one schema
export type GraphSource =
    | { kind: 'all'; paths: readonly string[]; schemas: ReadonlyMap<string, unknown> }
    | { kind: 'one'; schema: unknown };

interface SchemaGraphOptions {
    source: GraphSource;
    nodes: Node[];
    expandedNodes: Set<string>;
    // Change this to have the whole graph fitted into view after the next layout
    fitRequest: number;
    onGraph: (nodes: Node[], edges: Edge[]) => void;
    // Returns false if the nodes are not on the screen yet
    onFit: () => boolean;
}

const TYPING_DELAY_MS = 500;
const FIT_DELAY_MS = 100;
const FIT_ATTEMPTS = 20;

const buildGraph = (source: GraphSource, expandedNodes: Set<string>) => {
    if (source.kind === 'one') return schemaToGraph(source.schema);
    const schemas = new Map(source.schemas);
    return createSchemaGraph(schemas, extractAllReferences(schemas), expandedNodes);
};

// Keeps the graph up to date with its source. A newer source cancels the layout of an older one.
export const useSchemaGraph = ({ source, nodes, expandedNodes, fitRequest, onGraph, onFit }: SchemaGraphOptions): void => {
    const shown = useRef<{ source: GraphSource; fitRequest: number } | null>(null);
    // Node positions of the graph with all schemas, while a single one is shown
    const positions = useRef<Map<string, XYPosition>>(new Map());
    const latest = useRef({ nodes, expandedNodes, onGraph, onFit });
    useEffect(() => {
        latest.current = { nodes, expandedNodes, onGraph, onFit };
    });

    useEffect(() => {
        const fit = (attempts: number) => {
            setTimeout(() => {
                if (!latest.current.onFit() && attempts > 1) fit(attempts - 1);
            }, FIT_DELAY_MS);
        };
        const last = shown.current;
        // Only a text was edited: wait for a pause in typing
        const isTyping = source.kind === 'all' && last?.source.kind === 'all'
            && last.source.paths === source.paths && last.fitRequest === fitRequest;
        let isCancelled = false;

        const timer = setTimeout(async () => {
            const graph = buildGraph(source, latest.current.expandedNodes);
            const layout = await layoutGraph(graph.nodes, graph.edges);
            if (isCancelled) return;

            if (last?.source.kind === 'all' && source.kind === 'one') {
                positions.current = new Map(latest.current.nodes.map(node => [node.id, node.position]));
            }
            // React Flow measures an element only once, so a node that stays needs the size of its previous version
            const sizes = new Map(latest.current.nodes.map(({ id, width, height }) => [id, { width, height }]));
            let newNodes = layout.nodes.map(node => ({ ...node, ...sizes.get(node.id) }));
            const saved = positions.current;
            // Coming back to the same schemas: leave them where they were
            if (last?.source.kind === 'one' && source.kind === 'all'
                && saved.size === newNodes.length && newNodes.every(node => saved.has(node.id))) {
                newNodes = newNodes.map(node => ({ ...node, position: saved.get(node.id) ?? node.position }));
            }

            shown.current = { source, fitRequest };
            latest.current.onGraph(newNodes, layout.edges);
            if (last?.fitRequest !== fitRequest && newNodes.length > 0) fit(FIT_ATTEMPTS);
        }, isTyping ? TYPING_DELAY_MS : 0);

        return () => {
            isCancelled = true;
            clearTimeout(timer);
        };
    }, [source, fitRequest]);
};
