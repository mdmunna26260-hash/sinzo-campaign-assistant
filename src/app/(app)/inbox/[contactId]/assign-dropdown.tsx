'use client';

import { useRouter } from 'next/navigation';
import { assignContact } from '../assign-action';

export function AssignDropdown({ contactId, assignedToId, users }: { contactId: string, assignedToId: string | null, users: { id: string, name: string }[] }) {
  const router = useRouter();
  
  const handleChange = async (e: React.ChangeEvent<HTMLSelectElement>) => {
    const val = e.target.value;
    await assignContact(contactId, val ? val : null);
    router.refresh();
  };

  return (
    <div className="flex items-center gap-2">
      <label className="text-sm text-gray-600 font-medium">Assign to:</label>
      <select 
        value={assignedToId || ''} 
        onChange={handleChange}
        className="text-sm border border-gray-300 rounded px-2 py-1 outline-none bg-white"
      >
        <option value="">Unassigned</option>
        {users.map(u => (
          <option key={u.id} value={u.id}>{u.name}</option>
        ))}
      </select>
    </div>
  );
}
