import { Card, Toggle } from "../../components/ui";

const VOUCHERS = [
  { code: "VR", label: "Aceita vale-refeição", hint: "Cartão refeição passado na maquininha." },
  { code: "VA", label: "Aceita vale-alimentação", hint: "Cartão alimentação passado na maquininha." },
] as const;

/** Liga/desliga os vales dentro de TenantSettings.paymentMethods, que o robô do WhatsApp e o cardápio digital leem. */
export function VoucherCard({ value, onChange }: { value: string; onChange: (csv: string) => void }) {
  const methods = value.split(",").map((m) => m.trim()).filter(Boolean);

  function toggle(code: string, enabled: boolean) {
    const others = methods.filter((m) => m !== code);
    onChange((enabled ? [...others, code] : others).join(","));
  }

  return (
    <Card className="mb-4 max-w-2xl space-y-4 p-5">
      <div>
        <h3 className="text-sm font-semibold">Vale-refeição e vale-alimentação</h3>
        <p className="mt-0.5 text-xs text-surface-500">
          O robô do WhatsApp e o cardápio digital só aceitam o que estiver ligado aqui. O pagamento é feito na
          entrega ou no balcão.
        </p>
      </div>
      {VOUCHERS.map(({ code, label, hint }) => (
        <div key={code} className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium">{label}</p>
            <p className="text-xs text-surface-400">{hint}</p>
          </div>
          <Toggle checked={methods.includes(code)} onChange={(v) => toggle(code, v)} />
        </div>
      ))}
    </Card>
  );
}
