import SchoolsManager from '@/components/schools/SchoolsManager';
import { getRequiredAdminSession } from '@/lib/security/serverAuth';
import { redirect } from 'next/navigation';

export const metadata = { title: 'Schools & Terms' };

export default async function SchoolsAdminPage() {
    const { error } = await getRequiredAdminSession();
    if (error) redirect('/dashboard');

    return (
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
            <SchoolsManager />
        </div>
    );
}
