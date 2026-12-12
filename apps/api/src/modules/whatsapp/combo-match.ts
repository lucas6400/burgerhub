/**
 * Confere, por código, qual COMBO o cliente citou na mensagem — a IA às vezes escolhe o combo errado quando o
 * texto vem emendado ("2 xtudo+ refrigerante 1L" virou "2 X Bacon + refrigerante 1L" em 2 de 4 conversas).
 * A comparação ignora acento, espaço, hífen e a marca/palavra do refri, então "2 xtudo+ refrigerante 1L",
 * "2 X-Tudo + Guaraná 1L por R$50" e o nome "2 X Tudo + refrigerante 1L" chegam à mesma chave "2xtudo1l".
 */

const SODA_WORDS = /refrigerantes?|refris?|guarana|coca\s*-?\s*cola|coca|pepsi|sprite|fanta|lata/g;
/** Palavras de ligação que o cliente e o nome do combo usam de jeitos diferentes ("refrigerante de 1L" x "refri 1L"). */
const FILLER_WORDS = /\b(?:combos?|de|com|do|da|e)\b/g;
const MIN_KEY_LENGTH = 5;

/** Chave de comparação: minúscula, sem acento, sem palavra de refri e só letras/dígitos. */
export function comboKey(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(FILLER_WORDS, "")
    .replace(SODA_WORDS, "")
    .replace(/[^a-z0-9]/g, "");
}

export interface NamedProduct {
  id: string;
  name: string;
}

/** O nome do combo aparece (pela chave) dentro da mensagem do cliente? */
export function messageMentionsCombo(message: string, comboName: string): boolean {
  const key = comboKey(comboName);
  return key.length >= MIN_KEY_LENGTH && comboKey(message).includes(key);
}

/**
 * Combo (nome com "+") que a mensagem cita: o de chave MAIS LONGA presente na mensagem. Devolve null se nenhum
 * é citado ou se há empate entre combos diferentes (aí não dá pra decidir por código).
 */
export function comboMentioned(message: string, products: NamedProduct[]): NamedProduct | null {
  const messageKey = comboKey(message);
  let best: NamedProduct | null = null;
  let bestLength = 0;
  let tie = false;
  for (const product of products) {
    if (!product.name.includes("+")) continue;
    const key = comboKey(product.name);
    if (key.length < MIN_KEY_LENGTH || !messageKey.includes(key)) continue;
    if (key.length > bestLength) {
      best = product;
      bestLength = key.length;
      tie = false;
    } else if (key.length === bestLength && best && comboKey(best.name) !== key) {
      tie = true;
    }
  }
  return tie ? null : best;
}
