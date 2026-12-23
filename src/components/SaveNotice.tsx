import React, { useState } from 'react';
import { X } from 'lucide-react';
import type { SaveProblem } from '../workspace/workspace';

interface SaveNoticeProps {
    problem: SaveProblem | null;
    hasUserContent: boolean;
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

// Tells why changes are not being saved
export const SaveNotice: React.FC<SaveNoticeProps> = ({ problem, hasUserContent, onLoadSaved, onOverwriteSaved }) => {
    const [dismissed, setDismissed] = useState<SaveProblem | null>(null);
    if (!problem || problem === dismissed || (problem === 'temporary' && !hasUserContent)) return null;
    const canDismiss = problem === 'temporary' || problem === 'unavailable';

    return (
        <div className="save-notice" role="alert">
            <span>{MESSAGES[problem]}</span>
            {problem === 'conflict' && (
                <>
                    <button className="btn-secondary" onClick={onLoadSaved}>Load the saved version</button>
                    <button className="btn-secondary" onClick={onOverwriteSaved}>Save this tab's version</button>
                </>
            )}
            {canDismiss && (
                <button className="btn-icon" onClick={() => setDismissed(problem)} title="Dismiss"><X size={14} /></button>
            )}
        </div>
    );
};
