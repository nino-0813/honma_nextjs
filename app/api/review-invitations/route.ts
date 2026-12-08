import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { sendBrevoEmail } from '@/lib/brevo';
import { getBaseUrl } from '@/lib/site';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get('authorization') !== 'Bearer ' + process.env.CRON_SECRET)
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const templateId = Number(process.env.BREVO_REVIEW_TEMPLATE_ID);
  if (!Number.isInteger(templateId) || templateId < 1) return NextResponse.json({ enabled: false });
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key || !process.env.BREVO_API_KEY) return NextResponse.json({ error: 'Missing delivery settings' }, { status: 503 });
  const db = createClient(url, key, { auth: { persistSession: false } });
  const deadline = Date.now() + 40_000;
  let sent = 0;
  let failed = 0;
  do {
    const { data, error } = await db.rpc('claim_review_invitations', { batch_size: 5 });
    if (error) return NextResponse.json({ error: 'Queue unavailable' }, { status: 503 });
    if (!data?.length) break;
    await Promise.all(data.map(async (job: { order_id: string; email: string; name: string }) => {
      try {
        const result = await sendBrevoEmail({ templateId, to: [{ email: job.email, name: job.name || 'お客様' }],
          params: { name: job.name || 'お客様', review_url: getBaseUrl() + '/reviews/new' } });
        const { error } = await db.from('review_invitations').update({ sent_at: new Date().toISOString(), provider_id: result.messageId })
          .eq('order_id', job.order_id);
        if (error) throw error;
        sent++;
      } catch {
        // Leave an ambiguous provider outcome claimed for reconciliation before retry.
        console.error('Review invitation needs delivery reconciliation', job.order_id);
        failed++;
      }
    }));
  } while (Date.now() < deadline);
  return NextResponse.json({ sent, failed }, { status: failed ? 503 : 200 });
}
