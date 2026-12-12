/**
 * Entrega só fecha com o pino do WhatsApp (endereço digitado erra a taxa). Quem insistia em escrever o endereço
 * ficava num loop de "me manda a localização" e desistia: na 2ª tentativa sem pino o bot chama um atendente.
 */

export const NO_PIN_TRIES_BEFORE_HANDOFF = 2;

const STREET_WORD_RE = /\b(rua|r\.|avenida|av\.?|alameda|al\.|travessa|rodovia|estrada|pra[cç]a|quadra|qd\.?|lote|condom[ií]nio|residencial|bairro|setor|jardim|apartamento|apto|bloco)(?![a-zà-ú])/i;
/** Endereço por quadra ("405 sul", "ARNO 41"). */
const QUADRA_RE = /\b\d{2,4}\s*(sul|norte)\b|\bar(no|so|ne|se)\s*\d+/i;
// Sem \b depois do grupo: em JavaScript "á" não conta como letra e "não dá" passava batido.
const CANNOT_SEND_RE = /n[aã]o\s+(consigo|sei|d[aá]|tem como|t[aá] indo|est[aá] indo|vai)(?![a-zà-ú])[^.?!\n]{0,40}(localiza|mapa|pino)|localiza\S*[^.?!\n]{0,30}n[aã]o\s+(vai|d[aá]|funciona|t[aá] indo|est[aá] indo)|sem\s+(a\s+)?localiza/i;
const CONFIRMS_RE = /^\s*(sim|isso( mesmo)?|pode( confirmar| fechar| ser)?|confirm\w*|fecha(do)?)[\s.!]*$/i;

export function looksLikeWrittenAddress(text: string): boolean {
  if (text.includes("?")) return false;
  return QUADRA_RE.test(text) || (STREET_WORD_RE.test(text) && /\d/.test(text));
}

/**
 * A mensagem é uma tentativa de seguir a entrega sem mandar o pino? Um "sim" só conta depois que o cliente já
 * tentou por texto — antes disso ele pode só estar dizendo que vai mandar a localização.
 */
export function isNoPinAttempt(text: string, previousTries: number): boolean {
  if (CANNOT_SEND_RE.test(text) || looksLikeWrittenAddress(text)) return true;
  return previousTries > 0 && CONFIRMS_RE.test(text);
}
