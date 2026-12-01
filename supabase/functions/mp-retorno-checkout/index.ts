import { corsHeaders } from "../_shared/mp.ts";

const FALLBACK_APP_URL = "https://alugapp.vercel.app";

/** Página estática (public/retorno-pagamento.html) que reabre o app Android por deep link. */
const PAGINA_RETORNO_APP = "/retorno-pagamento.html";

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
 * e devolve HTTP 303 apontando para um destino fixo e limpo:
 *  - checkout aberto pelo site  → raiz do app web;
 *  - checkout aberto pelo app Android (?origem=app) → /retorno-pagamento.html, que
 *    reabre o app (com.alugapp.app://pagamento-retorno). Supabase serve HTML das Edge
 *    Functions como text/plain, por isso a página fica no site e não aqui.
 * O único parâmetro lido é `origem`, comparado com um valor literal.
 */
Deno.serve((req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  const origemApp = new URL(req.url).searchParams.get("origem") === "app";
  const destino = `${resolveSafeRedirectBase()}${origemApp ? PAGINA_RETORNO_APP : "/"}`;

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
