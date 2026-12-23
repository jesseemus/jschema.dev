import type { ImportedFile } from '../utils/fileImport';
import { fetchSchemaText } from '../utils/schemaLoader';

const EXAMPLE_PATHS = [
    'v1/user/user.schema.json',
    'v1/profile/profile.schema.json',
    'v1/role/role.schema.json',
    'v1/permission/permission.schema.json',
    'v1/address/address.schema.json',
    'v1/country/country.schema.json',
    'v1/phone/phone.schema.json',
    'v1/currency/currency.schema.json',
    'v1/settings/user-settings.schema.json',
    'v1/notification/notification-settings.schema.json',
    'v1/privacy/privacy-settings.schema.json',
];

export interface Examples {
    files: ImportedFile[];
    // Paths of the ones that could not be loaded
    missing: string[];
}

export const loadExamples = async (): Promise<Examples> => {
    const loaded = await Promise.all(
        EXAMPLE_PATHS.map(async (path): Promise<ImportedFile[]> => {
            try {
                return [{ path, content: await fetchSchemaText(`/example-schemas/${path}`) }];
            } catch (e) {
                console.error(`Failed to load ${path}:`, e);
                return [];
            }
        })
    );
    const files = loaded.flat();
    const loadedPaths = new Set(files.map(file => file.path));
    return { files, missing: EXAMPLE_PATHS.filter(path => !loadedPaths.has(path)) };
};
