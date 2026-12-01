'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, ChefHat, Clock3, LoaderCircle, MapPin } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';

type KitchenOrder = { id: string; status: string; delivery_address: string; total_amount: string | number; items: { name: string; qty: number; note?: string }[]; created_at: string };
const activeStatuses = ['PENDING', 'ACCEPTED', 'PREPARING', 'READY'];
const nextAction: Record<string, { status: string; label: string }> = {
  PENDING: { status: 'ACCEPTED', label: 'Accept order' },
  ACCEPTED: { status: 'PREPARING', label: 'Start preparing' },
  PREPARING: { status: 'READY', label: 'Mark ready' },
};

export default function KitchenPortal({ restaurantId }: { restaurantId: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [orders, setOrders] = useState<KitchenOrder[]>([]);
  const [userEmail, setUserEmail] = useState('');
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  const loadOrders = useCallback(async () => {
    const { data, error } = await supabase.from('orders').select('id,status,delivery_address,total_amount,items,created_at').eq('restaurant_id', restaurantId).in('status', activeStatuses).order('created_at', { ascending: true });
    if (error) setNotice(error.message);
    else setOrders((data ?? []) as KitchenOrder[]);
    setLoading(false);
  }, [restaurantId, supabase]);

  useEffect(() => {
    void supabase.auth.getUser().then(({ data }) => setUserEmail(data.user?.email ?? ''));
    void loadOrders();
    const channel = supabase.channel(`kitchen-orders-${restaurantId}`).on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: `restaurant_id=eq.${restaurantId}` }, () => void loadOrders()).subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [loadOrders, restaurantId, supabase]);

  async function advance(order: KitchenOrder) {
    const action = nextAction[order.status];
    if (!action) return;
    setWorking(order.id); setNotice('');
    const response = await fetch('/api/orders/status', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderId: order.id, status: action.status }) });
    const result = await response.json();
    if (!response.ok) setNotice(result.error ?? 'Could not update the order.');
    await loadOrders(); setWorking(null);
  }

  return <main className="mx-auto min-h-screen max-w-5xl px-4 py-8 sm:px-6"><header className="mb-8 flex items-center justify-between border-b border-orange-100 pb-5"><a href="/" className="flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-2xl bg-orange-600 text-white"><ChefHat/></span><span><strong className="block text-xl font-black">LocalBite Kitchen</strong><span className="text-sm text-stone-500">{userEmail || 'Live order queue'}</span></span></a><span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800">LIVE QUEUE</span></header><div className="mb-6"><p className="text-sm font-bold uppercase tracking-widest text-orange-700">Merchant workspace</p><h1 className="mt-1 text-3xl font-black">Kitchen tickets</h1><p className="mt-2 text-stone-600">Paid orders appear here automatically. Advance each ticket as your team prepares it.</p></div>{notice && <p role="status" className="mb-4 rounded-xl bg-orange-50 p-3 text-sm text-orange-900">{notice}</p>}{loading ? <div className="flex items-center gap-2 text-stone-500"><LoaderCircle className="animate-spin"/>Loading queue…</div> : orders.length === 0 ? <div className="rounded-3xl border border-dashed border-stone-300 bg-white p-10 text-center"><Check className="mx-auto text-emerald-600" size={30}/><h2 className="mt-3 font-bold">All caught up</h2><p className="mt-1 text-sm text-stone-500">New paid orders will show up here.</p></div> : <div className="grid gap-4 md:grid-cols-2">{orders.map((order) => <article key={order.id} className="rounded-3xl border border-stone-200 bg-white p-5 shadow-sm"><div className="flex items-start justify-between gap-3"><div><span className="rounded-full bg-orange-100 px-3 py-1 text-xs font-bold text-orange-800">{order.status}</span><h2 className="mt-3 text-lg font-black">Ticket #{order.id.slice(0, 8)}</h2></div><span className="text-right text-sm font-bold">₱{Number(order.total_amount).toFixed(2)}<span className="block text-xs font-normal text-stone-500">{new Date(order.created_at).toLocaleTimeString()}</span></span></div><p className="mt-3 flex gap-2 text-sm text-stone-600"><MapPin size={16} className="shrink-0"/>{order.delivery_address}</p><ul className="my-4 space-y-2 border-y border-stone-100 py-4 text-sm">{(order.items ?? []).map((item, index) => <li key={`${item.name}-${index}`}><strong>{item.qty}×</strong> {item.name}{item.note && <span className="text-stone-500"> — {item.note}</span>}</li>)}</ul><div className="flex items-center justify-between gap-3"><span className="flex items-center gap-1 text-xs text-stone-500"><Clock3 size={14}/>{Math.max(1, Math.round((Date.now() - new Date(order.created_at).getTime()) / 60000))} min ago</span>{nextAction[order.status] && <button disabled={working === order.id} onClick={() => void advance(order)} className="rounded-xl bg-stone-900 px-4 py-2.5 text-sm font-bold text-white hover:bg-orange-700 disabled:opacity-50">{working === order.id ? 'Updating…' : nextAction[order.status].label}</button>}</div></article>)}</div>}</main>;
}
