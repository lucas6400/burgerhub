/**
 * Cliente que cola um LINK do Google Maps / Waze em vez de mandar a localização do WhatsApp: abre o link, acha a
 * coordenada e o bot trata como se fosse o pino (taxa, endereço, quadra). Só segue links de domínios do Google/Waze
 * (o texto vem de um cliente qualquer: nunca busca uma URL arbitrária).
 */
const ALLOWED_HOSTS = new Set([
  "maps.app.goo.gl",
  "goo.gl",
  "g.co",
  "share.google",
  "maps.google.com",
  "www.google.com",
  "google.com",
  "www.google.com.br",
  "google.com.br",
  "waze.com",
  "www.waze.com",
  "ul.waze.com",
]);
const MAX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 4_000;
const GEOHASH_ALPHABET = "0123456789bcdefghjkmnpqrstuvwxyz";

export interface MapPoint {
  lat: number;
  lng: number;
}

const URL_RE = /https?:\/\/[^\s<>"']+/i;

/** Primeiro link de mapa permitido do texto (null se não houver). */
export function findMapLink(text: string): string | null {
  const m = URL_RE.exec(text);
  if (!m) return null;
  try {
    const url = new URL(m[0].replace(/[).,;!?]+$/, ""));
    return url.protocol.startsWith("http") && ALLOWED_HOSTS.has(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
}

const inBrazil = (p: MapPoint): boolean => p.lat > -34 && p.lat < 6 && p.lng > -74 && p.lng < -28;

/** Decodifica um geohash (links curtos do Waze: waze.com/ul/h<geohash>). */
function decodeGeohash(hash: string): MapPoint | null {
  let even = true;
  const lat = [-90, 90];
  const lng = [-180, 180];
  for (const ch of hash.toLowerCase()) {
    const idx = GEOHASH_ALPHABET.indexOf(ch);
    if (idx < 0) return null;
    for (let bit = 4; bit >= 0; bit--) {
      const range = even ? lng : lat;
      const mid = (range[0] + range[1]) / 2;
      if ((idx >> bit) & 1) range[0] = mid;
      else range[1] = mid;
      even = !even;
    }
  }
  return { lat: (lat[0] + lat[1]) / 2, lng: (lng[0] + lng[1]) / 2 };
}

/** Coordenada escrita na própria URL (vários formatos do Google e do Waze); null se não houver. */
export function coordsFromUrl(raw: string): MapPoint | null {
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    /* URL com % solto: usa como está */
  }
  const patterns = [
    /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/, // dados do lugar (pino exato do estabelecimento/endereço)
    /@(-?\d+\.\d+),(-?\d+\.\d+)/, // centro do mapa
    /[?&](?:q|ll|query|destination|center|daddr|saddr)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/,
  ];
  for (const re of patterns) {
    const m = re.exec(decoded);
    if (m) {
      const p = { lat: Number(m[1]), lng: Number(m[2]) };
      if (inBrazil(p)) return p;
    }
  }
  const hash = /waze\.com\/ul\/h([0-9a-z]{6,12})/i.exec(decoded);
  if (hash) {
    const p = decodeGeohash(hash[1]);
    if (p && inBrazil(p)) return p;
  }
  return null;
}

export interface ResolvedMapLink {
  /** Coordenada exata (links com @lat,lng, !3d!4d, ll=…, geohash do Waze). */
  point: MapPoint | null;
  /** Endereço ESCRITO do link ("Nome do lugar - 103 norte, avenida LO 2, …"): os links curtos do Google só trazem isso. */
  addressText: string | null;
}

/** Texto de busca (?q=) do link quando NÃO é uma coordenada. */
function addressFromQuery(raw: string): string | null {
  try {
    const q = new URL(raw).searchParams.get("q")?.trim();
    return q && !/^-?\d+\.\d+\s*,\s*-?\d+\.\d+$/.test(q) && q.length >= 8 ? q.slice(0, 250) : null;
  } catch {
    return null;
  }
}

/**
 * Abre o link (seguindo os redirecionamentos dos links curtos, só entre domínios permitidos) e devolve a coordenada,
 * quando o link tem uma, e/ou o endereço escrito dele. null = não é link de mapa ou não deu pra abrir.
 */
export async function resolveMapLink(text: string): Promise<ResolvedMapLink | null> {
  let current = findMapLink(text);
  let addressText: string | null = null;
  for (let hop = 0; current && hop <= MAX_REDIRECTS; hop++) {
    const point = coordsFromUrl(current);
    if (point) return { point, addressText };
    addressText = addressFromQuery(current) ?? addressText;
    try {
      const res = await fetch(current, {
        redirect: "manual",
        headers: { "User-Agent": "Mozilla/5.0 (compatible; BurgerHub)" },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      const location = res.headers.get("location");
      if (!location) break;
      const next = new URL(location, current);
      current = ALLOWED_HOSTS.has(next.hostname) ? next.toString() : null;
    } catch {
      break;
    }
  }
  return addressText ? { point: null, addressText } : null;
}
