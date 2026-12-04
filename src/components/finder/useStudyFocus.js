'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

const IDLE = { state: 'idle' };
const OFF = { state: 'off' };

/**
 * Asks for the plan's study focus in the background once suggestions are on screen,
 * without holding up the page. A newer request, a change of filters or of the
 * finder's data (`resetKey`), or leaving the page cancels the one in flight, and its
 * answer is dropped even if it still arrives. When Kings Track is not set up the
 * page shows nothing and does not ask again until it is reloaded. Each answer is kept
 * with the `resetKey` it was asked for and shown only while that still matches, so
 * old results never appear, even for one paint, beside newer data.
 * Returns `{ state: idle|loading|done|error|off, students, unmatched, message, retry }`;
 * `message` is the route's own words for a rate-limited answer.
 */
export default function useStudyFocus({ filters, resetKey, enabled }) {
    const [focus, setFocus] = useState(IDLE);
    const off = useRef(false);
    // Until Kings Track has answered once, a pending request shows nothing, so a site without it never says "Loading".
    const known = useRef(false);
    const requestId = useRef(0);
    const controller = useRef(null);
    const body = filters ? JSON.stringify(filters) : null;

    const ask = useCallback(async () => {
        controller.current?.abort();
        const id = ++requestId.current;
        if (off.current || !enabled || !resetKey || !body) {
            setFocus(off.current ? OFF : IDLE);
            return;
        }
        const current = new AbortController();
        controller.current = current;
        const key = resetKey;
        setFocus({ state: known.current ? 'loading' : 'checking', key });
        try {
            const response = await fetch('/api/finder/study-focus', {
                method: 'POST', cache: 'no-store', signal: current.signal, headers: { 'Content-Type': 'application/json' }, body,
            });
            const data = await response.json().catch(() => ({}));
            if (id !== requestId.current) return;
            if (response.ok && data.configured === false) {
                off.current = true;
                setFocus(OFF);
            } else if (response.ok && data.configured === true && data.students && typeof data.students === 'object') {
                known.current = true;
                setFocus({ state: 'done', key, students: data.students, unmatched: Array.isArray(data.unmatched) ? data.unmatched : [] });
            } else {
                setFocus({ state: 'error', key, ...(response.status === 429 && typeof data.message === 'string' && { message: data.message.slice(0, 300) }) });
            }
        } catch {
            if (id === requestId.current) setFocus({ state: 'error', key });
        }
    }, [enabled, resetKey, body]);

    useEffect(() => {
        ask();
        return () => { requestId.current += 1; controller.current?.abort(); };
    }, [ask]);

    // Between new data arriving and the effect above running, the last answer belongs to the old data.
    const live = focus.state === 'off' || focus.state === 'idle' || focus.key === resetKey ? focus : IDLE;
    return { ...live, retry: ask };
}
