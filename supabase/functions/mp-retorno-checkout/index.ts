import { corsHeaders } from "../_shared/mp.ts";

const FALLBACK_APP_URL = "https://alugapp.vercel.app";

function resolveSafeRedirectBase(): string {
  const raw = (Deno.env.get("APP_PUBLIC_URL") ?? FALLBACK_APP_URL).trim().replace(/\/+$/, "");
  if (raw.startsWith("https://")) {
    return raw;
  }
  if (raw.startsWith("http://localhost:") || raw === "http://localhost") {
    return raw;
  }
  return FALLBACK_APP_URL;
}

/**
 * Zero Trust Return Bounce (--no-verify-jwt):
 * Recebe o retorno do Checkout Pro do Mercado Pago, descarta 100% dos parâmetros
 * de query string (?collection_id, payment_id, external_reference, order_id, etc.)
 * e devolve HTTP 303 apontando para a URL raiz limpa do aplicativo.
 */
Deno.serve((req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  const destino = `${resolveSafeRedirectBase()}/`;

  return new Response(null, {
    status: 303,
    headers: {
      Location: destino,
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store, no-cache, must-revalidate, private",
      Pragma: "no-cache",
      "X-Content-Type-Options": "nosniff",
    },
  });
});
