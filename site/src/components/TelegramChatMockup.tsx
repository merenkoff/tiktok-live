interface Bubble {
  from: 'bot' | 'user';
  text: string;
}

// The shop's bot as it talks today (track ЕФ, phase ЕФ7 — src/telegram/live-bot.dialog.ts
// and the notices of src/pos/live-bot.service.ts): the buyer sends their TikTok nick,
// writes the four digits in the broadcast's chat, and the bot sends what is held and
// the cart. Delivery and payment are typed in the cart, never asked here.
const BUBBLES: Bubble[] = [
  { from: 'user', text: '@olena_k' },
  { from: 'bot', text: 'Напишіть у чаті ефіру з акаунта @olena_k лише цей код:\n\n4821\n\nКод діє 15 хвилин.' },
  {
    from: 'bot',
    text: 'Готово, @olena_k! Тепер я писатиму вам сюди про речі з ефіру.\n\nТримаємо для вас до 20:40:\nСукня «Ромашка» · біла · 98 — 690 ₴\n\nВаш кошик: shop.the-live.shop/…',
  },
  { from: 'bot', text: 'Річ звільнилась — тепер тримаємо її для вас:\nСукня «Ромашка» · біла · 104 — 690 ₴' },
];

export function TelegramChatMockup() {
  return (
    <div className="card overflow-hidden shadow-card-hover">
      <div className="flex items-center gap-3 px-4 py-3 bg-[#229ED9] text-white">
        <div className="w-8 h-8 rounded-full bg-white/20 grid place-items-center text-sm font-bold">L</div>
        <div>
          <p className="text-sm font-semibold leading-tight">Бот магазину</p>
          <p className="text-[11px] text-white/80 leading-tight">онлайн</p>
        </div>
      </div>
      <div className="p-4 space-y-2.5 bg-[#E7EBF0] min-h-[280px]">
        {BUBBLES.map((b, i) => (
          <div key={i} className={`flex ${b.from === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-[85%] whitespace-pre-line rounded-2xl px-3.5 py-2 text-sm leading-snug ${
                b.from === 'user' ? 'bg-[#229ED9] text-white rounded-br-sm' : 'bg-white text-ink rounded-bl-sm'
              }`}
            >
              {b.text}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
