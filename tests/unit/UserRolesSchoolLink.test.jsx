import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import UserRolesManager from '@/components/UserRolesManager';

jest.mock('@/firestore/firestoreClient', () => ({ db: {} }));
jest.mock('@/firestore/firestoreFetch', () => ({ fetchCacheClasses: jest.fn(async () => []) }));
jest.mock('firebase/firestore', () => ({ doc: jest.fn(), setDoc: jest.fn() }));
jest.mock('@/hooks/useAlert', () => () => ({ addAlert: jest.fn() }));
jest.mock('@untitledui/icons', () => ({ SearchLg: () => null, XClose: () => null, Upload01: () => null, Edit01: () => null, Trash01: () => null }));
jest.mock('@/components/untitled/multi-select', () => ({ MultiSelect: () => null }));
jest.mock('@/components/UserRolesSelect', () => ({ UserRolesSelect: () => null }));
jest.mock('@/components/untitled/toggle', () => ({ Toggle: () => null }));
// Plain controls, so the test drives the edit form and reads the saved payload.
jest.mock('@/components/untitled/button', () => ({
    Button: ({ children, onPress, type = 'button', 'aria-label': label }) => <button type={type} aria-label={label} onClick={onPress}>{children}</button>,
}));
jest.mock('@/components/untitled/input', () => ({
    Input: ({ value, onChange, label, 'aria-label': ariaLabel }) => <input aria-label={label || ariaLabel} value={value} onChange={event => onChange(event.target.value)} />,
}));
jest.mock('@/components/untitled/select', () => ({
    Select: ({ label, selectedKey, onSelectionChange, items, isDisabled }) => (
        <select aria-label={label} value={selectedKey} disabled={isDisabled} onChange={event => onSelectionChange(event.target.value)}>
            {items.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
    ),
}));
jest.mock('@/components/untitled/table-card', () => ({ TableCard: { Root: ({ children }) => <div>{children}</div> } }));
jest.mock('@/components/untitled/badge', () => ({ Badge: ({ children }) => <span>{children}</span> }));
jest.mock('@/components/untitled/modal', () => {
    const { forwardRef } = jest.requireActual('react');
    return {
        ModalOverlay: ({ children }) => <div>{children}</div>, Modal: ({ children }) => <div>{children}</div>,
        Dialog: forwardRef(({ children }, ref) => <div ref={ref}>{children}</div>),
    };
});

const student = { id: 'ana@school.test', email: 'ana@school.test', name: 'Ana', defaultRole: 'student', userRoles: [], schoolId: 'partner', yearLevel: 9 };
let saved;
beforeEach(() => {
    saved = [];
    global.fetch = jest.fn(async (url, options) => {
        if (url === '/api/schools') return { ok: true, json: async () => ({ schools: [{ id: 'partner', name: 'Partner High' }, { id: 'kings', name: "The King's School" }] }) };
        if (options?.method === 'POST') { saved.push(JSON.parse(options.body)); return { ok: true, json: async () => ({ message: 'Account saved.' }) }; }
        return { ok: true, json: async () => ({ users: [student] }) };
    });
});
afterEach(() => jest.clearAllMocks());

const openEdit = async () => {
    render(<UserRolesManager />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit user' }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'School' })).toBeEnabled());
};
const save = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    return saved[0];
};

test('an edit that leaves the school fields alone omits them, so a newer class link survives', async () => {
    await openEdit();
    fireEvent.change(screen.getByRole('textbox', { name: 'Full Name' }), { target: { value: 'Ana Smith' } });
    const body = await save();
    expect(body.name).toBe('Ana Smith');
    expect(body).not.toHaveProperty('schoolId');
    expect(body).not.toHaveProperty('yearLevel');
});

test('a changed school is sent on its own', async () => {
    await openEdit();
    fireEvent.change(screen.getByRole('combobox', { name: 'School' }), { target: { value: 'kings' } });
    const body = await save();
    expect(body.schoolId).toBe('kings');
    expect(body).not.toHaveProperty('yearLevel');
});

test('clearing a field sends null for just that field', async () => {
    await openEdit();
    fireEvent.change(screen.getByRole('combobox', { name: 'Year level' }), { target: { value: 'none' } });
    const body = await save();
    expect(body.yearLevel).toBeNull();
    expect(body).not.toHaveProperty('schoolId');
});
