# LocalBite

A Next.js App Router starter for a neighborhood restaurant ordering app. It includes a customer storefront, Supabase email/password auth, merchant kitchen queue, server-priced PayMongo checkout, a signed payment webhook, Realtime order updates, and an RLS-protected PostGIS schema.

## Local setup

1. Install Node.js 20.9+ and create a Supabase project.
2. Copy `.env.example` to `.env.local` and fill in the values. Never expose `SUPABASE_SERVICE_ROLE_KEY`, PayMongo secret keys, or the webhook secret to browser code.
3. Install and start the app:

   ```bash
   npm install
   npm run dev
   ```

4. Apply `supabase/migrations/20261201000000_localbite.sql` in the Supabase SQL Editor (or with the Supabase CLI).
5. In Supabase Auth, configure the site URL and redirect URLs for your local and deployed app.
6. In PayMongo, create a webhook pointing to `https://YOUR_HOST/api/paymongo/webhook`, subscribe to `checkout_session.payment.paid`, and set the signing secret as `PAYMONGO_WEBHOOK_SECRET`.

## Merchant setup

New accounts receive the `customer` role automatically. Promote a trusted account to merchant in the Supabase SQL editor, then create its restaurant and menu rows. Do not let users choose their role during public signup.

```sql
update public.profiles set role = 'merchant' where id = 'AUTH_USER_UUID';
```

Open the kitchen view at `/kitchen/RESTAURANT_UUID` while signed in as the restaurant owner. RLS only exposes that restaurant's orders to its owner. Merchant order status changes are validated in a database function; the client cannot update order fields directly.

## Payment and order integrity

Checkout authenticates the Supabase user, accepts only menu item IDs and quantities, verifies that items belong to the selected open restaurant, loads current prices from the database, and computes the amount on the server. Orders remain `UNPAID` until a PayMongo webhook with a valid, time-limited signature confirms payment. Do not use the success redirect as proof of payment.

The app currently implements PayMongo checkout and order tracking. Courier booking is not enabled yet; configure and validate a delivery-provider integration before accepting delivery orders operationally.

## Distance queries

Restaurants have a PostGIS `geography(Point, 4326)` generated from longitude/latitude and a GiST index. Use `ST_DWithin(location, ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography, radius_meters)` in a server-side query/RPC to filter by radius.

## Important production tasks

- Configure HTTPS, production URLs, Supabase Auth email templates, and PayMongo live credentials/webhook.
- Add rate limiting, order cancellation/refund handling, delivery fee/tax rules, and operational monitoring.
- Promote merchant/admin roles only through a trusted process. The SQL migration intentionally provides no client policy to edit profiles or roles.
- Test the migration and webhook against a Supabase/PayMongo sandbox before launch.
