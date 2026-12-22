const PATH_CHAR = /[a-zA-Z0-9._/-]/;

// Name of the .json file whose path is under the given 1-based column, or null if there is none
export const getJsonFileAtColumn = (line: string, column: number): string | null => {
    let start = column - 1;
    let end = column - 1;
    while (start > 0 && PATH_CHAR.test(line[start - 1])) start--;
    while (end < line.length && PATH_CHAR.test(line[end])) end++;

    const path = line.slice(start, end);
    const fileName = path.slice(0, path.lastIndexOf('.json') + '.json'.length).split('/').pop() || '';
    return fileName.length > '.json'.length && fileName.endsWith('.json') ? fileName : null;
};
