// «Evelin Kids» — the four variants of «Казкова шафа» the owner chooses
// between (track ПШ, 2026-12-10). The look is chosen; what is being tried now is
// UX: where the shop's channels are, and how a page says «a broadcast is on» —
// the two things the owner asked to put in plain sight. Each variant answers
// with a different mechanism, so the four can be told apart in a minute:
//
//   1  kazka      «Казкова шафа»      the chosen look with the least change — a
//                                     ribbon above the header, signs in the hero
//   2  knyzhka    «Книжка-казка»      a picture book read top to bottom — a
//                                     bookmark under the header, the channels as
//                                     the first chapter
//   3  nich       «Зоряна колискова»  a night sky around lamp-lit paper — a bar
//                                     in the thumb's reach whose moon is the
//                                     broadcast
//   4  lihtaryk   «Чарівний ліхтарик» a lantern hanging under the header is the
//                                     one door to the channels, and one warm
//                                     note per page where the question arises
//
// Each is previewed by `?look=<id>`; `?demo=live` shows it as during a
// broadcast. When one is chosen it becomes the store's template and the others
// leave the code (ПШ-Д31): one file under `variants/` each, so that is a delete.

import type { Variant } from './variant.js';
import { knyzhka } from './variants/knyzhka.js';
import { lihtaryk } from './variants/lihtaryk.js';
import { nich } from './variants/nich.js';
import { shafa } from './variants/shafa.js';

export const VARIANTS: Variant[] = [shafa, knyzhka, nich, lihtaryk];
