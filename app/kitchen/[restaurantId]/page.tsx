import KitchenPortal from './KitchenPortal';

export default async function KitchenPage({ params }: { params: Promise<{ restaurantId: string }> }) {
  const { restaurantId } = await params;
  return <KitchenPortal restaurantId={restaurantId} />;
}
