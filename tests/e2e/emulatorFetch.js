// Test fixtures read and write the emulator with its admin token, so they bypass
// the production rules that the app itself runs under. Local emulator only.
export function emulatorFetch(url, options = {}) {
    const { hostname } = new URL(url);
    if (!['127.0.0.1', 'localhost'].includes(hostname)) throw new Error('emulatorFetch only talks to a local emulator.');
    return fetch(url, { ...options, headers: { ...options.headers, Authorization: 'Bearer owner' } });
}
