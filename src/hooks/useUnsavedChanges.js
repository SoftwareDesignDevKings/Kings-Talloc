import { useCallback, useEffect } from 'react';

/**
 * Warns before unsaved work is lost: on reload or closing the tab, and when an
 * in-app link (the sidebar or tab bar) is followed. Returns a check for the page's
 * own "leave" actions. The browser's Back button is not covered; the App Router
 * gives no way to hold it.
 */
export default function useUnsavedChanges(dirty, message) {
    useEffect(() => {
        if (!dirty) return undefined;
        const beforeUnload = event => { event.preventDefault(); event.returnValue = ''; };
        // Capture phase on the document runs before React and Next's link handlers see the click.
        const click = event => {
            const link = event.target.closest?.('a[href]');
            if (!link || link.target === '_blank' || event.defaultPrevented || event.button !== 0
                || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            if (!window.confirm(message)) {
                event.preventDefault();
                event.stopPropagation();
            }
        };
        window.addEventListener('beforeunload', beforeUnload);
        document.addEventListener('click', click, true);
        return () => {
            window.removeEventListener('beforeunload', beforeUnload);
            document.removeEventListener('click', click, true);
        };
    }, [dirty, message]);

    return useCallback(() => !dirty || window.confirm(message), [dirty, message]);
}
