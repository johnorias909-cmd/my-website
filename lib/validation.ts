import { z } from 'zod';

export const checkoutSchema = z.object({
  restaurantId: z.string().uuid(),
  items: z.array(z.object({ menuItemId: z.string().uuid(), quantity: z.number().int().min(1).max(20) })).min(1).max(50),
  deliveryAddress: z.string().trim().min(5).max(500),
}).strict();

export const orderStatusSchema = z.object({ orderId: z.string().uuid(), status: z.enum(['ACCEPTED', 'PREPARING', 'READY', 'DELIVERED', 'CANCELLED']) }).strict();
