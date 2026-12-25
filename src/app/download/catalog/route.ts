import { serveDownload } from '@/server/download';
import { exportCatalog } from '@/server/exports';

/** The WhatsApp catalog sheet, in the format Meta's Commerce Manager reads. */
export const GET = () => serveDownload('products.manage', exportCatalog);
