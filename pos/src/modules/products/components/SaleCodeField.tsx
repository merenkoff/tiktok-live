// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { api, type SkuSeries } from '@pos/platform';
import { SkuField, type SeriesWords } from './SkuField';

/**
 * The broadcast's «код продажу» (track ІМ, ІМ1; since ЕФ1 a code names a set
 * of the card's variants — a colour by default): typed by hand, with
 * «Наступний» reading the shop's own series back out of the codes already
 * given out (Д19) — the article's field with the sale code's numbering.
 * The server folds what is typed («а12» → «A12») and refuses a taken code.
 */
const WORDS: SeriesWords = {
  title: 'Наступний код у вашій нумерації кодів продажу',
  group: 'Серії кодів продажу',
  empty: 'Поки жодного коду з номером — наберіть перший самі (наприклад A1), далі підкажемо наступний.',
  failed: 'Не вдалося прочитати коди продажу. Спробуйте ще раз.',
};

async function loadSaleCodeSeries(tagIds: number[]): Promise<SkuSeries[]> {
  const query = tagIds.length > 0 ? `?tag=${tagIds.join(',')}` : '';
  const answer = await api.posRequest<{ series: SkuSeries[] }>('get', `/variants/sale-code-series${query}`);
  return answer.series;
}

export function SaleCodeField({
  value,
  onChange,
  tagIds,
  caption = 'Код продажу (ефір)',
  captionClass,
}: {
  value: string;
  onChange: (code: string) => void;
  tagIds: number[];
  /** What the code covers, said above the field («біла», «Уся модель»). */
  caption?: string;
  captionClass: string;
}) {
  return (
    <SkuField
      value={value}
      onChange={onChange}
      tagIds={tagIds}
      caption={caption}
      captionClass={captionClass}
      loadSeries={loadSaleCodeSeries}
      words={WORDS}
    />
  );
}
