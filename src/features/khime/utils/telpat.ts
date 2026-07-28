import { toast } from 'sonner';

export function telpatInviteUrl(jamId: string) {
  const id = jamId.trim().toUpperCase();
  return `${window.location.origin}/?jam=${encodeURIComponent(id)}`;
}

export function copyTelpatCode(jamId: string) {
  const id = jamId.trim().toUpperCase();
  if (!id) return Promise.resolve();
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(id).then(() => {
      toast.success('کد تِلپَت کپی شد!');
    });
  }
  toast.message('Copy not available', { description: id });
  return Promise.resolve();
}

export function copyTelpatInviteLink(jamId: string) {
  const id = jamId.trim().toUpperCase();
  if (!id) return Promise.resolve();
  const url = telpatInviteUrl(id);
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(url).then(() => {
      toast.success('لینک دعوت کپی شد!');
    });
  }
  toast.message('Copy not available', { description: url });
  return Promise.resolve();
}
