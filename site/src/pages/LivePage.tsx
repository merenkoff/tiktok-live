import { useRef } from 'react';
import { Nav } from '../components/Nav';
import { Footer } from '../components/Footer';
import { CTAForm } from '../components/CTAForm';
import { FeatureRow } from '../components/FeatureRow';
import { TwoColumnCompare } from '../components/TwoColumnCompare';
import { Faq } from '../components/Faq';
import { BrowserFrame } from '../components/BrowserFrame';
import { PhoneFrame } from '../components/PhoneFrame';
import { TelegramChatMockup } from '../components/TelegramChatMockup';
import { Reveal, StaggerGroup, StaggerItem } from '../components/Reveal';
import { AppIcon } from '../components/AppIcon';
import { SectionHeading } from '../components/SectionHeading';
import { StickyCta } from '../components/StickyCta';
import { useScrollToHash } from '../hooks/useScrollToHash';
import { PRICING, FEATURES } from '../lib/productFacts';
import type { FaqItem } from '../lib/faqJsonLd';
import { BarChart3, Bot, Check, ChevronRight, Coins, Lock, MessageCircle, Monitor, Sparkles, Users, Video } from '../components/glyphs';
import deskScreenshot from '../assets/screenshots/live-desk.png';
import deskPhoneScreenshot from '../assets/screenshots/live-desk-phone.png';
import reviewScreenshot from '../assets/screenshots/live-review.png';
import { CTA } from '../lib/ctaIds';

// What each figure says is in the product today (TechDocs/POS_LIVE_DESK.md): the
// comment is read as a code and a size whatever the language around it (EN, UK, RU),
// a hold lasts the whole broadcast and 2 hours after it by default, and there are
// three ways for a buyer to reach the cart.
const STATS = [
  { value: '1 склад', label: 'для каси в залі й ефіру — коди продажу на картці товару' },
  { value: 'весь ефір', label: 'тримає бронь, і ще 2 год після нього (налаштовується)' },
  { value: '3 шляхи', label: 'до кошика: посилання, «Мої резерви», бот у Telegram' },
];

const EARLY_ACCESS_PERKS = [
  {
    icon: Lock,
    t: 'Ціна закріплюється',
    d: `${PRICING.live.price} грн/міс — назавжди для тих, хто підключився зараз, скільки б не коштував тариф пізніше.`,
  },
  {
    icon: Sparkles,
    t: 'Усі нові функції — у вашому тарифі',
    d: 'Те, що ми додамо до LIVE-модуля далі, входить у вашу ціну без доплат. Для тих, хто прийде пізніше, частина функцій буде у старших тарифах.',
  },
  {
    icon: MessageCircle,
    t: 'Прямий канал',
    d: 'Telegram із розробником замість тікетів підтримки — і голос у тому, що робити наступним.',
  },
];

const COMING_SOON = [
  {
    icon: Bot,
    t: FEATURES.liveAiComments.label,
    d: '«Чи є 46 розмір?» — відповідь у коментарях сама, із реальних залишків каси, поки ти показуєш наступну модель.',
  },
  {
    icon: Monitor,
    t: FEATURES.liveStockOverlay.label,
    d: 'Віджет для OBS чи TikTok Studio: «залишилось 2 шт» просто в кадрі — глядачі бачать, що товар закінчується.',
  },
  {
    icon: BarChart3,
    t: FEATURES.liveAnalytics.label,
    d: 'Конверсія «коментар → замовлення», топ-товари ефіру, кращий час — після кожного ефіру, без таблиць у Excel.',
  },
];

export const FAQ_ITEMS: FaqItem[] = [
  {
    q: 'Що саме розуміє каса в коментарях?',
    a: 'Код товару, який ви сказали в ефірі, і розмір: «A12 98», «а12 98-104», «A12 3–4 роки», «A12 M» чи «беру A12 Л», кількість — «A12 х2». Код і розмір читаються однаково, хоч покупець пише українською, російською чи англійською, кирилицею чи латиницею. Код без розміру стає заявкою «який розмір?» з кнопками розмірів на пульті — каса нічого не вгадує.',
  },
  {
    q: 'Звідки береться код товару?',
    a: 'Із картки товару в касі: розділ «Коди продажу (ефір)». Зазвичай код ставиться на колір — «A12» означає білу сукню всіх розмірів, — а можна дати код усій моделі чи одному варіанту. Тому склад один: те, що продали в залі, на ефірі вже зайняте, а броні з ефіру каса в залі бачить як зайнятий товар.',
  },
  {
    q: 'Що буде, якщо два глядачі напишуть один код одночасно?',
    a: 'Річ отримає той, чий коментар прочитано першим: бронь робиться в базі на тому самому складі, з якого продає каса, тож подвійного продажу не буде. Другий стає в чергу на цей розмір, і якщо бронь знімуть або вона згорить, річ сама перейде йому.',
  },
  {
    q: 'Скільки тримається бронь і що, якщо покупець не встиг оформити замовлення?',
    a: 'Поки ефір іде — без строку. Після ефіру — стільки, скільки обрав власник (від 30 хвилин до трьох діб, за замовчуванням 2 години), а вночі з 23:00 до 7:00 відлік стоїть. Не оформив — бронь згорає сама, і річ переходить першому в черзі або повертається в продаж.',
  },
  {
    q: 'Як покупець оформлює замовлення?',
    a: 'У своєму кошику на сторінці магазину: там речі з ефіру, до котрої їх тримають, і оформлення — отримувач, доставка Новою Поштою чи самовивіз, оплата. Дістатися кошика можна трьома шляхами: особисте посилання, яке продавчиня копіює з «Розбору ефіру»; сторінка «Мої резерви» з профілю TikTok, де покупець пише чотири цифри в чаті ефіру; або бот у Telegram, що сам надсилає кошик і нагадування. Бот дані на доставку не питає — їх покупець вписує в кошику.',
  },
  {
    q: 'Як продати в ефірі дешевше, ніж на ціннику?',
    a: 'На пульті, у вкладці «Кошики», на кожному рядку є «Ціна для покупця» — ціна за штуку саме для нього. Або наберіть речі на касі зі знижкою й натисніть «Відкласти для покупця»: кошик візьме ту суму, яку показує чек. Покупець на сайті бачить вашу ціну, ціну з цінника — перекресленою, і замовлення та фіскальний чек оформлюються за вашою.',
  },
  {
    q: 'Покупець написав у Viber, а не в коментарях. Як дати йому кошик?',
    a: 'Наберіть його речі на касі й натисніть «Відкласти для покупця» — або «Новий кошик» на пульті. Достатньо телефону або ніку в TikTok. Каса одразу дає повідомлення з посиланням на його кошик — «Надіслати у Viber», Telegram або скопіювати, — а доставку Новою Поштою й оплату покупець вписує сам. Якщо потім він візьме щось в ефірі, речі ляжуть у той самий кошик.',
  },
  {
    q: 'Чи потрібно вручну створювати ТТН?',
    a: 'Ні: оформлене замовлення приходить у касу з позначкою «З ефіру», і ТТН Нової Пошти створюється з картки замовлення одним натисканням — на відправника з розділу «Доставка», з накладеним платежем, якщо покупець його обрав. Номер ніхто не переписує вручну.',
  },
  {
    q: 'Що якщо TikTok LIVE обірветься?',
    a: 'З\'єднання переперевіряється автоматично з наростаючою паузою між спробами (backoff), без ручного перезапуску сесії, а броні тримаються, поки ефір не закінчено.',
  },
  {
    q: 'Що робити з тими, хто бронює й не викупає?',
    a: 'На пульті — «Покупець…» → «Лише після оплати»: заявки такого покупця видно, але нічого за ним не тримається, і річ дістанеться тому, хто першим оформить замовлення. Власник може вмикати це автоматично після кількох згорілих броней. Можна й заблокувати покупця — його відкриті заявки скасуються, а речі перейдуть черзі.',
  },
  {
    q: 'Скільки продавців може працювати одночасно?',
    a: 'Система багатокористувацька: кожен магазин запускає власний ефір незалежно від інших, зі своїм складом, своїми кодами й своїм ботом.',
  },
  {
    q: 'Чи бачу я, що відбувається в ефірі, у реальному часі?',
    a: 'Так — пульт ефіру показує заявки, броні, чергу й увесь чат наживо, без оновлення сторінки, з дзвінком на кожну нову заявку. На ноутбуці — на весь екран, на телефоні — одна колонка для однієї руки.',
  },
  {
    q: 'Скільки це коштує?',
    a: PRICING.live.detail,
  },
];

export function LivePage() {
  const heroRef = useRef<HTMLElement>(null);
  useScrollToHash();

  return (
    <div className="min-h-screen flex flex-col">
      <Nav variant="live" />

      <main className="flex-1">
        {/* Hero */}
        <section ref={heroRef} className="max-w-6xl mx-auto px-6 pt-16 sm:pt-20 pb-20 grid lg:grid-cols-2 gap-12 items-center">
          <Reveal>
            <div className="w-20 h-20 rounded-[20px] bg-paper shadow-card grid place-items-center">
              <Video size={48} />
            </div>
            <p className="eyebrow text-live mt-8">
              Операційна система для TikTok LIVE
            </p>
            <h1 className="h-display mt-3">
              Продавай у ефірі,
              <br />
              не в хаосі
            </h1>
            <p className="lede mt-6">
              Коментар → бронь → кошик покупця. «A12 98» у чаті — і річ тримається за глядачем
              на тому самому складі, що й у залі, а покупець сам оформлює доставку Новою
              Поштою за посиланням, через сторінку «Мої резерви» чи бота в Telegram.
            </p>
            <div className="mt-8">
              <CTAForm
                id="cta"
                formId="live-hero"
                intent="live-trial"
                product="live"
                accent="live"
                heading="Спробувати на своєму ефірі"
                subheading={`${PRICING.live.label} для перших користувачів. Залиште номер — покажемо, як це працює на прикладі вашого магазину.`}
                buttonLabel="Хочу демо"
              />
            </div>
          </Reveal>
          <Reveal>
            <BrowserFrame
              src={deskScreenshot}
              alt="Пульт ефіру: сукня в кадрі з вільними розмірами, заявки з коментарів — взято, у черзі, «який розмір?»"
              elevated
            />
            <div className="relative z-10 -mt-10 ml-10 mr-6 rotate-1">
              <TelegramChatMockup />
            </div>
          </Reveal>
        </section>

        {/* Stat strip */}
        <section className="max-w-6xl mx-auto px-6">
          <div className="grid sm:grid-cols-3 gap-6 text-center">
            {STATS.map((s) => (
              <div key={s.label} className="card px-6 py-8">
                <p className="tabular-nums text-5xl md:text-6xl font-bold text-live tracking-tight">{s.value}</p>
                <p className="text-muted text-[15px] mt-2">{s.label}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Before/after */}
        <section className="max-w-6xl mx-auto px-6 py-24">
          <Reveal>
            <SectionHeading icon={<Sparkles size={48} />} title="До і після LiveShop" />
          </Reveal>
          <div className="mt-12">
            <TwoColumnCompare
              accentClass="text-live"
              left={{
                title: 'Без автоматизації',
                points: [
                  'Після ефіру годину гортаєш директ у пошуках коментарів «беру»',
                  'Хтось написав код двічі — не завжди зрозуміло, кому дістався товар',
                  'Продала в залі — а в ефірі ще пообіцяла ту саму річ',
                  'Дані покупця збираєш вручну в переписці',
                  'ТТН створюєш окремо, вручну переносячи адресу',
                ],
              }}
              right={{
                title: 'З LiveShop',
                points: [
                  'Каса сама знаходить коментарі з кодом товару в потоці ефіру',
                  'Race-safe бронювання не дає двом покупцям забрати один товар — другий стає в чергу',
                  'Один склад для залу й ефіру: коди продажу стоять на картці товару',
                  'Ім\'я, телефон і відділення покупець вписує сам у своєму кошику',
                  'ТТН Нової Пошти — з картки замовлення одним натисканням',
                ],
              }}
            />
          </div>
        </section>

        {/* How it looks */}
        <section className="band">
          <div className="max-w-4xl mx-auto px-6 py-24">
            <Reveal>
              <SectionHeading icon={<Video size={48} />} title="Як це виглядає в ефірі" />
            </Reveal>
            <StaggerGroup className="mt-12 grid sm:grid-cols-2 lg:grid-cols-4 gap-8">
              {[
                { n: '1', t: 'Коментар', d: 'Глядач пише «A12 104» або «беру A12 М» у чаті ефіру.' },
                { n: '2', t: 'Бронь', d: 'Річ тримається за глядачем на складі каси, поки йде ефір; розміру немає — черга.' },
                { n: '3', t: 'Кошик', d: 'Посилання від продавчині, «Мої резерви» чи бот у Telegram — і покупець бачить свої речі.' },
                { n: '4', t: 'Замовлення', d: 'Доставку й оплату покупець вписує сам, а ТТН Нової Пошти — з картки замовлення.' },
              ].map((s) => (
                <StaggerItem key={s.n}>
                  <div className="text-center">
                    <div className="w-11 h-11 rounded-full bg-live text-white text-lg font-bold grid place-items-center mx-auto shadow-card">
                      {s.n}
                    </div>
                    <h3 className="font-bold mt-4">{s.t}</h3>
                    <p className="text-muted text-sm mt-2 leading-relaxed">{s.d}</p>
                  </div>
                </StaggerItem>
              ))}
            </StaggerGroup>
          </div>
        </section>

        {/* Feature narrative */}
        <section className="max-w-6xl mx-auto px-6 pt-24">
          <Reveal>
            <SectionHeading icon={<Bot size={48} />} title="Що саме автоматизує LiveShop" />
          </Reveal>
        </section>
        <section className="max-w-6xl mx-auto px-6 divide-y divide-line">
          <FeatureRow
            eyebrow="Розпізнавання коментарів"
            title="Розуміє коментарі, тримає товар"
            body="Код продажу — на картці товару в касі: «A12» для білої сукні всіх розмірів. Покупець пише його з розміром, і каса знаходить річ у своєму складі — тому проданого в залі немає серед вільного в ефірі. Розмір читається зростом, віком чи літерою, кирилицею й латиницею, у коментарі українською, російською чи англійською. Бронь робиться за race-safe логікою на рівні бази даних, тож навіть два одночасні коментарі не заберуть один і той самий розмір: другий стає в чергу."
            bullets={[
              '«A12 98», «а12 98-104», «A12 3–4 роки», «беру A12 М», «A12 х2»',
              'Бронь на весь ефір і ще 2 години після — з нічною паузою, строк обирає власник',
              'Розміру немає — черга; звільнилась річ — вона сама переходить наступному',
              'Код без розміру — «який розмір?» з кнопками, а не здогадка каси',
            ]}
            accentClass="text-live"
          />
          <FeatureRow
            eyebrow="Пульт ефіру"
            title="Один екран на весь ефір"
            body="Показуєте сукню — знаходите її в «Зараз у кадрі» кодом, скануванням чи назвою, і бачите всі розміри: скільки вільно, скільки взято, скільки людей чекає, — з готовою фразою, яку можна сказати вголос. Поруч — заявки з коментарів, у кожної одна дія, і весь чат, де з будь-якого коментаря «мені ту, що в руках» можна зробити заявку одним натисканням. На телефоні пульт — одна колонка для однієї руки."
            bullets={[
              'Заявки: тримаємо, у черзі, «який розмір?», «не з каталогу» — з дзвінком на кожну нову',
              '«Заявка вручну» для тих, хто написав у директ',
              '«Лише після оплати» й блокування для тих, хто бронює й не викупає',
              'Підготовка до ефіру: список, перевірка залишків, картки з великими кодами для кадру',
            ]}
            visual={<PhoneFrame src={deskPhoneScreenshot} alt="Пульт ефіру на телефоні: товар у кадрі з розмірами й останні заявки великими кнопками" />}
            accentClass="text-live"
            reverse
          />
          <FeatureRow
            eyebrow="Оформлення замовлення"
            title="Оформлення без твоєї участі"
            body="Після ефіру «Розбір» показує кожного покупця з тим, що він узяв, сумою й строком броні, і дає готове повідомлення з його особистим посиланням на кошик — скопіювати й надіслати, одному чи всім одразу. Покупець може знайти кошик і сам: через сторінку «Мої резерви» з профілю TikTok або через бота в Telegram, який після чотирьох цифр у чаті ефіру сам надсилає кошик, «річ звільнилась» і нагадування до кінця броні. У кошику покупець вписує отримувача, доставку Новою Поштою чи самовивіз і оплату."
            bullets={[
              'Особисте посилання на кошик для кожного покупця — з «Розбору ефіру»',
              '«Мої резерви з ефіру»: нік, телефон і код у чаті — і кошик відкривається',
              'Бот Telegram пише сам: кошик, «тримаємо для вас», «річ звільнилась», нагадування',
              'Видно, кому надіслано посилання і хто його вже відкрив',
            ]}
            visual={<BrowserFrame src={reviewScreenshot} alt="Розбір ефіру: заявка, яку треба прив'язати до товару, покупці з посиланнями й лист очікування" />}
            accentClass="text-live"
          />
          <FeatureRow
            eyebrow="Кошик з каси"
            title="Кошик покупцю — з каси, за вашою ціною"
            body="Не все продається з коментарів: хтось пише у Viber, хтось приходить у магазин після ефіру. Наберіть речі на касі, як звичайний чек — зі знижкою, якщо в ефірі продаєте дешевше, — і натисніть «Відкласти для покупця»: телефон або нік у TikTok, і речі тримаються за покупцем три дні (строк обираєте ви). Каса одразу дає повідомлення з посиланням на його кошик — «Надіслати у Viber» чи Telegram, — а доставку й оплату він вписує сам. На сайті він бачить вашу ціну, а ціну з цінника — перекресленою. Те саме можна зробити й на пульті, без каси."
            bullets={[
              '«Відкласти для покупця» поруч з «Оплатити» — за телефоном або ніком TikTok',
              'Ціна для покупця на кожному рядку — і в кошиках з коментарів теж',
              '«Кошики» на пульті: усі кошики з ефіру й з каси, до котрої тримаємо, чи відкрите посилання',
              '«Це той самий покупець?» — кошик з каси й нік з ефіру стають одним кошиком лише на ваше слово',
              '«Кошик за ніком» на сторінці «Мої резерви» — якщо ви його ввімкнете',
            ]}
            accentClass="text-live"
          />
          <FeatureRow
            eyebrow="Доставка"
            title="Відправляє сама"
            body="Оформлене замовлення приходить у касу з позначкою «З ефіру · @нік», а бронь у ту ж мить стає резервом замовлення — річ не буває вільною ні секунди. Далі — фіскальний чек, і ТТН Нової Пошти з картки замовлення: каса звертається до API Нової Пошти з відправником, якого власник налаштував один раз, з накладеним платежем, якщо покупець його обрав, — без ручного перенесення адреси."
            accentClass="text-live"
            reverse
          />
          <FeatureRow
            eyebrow="Масштаб"
            title="Готова працювати щодня"
            body="Кожен магазин запускає власний ефір — система розрахована на багато магазинів одночасно, кожен зі своїм складом, кодами й ботом. Пульт показує ефір наживо, а з'єднання з TikTok автоматично відновлюється після обриву."
            bullets={[
              'Незалежний ефір на кожен магазин',
              'Живий потік коментарів і заявок на пульті',
              'Автоматичне перепідключення при обриві ефіру',
            ]}
            accentClass="text-live"
          />
        </section>

        {/* Pricing / early access */}
        <section id="pricing" className="band mt-24 scroll-mt-16">
          <div className="max-w-5xl mx-auto px-6 py-24">
            <Reveal>
              <SectionHeading
                icon={<Coins size={48} />}
                eyebrow="Ціна для перших користувачів"
                eyebrowClass="text-live"
                title={<>{PRICING.live.trialMonths} місяців безкоштовно, далі {PRICING.live.price} грн/міс</>}
                lede="Ми запускаємось і шукаємо перших продавців, які продають одяг у TikTok LIVE регулярно. Замість знижки на старті — умови, які лишаються з вами назавжди."
              />
            </Reveal>
            <StaggerGroup className="mt-12 grid sm:grid-cols-3 gap-6">
              {EARLY_ACCESS_PERKS.map((p) => (
                <StaggerItem key={p.t} className="h-full">
                  <div className="card-flat p-6 h-full">
                    <p.icon size={24} />
                    <h3 className="font-bold text-ink-strong mt-3">{p.t}</h3>
                    <p className="text-muted text-[15px] mt-2 leading-relaxed">{p.d}</p>
                  </div>
                </StaggerItem>
              ))}
            </StaggerGroup>
            <p className="text-muted text-xs mt-6 text-center">
              Умови раннього доступу діють для магазинів, підключених на період запуску.
            </p>
          </div>
        </section>

        {/* Coming soon */}
        <section className="max-w-6xl mx-auto px-6 py-24">
          <Reveal>
            <SectionHeading
              icon={<Sparkles size={48} />}
              eyebrow="Скоро"
              eyebrowClass="text-live"
              title="Що ми робимо далі — і що входить у ваш тариф"
            />
          </Reveal>
          <StaggerGroup className="mt-12 grid sm:grid-cols-3 gap-6">
            {COMING_SOON.map((f) => (
              <StaggerItem key={f.t} className="h-full">
                <div className="card p-6 h-full">
                  <div className="flex items-center justify-between">
                    <f.icon size={24} />
                    <span className="text-xs font-semibold text-muted bg-side rounded-full px-2.5 py-1">у планах</span>
                  </div>
                  <h3 className="font-bold text-ink-strong mt-4">{f.t}</h3>
                  <p className="text-muted text-[15px] mt-2 leading-relaxed">{f.d}</p>
                </div>
              </StaggerItem>
            ))}
          </StaggerGroup>
        </section>

        {/* Who it's for */}
        <section className="band">
          <div className="max-w-4xl mx-auto px-6 py-24">
            <Reveal>
              <SectionHeading icon={<Users size={48} />} title="Для кого це" />
              <ul className="mt-12 grid sm:grid-cols-2 gap-4 max-w-2xl mx-auto">
                {[
                  'Продаєте одяг у TikTok LIVE і ведете ефіри кілька разів на тиждень',
                  'Втомились вручну гортати директ у пошуках замовлень після ефіру',
                  'Хочете, щоб бронювання й дані покупця збирались самі, поки триває ефір',
                  'Продаєте й у залі та не хочете вести два окремі залишки',
                  'Відправляєте Новою Поштою і хочете автоматичний ТТН без ручного введення',
                ].map((t, i) => (
                  <li
                    key={t}
                    className={`card-flat flex items-start gap-3 text-[15px] text-body p-5 ${i % 2 === 1 ? 'sm:mt-6' : ''}`}
                  >
                    <Check size={20} className="text-live shrink-0" />
                    {t}
                  </li>
                ))}
              </ul>
            </Reveal>
          </div>
        </section>

        {/* FAQ */}
        <section className="max-w-3xl mx-auto px-6 py-24">
          <Reveal>
            <SectionHeading icon={<MessageCircle size={48} />} title="Питання, які запитують найчастіше" className="mb-10" />
          </Reveal>
          <Faq items={FAQ_ITEMS} />
        </section>

        {/* Cross-sell */}
        <section className="max-w-4xl mx-auto px-6 pb-20">
          <Reveal>
            <a href="/pos" className="card-link block p-8 text-center" data-cta={CTA.crossSellPos}>
              <AppIcon size={64} className="mx-auto" />
              <p className="eyebrow text-pos mt-5">А ще</p>
              <h2 className="text-2xl font-bold text-ink-strong mt-1">Продаєш ще й офлайн?</h2>
              <p className="text-muted mt-3 max-w-lg mx-auto">
                Ефір працює з POS каси від того ж LiveShop: коди продажу стоять на картках
                товарів, і склад у залу й ефіру один. Каса — з фіскалізацією ПРРО і режимом
                роботи без інтернету для магазину в залі. {PRICING.pos.label}.
              </p>
              <p className="link-more mt-4 text-[15px]">
                Переглянути POS <ChevronRight size={20} />
              </p>
            </a>
          </Reveal>
        </section>

        {/* Closing CTA */}
        <section className="max-w-3xl mx-auto px-6 pb-24">
          <CTAForm
            formId="live-bottom"
            intent="live-trial"
            product="live"
            accent="live"
            heading="Готові спробувати на своєму ефірі?"
            subheading="Залиште ім'я і телефон — зателефонуємо і покажемо, як підключити."
            buttonLabel="Залишити заявку"
            showNameField
          />
        </section>
      </main>

      <StickyCta accent="live" label="Спробувати на своєму ефірі" href="#cta" cta={CTA.stickyLiveTry} heroRef={heroRef} />
      <Footer />
    </div>
  );
}
