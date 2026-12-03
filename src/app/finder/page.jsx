import FreeTimeFinder from '@/components/finder/FreeTimeFinder';
import { getRequiredAdminOrTeacherSession } from '@/lib/security/serverAuth';
import { redirect } from 'next/navigation';

export const metadata = { title: 'Free Time Finder' };

export default async function FinderPage() {
    const { error } = await getRequiredAdminOrTeacherSession();
    if (error) redirect('/dashboard');

    return (
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
            <FreeTimeFinder />
        </div>
    );
}
