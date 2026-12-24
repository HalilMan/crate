import { DownloadsPage } from '../pages/DownloadsPage';

export function TransferDrawer({
  open,
  inline = false,
}: {
  open: boolean;
  onClose?: () => void;
  inline?: boolean;
}) {
  if (!open && !inline) return null;
  return <DownloadsPage />;
}
