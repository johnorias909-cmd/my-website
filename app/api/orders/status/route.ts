import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { orderStatusSchema } from '@/lib/validation';

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return NextResponse.json({ error: 'Sign in required.' }, { status: 401 });
  const parsed = orderStatusSchema.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json({ error: 'Invalid order status update.' }, { status: 400 });
  const { orderId, status } = parsed.data;
  const { error } = await supabase.rpc('advance_order_status', { target_order_id: orderId, next_status: status });
  if (error) {
    const forbidden = error.message.toLowerCase().includes('not authorized');
    return NextResponse.json({ error: forbidden ? 'You are not authorized to update this order.' : error.message }, { status: forbidden ? 403 : 400 });
  }
  return NextResponse.json({ updated: true });
}
