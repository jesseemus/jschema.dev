import React, { useState } from 'react';
import { X } from 'lucide-react';
import type { SaveProblem } from '../workspace/workspace';

interface SaveNoticeProps {
    problem: SaveProblem | null;
    hasUserContent: boolean;
    missingExampleCount: number;
    lostFiles: readonly string[];
    onLoadSaved: () => void;
    onOverwriteSaved: () => void;
}

const MESSAGES: Record<SaveProblem, string> = {
    unavailable: 'The storage of this browser can\'t be used. Saved schemas are not shown and changes are not saved. Use Export ZIP to keep your work.',
    temporary: 'These schemas were opened from a link, so your changes are not saved in this browser. Use Export ZIP to keep them.',
    full: 'Your latest changes are not saved: the browser is out of storage space. Use Export ZIP to keep them.',
    failed: 'Your latest changes could not be saved in this browser. Use Export ZIP to keep them.',
    conflict: 'The saved schemas were changed in another browser tab, so changes in this tab are not saved.',
};

const Notice: React.FC<{ canDismiss: boolean; children: React.ReactNode }> = ({ canDismiss, children }) => {
    const [isDismissed, setIsDismissed] = useState(false);
    if (isDismissed) return null;

    return (
        <div className="save-notice" role="alert">
            {children}
            {canDismiss && (
                <button className="btn-icon" onClick={() => setIsDismissed(true)} title="Dismiss"><X size={14} /></button>
            )}
        </div>
    );
};

// Tells why changes are not being saved, and which files are not there
export const SaveNotice: React.FC<SaveNoticeProps> = ({
    problem, hasUserContent, missingExampleCount, lostFiles, onLoadSaved, onOverwriteSaved,
}) => (
    <>
        {problem && (problem !== 'temporary' || hasUserContent) && (
            <Notice key={problem} canDismiss={problem === 'temporary' || problem === 'unavailable'}>
                <span>{MESSAGES[problem]}</span>
                {problem === 'conflict' && (
                    <>
                        <button className="btn-secondary" onClick={onLoadSaved}>Load the saved version</button>
                        <button className="btn-secondary" onClick={onOverwriteSaved}>Save this tab's version</button>
                    </>
                )}
            </Notice>
        )}
        {lostFiles.length > 0 && (
            <Notice canDismiss>
                <span>The saved content of these files is missing: {lostFiles.join(', ')}</span>
            </Notice>
        )}
        {missingExampleCount > 0 && (
            <Notice canDismiss>
                <span>Some example schemas ({missingExampleCount}) could not be loaded. Reload the page later to get them.</span>
            </Notice>
        )}
    </>
);
