import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default async function PazCancelacionPage({
  searchParams,
}: {
  searchParams: Promise<{ clientTransactionId?: string; clientTxId?: string; reference?: string }>;
}) {
  const params = await searchParams;
  const tx = params.clientTransactionId || params.clientTxId || params.reference || '';
  const query = tx
    ? `?cancelled=1&clientTransactionId=${encodeURIComponent(tx)}`
    : '?cancelled=1';
  redirect(`/paz-en-la-mesa/confirmacion${query}`);
}
