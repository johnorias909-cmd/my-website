import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';

export const runtime = 'nodejs';

function verifyPayMongoSignature(rawBody: string, header: string | null): boolean {
  const secret = process.env.PAYMONGO_WEBHOOK_SECRET;
  if (!secret || !header) return false;
  const parts = Object.fromEntries(header.split(',').map((part) => {
    const separator = part.indexOf('=');
    return separator === -1 ? ['', ''] : [part.slice(0, separator).trim(), part.slice(separator + 1).trim()];
  }));
  const timestamp = parts.t;
  const candidate = process.env.PAYMONGO_SECRET_KEY?.startsWith('sk_live_') ? parts.li : parts.te;
  if (!timestamp || !candidate || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  const expectedBuffer = Buffer.from(expected, 'hex');
  const candidateBuffer = Buffer.from(candidate, 'hex');
  return expectedBuffer.length === candidateBuffer.length && timingSafeEqual(expectedBuffer, candidateBuffer);
}

export async function POST(request: Request) {
  const rawBody = await request.text();
  if (!verifyPayMongoSignature(rawBody, request.headers.get('Paymongo-Signature'))) return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 401 });
  let payload: any;
  try { payload = JSON.parse(rawBody); } catch { return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 }); }

  const event = payload?.data?.attributes;
  if (event?.type !== 'checkout_session.payment.paid') return NextResponse.json({ received: true });
  const sessionAttributes = event?.data?.attributes;
  const orderId = sessionAttributes?.reference_number;
  const paymentId = event?.data?.id;
  if (typeof orderId !== 'string' || typeof paymentId !== 'string') return NextResponse.json({ error: 'Payment event is missing its order reference.' }, { status: 400 });

  try {
    const admin = createAdminClient();
    const { error } = await admin.from('orders').update({ status: 'PENDING', payment_reference: paymentId }).eq('id', orderId).eq('status', 'UNPAID');
    if (error) {
      console.error('Could not update paid LocalBite order', error);
      return NextResponse.json({ error: 'Could not update order.' }, { status: 500 });
    }
    return NextResponse.json({ received: true });
  } catch (error) {
    console.error('PayMongo webhook error', error);
    return NextResponse.json({ error: 'Webhook processing failed.' }, { status: 500 });
  }
}
