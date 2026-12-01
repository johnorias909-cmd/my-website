import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { checkoutSchema } from '@/lib/validation';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return NextResponse.json({ error: 'Sign in to place an order.' }, { status: 401 });

    const parsed = checkoutSchema.safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({ error: 'Invalid order details.', details: parsed.error.flatten() }, { status: 400 });
    const { restaurantId, items, deliveryAddress } = parsed.data;
    const quantities = new Map<string, number>();
    for (const item of items) quantities.set(item.menuItemId, (quantities.get(item.menuItemId) ?? 0) + item.quantity);
    if ([...quantities.values()].some((quantity) => quantity > 20)) return NextResponse.json({ error: 'Maximum quantity per menu item is 20.' }, { status: 400 });

    const [{ data: restaurant, error: restaurantError }, { data: menuItems, error: menuError }] = await Promise.all([
      supabase.from('restaurants').select('id,name,is_open').eq('id', restaurantId).maybeSingle(),
      supabase.from('menu_items').select('id,restaurant_id,name,price,is_available').in('id', [...quantities.keys()]),
    ]);
    if (restaurantError || menuError) return NextResponse.json({ error: 'Could not validate this order.' }, { status: 500 });
    if (!restaurant || !restaurant.is_open) return NextResponse.json({ error: 'This kitchen is currently closed.' }, { status: 400 });
    if (!menuItems || menuItems.length !== quantities.size || menuItems.some((item) => item.restaurant_id !== restaurantId || !item.is_available)) return NextResponse.json({ error: 'One or more selected items are unavailable.' }, { status: 400 });

    const lines = menuItems.map((item) => {
      const priceCents = Math.round(Number(item.price) * 100);
      return { id: item.id, name: item.name, qty: quantities.get(item.id)!, price: priceCents / 100, amountCents: priceCents * quantities.get(item.id)! };
    });
    const totalCents = lines.reduce((sum, line) => sum + line.amountCents, 0);
    if (!Number.isSafeInteger(totalCents) || totalCents <= 0) return NextResponse.json({ error: 'Order total is invalid.' }, { status: 400 });

    const { data: order, error: insertError } = await supabase.from('orders').insert({
      customer_id: user.id,
      restaurant_id: restaurantId,
      items: lines.map(({ id, name, qty, price }) => ({ id, name, qty, price })),
      total_amount: totalCents / 100,
      delivery_address: deliveryAddress,
      status: 'UNPAID',
    }).select('id').single();
    if (insertError || !order) return NextResponse.json({ error: 'Could not create your order.' }, { status: 400 });

    const secretKey = process.env.PAYMONGO_SECRET_KEY;
    const appUrl = process.env.NEXT_PUBLIC_APP_URL;
    if (!secretKey || !appUrl) return NextResponse.json({ error: 'Payment provider is not configured.' }, { status: 503 });
    const authHeader = Buffer.from(`${secretKey}:`).toString('base64');
    const paymentResponse = await fetch('https://api.paymongo.com/v1/checkout_sessions', {
      method: 'POST',
      headers: { Authorization: `Basic ${authHeader}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: { attributes: {
        send_email_receipt: true,
        show_description: true,
        description: `LocalBite order #${order.id.slice(0, 8)}`,
        line_items: lines.map((line) => ({ currency: 'PHP', amount: line.amountCents, name: line.name.slice(0, 120), quantity: line.qty })),
        payment_method_types: ['gcash', 'paymaya', 'qrph', 'card'],
        reference_number: order.id,
        success_url: `${appUrl.replace(/\/$/, '')}/?payment=success&order=${encodeURIComponent(order.id)}`,
        cancel_url: `${appUrl.replace(/\/$/, '')}/?payment=cancelled&order=${encodeURIComponent(order.id)}`,
      } } }),
    });
    const paymentData = await paymentResponse.json().catch(() => null);
    const checkoutUrl = paymentData?.data?.attributes?.checkout_url;
    if (!paymentResponse.ok || typeof checkoutUrl !== 'string') {
      console.error('PayMongo checkout creation failed', paymentData);
      return NextResponse.json({ error: 'Payment checkout could not be created. Your order remains unpaid; please retry.' }, { status: 502 });
    }
    return NextResponse.json({ checkoutUrl, orderId: order.id });
  } catch (error) {
    console.error('Checkout error', error);
    return NextResponse.json({ error: 'Checkout could not be started.' }, { status: 500 });
  }
}
