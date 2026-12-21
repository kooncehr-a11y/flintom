import { redirect } from "next/navigation";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The short address printed on a spot's QR sticker. Signed-out visitors are sent to sign in first, then land here. */
export default async function SpotLink({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(UUID.test(id) ? `/new?spot=${id}` : "/new");
}
