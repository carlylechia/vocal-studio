const PACKS: Record<string, { credits: number; price: number; name: string }> = {
  starter: { credits: 60, price: 4.99, name: "Starter" },
  creator: { credits: 250, price: 14.99, name: "Creator" },
  pro: { credits: 900, price: 39.99, name: "Pro" },
};

/**
 * Creates a Stripe Checkout session when STRIPE_SECRET_KEY is configured.
 * The pack price and credit amount are resolved on the server, never trusted
 * from the client. Credits are added by the billing webhook after payment.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const pack = body && typeof body.packId === "string" ? PACKS[body.packId] : undefined;
  if (!pack) {
    return Response.json({ error: "Unknown credit pack" }, { status: 400 });
  }

  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    return Response.json({ error: "Billing is not configured" }, { status: 503 });
  }

  const origin = new URL(request.url).origin;
  const params = new URLSearchParams();
  params.append("mode", "payment");
  params.append("line_items[0][quantity]", "1");
  params.append("line_items[0][price_data][currency]", "usd");
  params.append("line_items[0][price_data][unit_amount]", String(Math.round(pack.price * 100)));
  params.append("line_items[0][price_data][product_data][name]", `${pack.name} · ${pack.credits} AI credits`);
  params.append("success_url", `${origin}/?credits=success&pack=${encodeURIComponent(body.packId)}`);
  params.append("cancel_url", `${origin}/?credits=cancel`);
  params.append("metadata[packId]", body.packId);
  params.append("metadata[credits]", String(pack.credits));

  const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: params,
  });

  if (!res.ok) {
    return Response.json({ error: "Checkout session could not be created" }, { status: 502 });
  }
  const json = (await res.json()) as { url?: string };
  if (!json.url) {
    return Response.json({ error: "Checkout session missing URL" }, { status: 502 });
  }
  return Response.json({ url: json.url });
}
