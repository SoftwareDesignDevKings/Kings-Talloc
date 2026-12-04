import TimetablesManager from '@/components/timetables/TimetablesManager';
import { getRequiredAdminOrTeacherSession } from '@/lib/security/serverAuth';
import { redirect } from 'next/navigation';

export const metadata = { title: 'Timetables' };

export default async function TimetablesPage() {
    const { error } = await getRequiredAdminOrTeacherSession();
    if (error) redirect('/dashboard');

    return (
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
            <TimetablesManager />
        </div>
    );
}
