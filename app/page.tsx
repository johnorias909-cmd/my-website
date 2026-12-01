'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, ChefHat, Clock3, LogOut, MapPin, Plus, ShoppingBag } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';

type Restaurant = { id: string; name: string; category: string; address: string; prep_time_mins: number; is_open: boolean };
type MenuItem = { id: string; restaurant_id: string; name: string; description: string | null; price: string | number; is_available: boolean };
type CartLine = { item: MenuItem; quantity: number };
type Order = { id: string; status: string; delivery_address: string; total_amount: string | number; courier_tracking_url: string | null; items: { name: string; qty: number; price: number }[]; created_at: string };

const money = (value: number) => new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(value);

export default function HomePage() {
  const supabase = useMemo(() => createClient(), []);
  const [user, setUser] = useState<{ id: string; email?: string } | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [restaurant, setRestaurant] = useState<Restaurant | null>(null);
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const loadRestaurants = useCallback(async () => {
    const { data } = await supabase.from('restaurants').select('id,name,category,address,prep_time_mins,is_open').eq('is_open', true).order('name');
    if (data) setRestaurants(data as Restaurant[]);
  }, [supabase]);

  const loadOrders = useCallback(async (customerId: string) => {
    const { data } = await supabase.from('orders').select('id,status,delivery_address,total_amount,courier_tracking_url,items,created_at').eq('customer_id', customerId).order('created_at', { ascending: false }).limit(5);
    if (data) setOrders(data as Order[]);
  }, [supabase]);

  useEffect(() => {
    void loadRestaurants();
    void supabase.auth.getUser().then(({ data }) => {
      if (data.user) {
        setUser({ id: data.user.id, email: data.user.email });
        void loadOrders(data.user.id);
      }
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      const nextUser = session?.user ? { id: session.user.id, email: session.user.email } : null;
      setUser(nextUser);
      if (nextUser) void loadOrders(nextUser.id);
      else { setOrders([]); setAddress(''); }
    });
    return () => listener.subscription.unsubscribe();
  }, [loadOrders, loadRestaurants, supabase]);

  useEffect(() => {
    if (!user) return;
    const channel = supabase.channel(`customer-orders-${user.id}`).on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: `customer_id=eq.${user.id}` }, () => void loadOrders(user.id)).subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [loadOrders, supabase, user]);

  async function authenticate(signUp: boolean) {
    setBusy(true); setNotice('');
    const result = signUp
      ? await supabase.auth.signUp({ email, password })
      : await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (result.error) { setNotice(result.error.message); return; }
    if (signUp && !result.data.session) setNotice('Check your email to confirm your account, then sign in.');
  }

  async function openRestaurant(next: Restaurant) {
    setRestaurant(next); setCart([]); setNotice('');
    const { data, error } = await supabase.from('menu_items').select('id,restaurant_id,name,description,price,is_available').eq('restaurant_id', next.id).eq('is_available', true).order('name');
    if (error) setNotice(error.message);
    setMenu((data ?? []) as MenuItem[]);
  }

  function addItem(item: MenuItem) {
    setCart((current) => {
      const line = current.find((entry) => entry.item.id === item.id);
      return line ? current.map((entry) => entry.item.id === item.id ? { ...entry, quantity: entry.quantity + 1 } : entry) : [...current, { item, quantity: 1 }];
    });
  }

  function changeQuantity(itemId: string, delta: number) {
    setCart((current) => current.map((line) => line.item.id === itemId ? { ...line, quantity: line.quantity + delta } : line).filter((line) => line.quantity > 0));
  }

  const cartTotal = cart.reduce((sum, line) => sum + Number(line.item.price) * line.quantity, 0);

  async function checkout() {
    if (!user) { setNotice('Sign in before placing an order.'); return; }
    if (!restaurant || cart.length === 0 || !address.trim()) { setNotice('Choose menu items and enter a delivery address.'); return; }
    setBusy(true); setNotice('');
    try {
      const response = await fetch('/api/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ restaurantId: restaurant.id, items: cart.map(({ item, quantity }) => ({ menuItemId: item.id, quantity })), deliveryAddress: address.trim() }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Checkout could not be started.');
      window.location.assign(result.checkoutUrl);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Checkout failed.');
      setBusy(false);
    }
  }

  return <main className="mx-auto min-h-screen max-w-6xl px-4 py-8 sm:px-6">
    <header className="mb-8 flex flex-wrap items-center justify-between gap-4 border-b border-orange-100 pb-5">
      <a href="/" className="flex items-center gap-3"><span className="grid h-12 w-12 place-items-center rounded-2xl bg-orange-600 text-white"><ChefHat size={27} /></span><span><strong className="block text-2xl font-black tracking-tight text-orange-700">LocalBite</strong><span className="text-sm text-stone-500">Good food from around the corner</span></span></a>
      {user ? <div className="flex items-center gap-3 text-sm"><span className="hidden text-stone-600 sm:inline">{user.email}</span><button className="flex items-center gap-2 rounded-xl border border-stone-200 px-3 py-2 hover:bg-white" onClick={() => void supabase.auth.signOut()}><LogOut size={16}/> Sign out</button></div> : <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); void authenticate(false); }}><input aria-label="Email" type="email" required placeholder="Email" value={email} onChange={(event) => setEmail(event.target.value)} className="w-40 rounded-xl border border-stone-200 bg-white px-3 py-2 text-sm"/><input aria-label="Password" type="password" required minLength={6} placeholder="Password" value={password} onChange={(event) => setPassword(event.target.value)} className="w-36 rounded-xl border border-stone-200 bg-white px-3 py-2 text-sm"/><button disabled={busy} className="rounded-xl bg-stone-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Sign in</button><button type="button" disabled={busy} onClick={() => void authenticate(true)} className="rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm font-semibold">Create account</button></form>}
    </header>
    {notice && <p role="status" className="mb-5 rounded-xl border border-orange-200 bg-orange-50 p-3 text-sm text-orange-900">{notice}</p>}
    {orders.length > 0 && <section className="mb-8 rounded-3xl border border-orange-200 bg-orange-50 p-5 sm:p-6"><div className="mb-3 flex items-center gap-2 text-orange-800"><ShoppingBag size={18}/><h2 className="font-bold">Your recent orders</h2></div><div className="grid gap-3 md:grid-cols-2">{orders.map((order) => <article key={order.id} className="rounded-2xl bg-white p-4"><div className="flex items-center justify-between gap-3"><strong>Order #{order.id.slice(0, 8)}</strong><span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800">{order.status}</span></div><p className="mt-2 text-sm text-stone-600">{order.delivery_address} · {money(Number(order.total_amount))}</p>{order.courier_tracking_url && <a className="mt-2 inline-block text-sm font-semibold text-orange-700 underline" href={order.courier_tracking_url} target="_blank" rel="noreferrer">Track delivery</a>}</article>)}</div></section>}
    <section className="mb-8 overflow-hidden rounded-[2rem] bg-stone-900 px-6 py-10 text-white sm:px-10 sm:py-14"><p className="mb-3 text-sm font-bold uppercase tracking-[.2em] text-orange-300">Made nearby. Delivered with care.</p><h1 className="max-w-2xl text-4xl font-black leading-tight sm:text-5xl">Your neighborhood&apos;s next great meal.</h1><p className="mt-4 max-w-xl text-stone-300">Discover local kitchens, order fresh favorites, and follow your order as it&apos;s prepared.</p></section>
    {!restaurant ? <section><div className="mb-4 flex items-end justify-between"><div><p className="text-sm font-bold uppercase tracking-widest text-orange-700">Local kitchens</p><h2 className="mt-1 text-2xl font-black">Open near you</h2></div><span className="text-sm text-stone-500">{restaurants.length} available</span></div>{restaurants.length === 0 ? <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-8 text-center text-stone-600">No open kitchens yet. Add a restaurant and menu in your Supabase project to get started.</div> : <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{restaurants.map((entry) => <button key={entry.id} onClick={() => void openRestaurant(entry)} className="group rounded-3xl border border-stone-200 bg-white p-5 text-left shadow-sm transition hover:-translate-y-1 hover:border-orange-300 hover:shadow-md"><span className="inline-flex rounded-full bg-orange-50 px-3 py-1 text-xs font-bold uppercase tracking-wide text-orange-700">{entry.category}</span><h3 className="mt-4 text-xl font-black">{entry.name}</h3><p className="mt-2 flex items-start gap-2 text-sm text-stone-500"><MapPin className="mt-0.5 shrink-0" size={15}/>{entry.address}</p><p className="mt-4 flex items-center gap-2 text-sm font-semibold text-stone-700"><Clock3 size={15}/>About {entry.prep_time_mins} min prep <ArrowRight className="ml-auto text-orange-600" size={17}/></p></button>)}</div>}</section> : <section><button onClick={() => { setRestaurant(null); setMenu([]); setCart([]); }} className="mb-5 inline-flex items-center gap-2 text-sm font-bold text-orange-700"><ArrowLeft size={16}/> All kitchens</button><div className="grid items-start gap-6 lg:grid-cols-[1fr_350px]"><div><p className="text-sm font-bold uppercase tracking-widest text-orange-700">{restaurant.category}</p><h2 className="mb-5 mt-1 text-3xl font-black">{restaurant.name}</h2><div className="grid gap-3">{menu.map((item) => <article key={item.id} className="flex items-center justify-between gap-4 rounded-2xl border border-stone-200 bg-white p-4"><div><h3 className="font-bold">{item.name}</h3>{item.description && <p className="mt-1 text-sm text-stone-500">{item.description}</p>}<p className="mt-2 text-sm font-bold text-orange-700">{money(Number(item.price))}</p></div><button aria-label={`Add ${item.name}`} onClick={() => addItem(item)} className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-orange-600 text-white hover:bg-orange-700"><Plus size={19}/></button></article>)}{menu.length === 0 && <p className="rounded-2xl bg-white p-5 text-stone-500">No available menu items at this kitchen.</p>}</div></div><aside className="rounded-3xl border border-stone-200 bg-white p-5 shadow-sm"><h3 className="text-lg font-black">Your basket</h3><label className="mt-4 block text-sm font-semibold">Delivery address<input value={address} onChange={(event) => setAddress(event.target.value)} placeholder="Street, city, unit" className="mt-2 w-full rounded-xl border border-stone-200 px-3 py-2 text-sm font-normal"/></label>{cart.length === 0 ? <p className="my-5 text-sm text-stone-500">Add something delicious to begin.</p> : <ul className="my-4 space-y-3 border-y border-stone-100 py-4">{cart.map(({ item, quantity }) => <li key={item.id} className="flex items-center justify-between gap-2 text-sm"><span className="min-w-0"><span className="block truncate font-semibold">{item.name}</span><span className="text-stone-500">{money(Number(item.price) * quantity)}</span></span><span className="flex items-center gap-2"><button onClick={() => changeQuantity(item.id, -1)} className="grid h-7 w-7 place-items-center rounded-lg border" aria-label={`Remove one ${item.name}`}>−</button><span>{quantity}</span><button onClick={() => changeQuantity(item.id, 1)} className="grid h-7 w-7 place-items-center rounded-lg border" aria-label={`Add one ${item.name}`}>+</button></span></li>)}</ul>}<div className="flex justify-between font-black"><span>Estimated total</span><span>{money(cartTotal)}</span></div><p className="mt-1 text-xs text-stone-500">Final amount is recalculated from the live menu at checkout.</p><button disabled={busy || cart.length === 0} onClick={() => void checkout()} className="mt-4 w-full rounded-xl bg-emerald-700 px-4 py-3 font-bold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-stone-300">{busy ? 'Starting secure checkout…' : 'Pay with PayMongo'}</button></aside></div></section>}
    <footer className="mt-14 border-t border-orange-100 pt-5 text-center text-xs text-stone-500">LocalBite · A better bite, right around the corner.</footer>
  </main>;
}
