import $RefParser from '@apidevtools/json-schema-ref-parser';
import type { ImportedFile } from './fileImport';

const DEFAULT_BASE_URL = 'https://plannerschemas.blob.core.windows.net/schemas';

export interface SchemaFile {
    name: string;
    url: string;
    lastModified: string;
}

export const fetchSchemaList = async (baseUrl: string = DEFAULT_BASE_URL): Promise<SchemaFile[]> => {
    try {
        let listUrl = baseUrl;
        if (!baseUrl.includes('?restype=container&comp=list')) {
            const cleanUrl = baseUrl.split('?')[0];
            listUrl = `${cleanUrl}?restype=container&comp=list`;
        }

        const response = await fetch(listUrl);

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }

        const text = await response.text();
        const parser = new DOMParser();
        const xmlDoc = parser.parseFromString(text, 'text/xml');

        const parseError = xmlDoc.getElementsByTagName('parsererror');
        if (parseError.length > 0) {
            throw new Error('Failed to parse XML response');
        }

        const blobs = xmlDoc.getElementsByTagName('Blob');
        const schemas: SchemaFile[] = [];

        const baseUrlForFiles = baseUrl.split('?')[0].replace(/\/$/, '');

        for (let i = 0; i < blobs.length; i++) {
            const blob = blobs[i];
            const name = blob.getElementsByTagName('Name')[0]?.textContent || '';
            const lastModified = blob.getElementsByTagName('Last-Modified')[0]?.textContent || '';
            if (name.endsWith('.json')) {
                schemas.push({
                    name,
                    url: `${baseUrlForFiles}/${name}`,
                    lastModified,
                });
            }
        }

        if (schemas.length === 0) {
            throw new Error('No JSON schemas found at this URL');
        }

        return schemas;
    } catch (error: any) {
        console.error('Error fetching schema list:', error);
        throw error;
    }
};

export const fetchAndResolveSchema = async (url: string): Promise<any> => {
    try {
        const schema = await $RefParser.dereference(url, {
            // Keep circular $refs as they are, so the result can be shown as JSON
            dereference: { circular: 'ignore' },
        });
        return schema;
    } catch (error: any) {
        console.error('Error resolving schema:', error);
        throw error;
    }
};

// Get a schema exactly as it is written, making sure that it is valid JSON
export const fetchSchemaText = async (url: string): Promise<string> => {
    const response = await fetch(url);
    if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }
    const text = await response.text();
    JSON.parse(text);
    return text;
};

// Get all schemas of a list, skipping the ones that can't be loaded
export const fetchAllSchemas = async (list: SchemaFile[]): Promise<ImportedFile[]> => {
    const files: ImportedFile[] = [];
    for (const { name, url } of list) {
        try {
            files.push({ path: name, content: await fetchSchemaText(url) });
        } catch (e) {
            console.error(`Failed to load ${name}:`, e);
        }
    }
    return files;
};
export const fetchRawSchema = async (url: string): Promise<any> => {
    try {
        const response = await fetch(url);
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }
        const schema = await response.json();
        return schema;
    } catch (error: any) {
        console.error('Error fetching raw schema:', error);
        throw error;
    }
};
