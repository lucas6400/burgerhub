import crypto from "node:crypto";

const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
  throw new Error(
    "JWT_SECRET não configurado. Defina essa variável de ambiente antes de iniciar a API.",
  );
}

export const env = {
  port: Number(process.env.PORT ?? 3333),
  jwtSecret,
  jwtExpiresIn: "12h" as const,
  // Segredo separado do de staff (derivado do mesmo JWT_SECRET, sem exigir nova
  // variável de ambiente) — um token de cliente nunca verifica com sucesso como
  // token de staff, e vice-versa, mesmo em rotas que só checam requireAuth sem
  // conferir o papel (ex.: customers.routes.ts).
  customerJwtSecret: crypto.createHmac("sha256", jwtSecret).update("customer-auth-v1").digest("hex"),
  customerJwtExpiresIn: "30d" as const,
  // Infraestrutura de WhatsApp da PLATAFORMA (invisível para o tenant).
  // O lojista só escaneia o QR Code — toda a configuração fica aqui.
  whatsapp: {
    serverUrl: process.env.WA_SERVER_URL ?? "",
    apiKey: process.env.WA_SERVER_KEY ?? "",
    /** URL pública desta API, usada para receber webhooks de mensagens. */
    publicApiUrl: process.env.PUBLIC_API_URL ?? `http://localhost:${process.env.PORT ?? 3333}`,
    /** Modo demonstração: simula conexão sem servidor de WhatsApp real. */
    mock: process.env.WA_MOCK === "true",
  },
  mercadoPago: {
    /** Modo demonstração: simula Pix/cartão sem conta Mercado Pago real. */
    mock: process.env.MP_MOCK === "true",
    // Credenciais da APLICAÇÃO BurgerHub no Mercado Pago Developers (diferente
    // do Access Token de cada loja) — habilitam "Conectar com Mercado Pago"
    // em 1 clique via OAuth em vez do lojista colar token manualmente.
    oauthClientId: process.env.MP_OAUTH_CLIENT_ID ?? "",
    oauthClientSecret: process.env.MP_OAUTH_CLIENT_SECRET ?? "",
  },
  // E-mail transacional (recuperação de senha). Sem RESEND_API_KEY configurada,
  // roda em modo demonstração: o link só é registrado no log do servidor.
  email: {
    apiKey: process.env.RESEND_API_KEY ?? "",
    from: process.env.EMAIL_FROM ?? "BurgerHub <onboarding@resend.dev>",
  },
  publicWebUrl: process.env.PUBLIC_WEB_URL ?? "http://localhost:5173",
  /** URL pública desta API — usada em callbacks OAuth (Mercado Pago) e webhooks. */
  publicApiUrl: process.env.PUBLIC_API_URL ?? `http://localhost:${process.env.PORT ?? 3333}`,
  // Notificação push (Web Push) de pedido novo — sem essas chaves, o envio é
  // silenciosamente pulado (dev local sem configurar não quebra nada).
  vapid: {
    publicKey: process.env.VAPID_PUBLIC_KEY ?? "",
    privateKey: process.env.VAPID_PRIVATE_KEY ?? "",
    subject: process.env.VAPID_SUBJECT ?? "mailto:contato@burgerhub.app",
  },
  // Reconhecimento de produto por IA no primeiro contato do bot de WhatsApp
  // (Claude/Anthropic). Sem ANTHROPIC_API_KEY, o bot cai no comportamento
  // padrão (sem IA) — nunca trava o pedido por falta de chave.
  anthropic: {
    apiKey: process.env.ANTHROPIC_API_KEY ?? "",
    // Configurável por env var pra trocar de modelo sem deploy de código; o valor
    // default é o que já estava hardcoded nos 3 arquivos que chamam a Anthropic.
    modelHaiku: process.env.ANTHROPIC_MODEL_HAIKU ?? "claude-haiku-4-5",
    modelSonnet: process.env.ANTHROPIC_MODEL_SONNET ?? "claude-sonnet-5",
    // Modelo FIXO pra decidir o pedido na conversa do bot. Vazio = automático: Sonnet só nas mensagens que
    // mexem no carrinho e Haiku no resto (ver pickExecutorModel), com o Sonnet refazendo o turno se o Haiku
    // responder sem chamar ferramenta. Fixar o Sonnet em toda mensagem custa ≈6x por resposta.
    modelExecutor: process.env.ANTHROPIC_MODEL_EXECUTOR ?? "",
  },
  // Google Maps Geocoding (opcional): descobre a QUADRA de um pino ("Q. 603 N") com o endereço oficial do Google, bem mais
  // completo que o OpenStreetMap em Palmas. Sem GOOGLE_MAPS_API_KEY o sistema usa a tabela local de quadras.
  google: {
    mapsApiKey: process.env.GOOGLE_MAPS_API_KEY ?? "",
  },
  // Transcrição de áudio do WhatsApp (Google Gemini). Sem GEMINI_API_KEY o bot só avisa que não ouve áudio.
  gemini: {
    apiKey: process.env.GEMINI_API_KEY ?? "",
    // O Google tirou o 2.5-flash das contas/chaves novas (404 "no longer available to new users") — foi o que parou os áudios.
    model: process.env.GEMINI_MODEL ?? "gemini-3.8-flash",
  },
};
