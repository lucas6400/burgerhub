import { useState, type FormEvent } from "react";
import { Trash2 } from "lucide-react";
import { brl } from "../../lib/format";
import { Button, Card, Input } from "../../components/ui";

export interface BotExtra {
  name: string;
  priceCents: number;
}

const MAX_EXTRAS = 30;
const MAX_PRICE_CENTS = 100_000;

/** Aceita "4", "4,50", "4.50" e "R$ 4,50". */
const priceToCents = (value: string) => Math.round(Number(value.replace(/[^\d,.]/g, "").replace(",", ".")) * 100);

export function ExtrasTab({ extras, onChange }: { extras: BotExtra[]; onChange: (next: BotExtra[]) => void }) {
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [error, setError] = useState("");

  function add(e: FormEvent) {
    e.preventDefault();
    const clean = name.trim();
    const priceCents = priceToCents(price);
    if (!clean) return setError("Escreva o nome do adicional.");
    if (!(priceCents >= 1 && priceCents <= MAX_PRICE_CENTS)) return setError("Escreva o preço, por exemplo 4,00.");
    if (extras.some((x) => x.name.toLowerCase() === clean.toLowerCase())) return setError("Esse adicional já está na lista.");
    if (extras.length >= MAX_EXTRAS) return setError(`O limite é de ${MAX_EXTRAS} adicionais.`);
    onChange([...extras, { name: clean, priceCents }]);
    setName("");
    setPrice("");
    setError("");
  }

  return (
    <Card className="max-w-2xl space-y-4 p-5">
      <div>
        <h3 className="text-sm font-semibold">Adicionais no WhatsApp</h3>
        <p className="mt-0.5 text-xs text-surface-500">
          O robô vende os adicionais desta lista e já soma no pedido. O que não estiver aqui ele anota e avisa sua
          equipe pra confirmar o valor.
        </p>
      </div>

      {extras.length === 0 ? (
        <p className="rounded-xl bg-surface-50 px-3 py-3 text-sm text-surface-500 dark:bg-surface-850">
          Nenhum adicional cadastrado.
        </p>
      ) : (
        <ul className="divide-y divide-surface-200 dark:divide-surface-800">
          {extras.map((extra) => (
            <li key={extra.name} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate">{extra.name}</span>
              <span className="shrink-0 font-medium">{brl(extra.priceCents)}</span>
              <button
                type="button"
                aria-label={`Remover ${extra.name}`}
                onClick={() => onChange(extras.filter((x) => x.name !== extra.name))}
                className="shrink-0 rounded-lg p-2 text-surface-400 hover:bg-red-500/10 hover:text-red-500"
              >
                <Trash2 size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={add} className="flex flex-col gap-2 sm:flex-row">
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Nome (ex.: Bacon)" />
        <Input
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          inputMode="decimal"
          placeholder="Preço (ex.: 4,00)"
          className="sm:w-40"
        />
        <Button type="submit" className="shrink-0">
          Adicionar
        </Button>
      </form>
      {error && <p className="text-xs text-red-500">{error}</p>}
    </Card>
  );
}
