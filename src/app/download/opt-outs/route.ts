import { serveDownload } from '@/server/download';
import { exportOptOuts } from '@/server/exports';

export const GET = () => serveDownload('contacts.export', exportOptOuts);
