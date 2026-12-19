import { useCallback as e, useEffect as t, useState as n } from "react";
import { useSearchParams as r } from "react-router-dom";
import { d as i, t as a } from "./Page-B1f_23x0.js";
import { n as o, t as s } from "./menuChangesApi-PgalDpWQ.js";
import { n as c } from "./saveErrors-CKv8J4xz.js";
import { jsx as l, jsxs as u } from "react/jsx-runtime";
// src/modules/products/pages/MenuChangesPage.tsx
var d = 50;
function f() {
	let [f] = r(), p = /^\d+$/.test(f.get("product") ?? "") ? Number(f.get("product")) : void 0, [m, h] = n(null), [g, _] = n(0), [v, y] = n(null), [b, x] = n(!1), S = e(async (e) => {
		x(!0), y(null);
		try {
			let t = await s({
				...p == null ? {} : {
					entity: "product",
					entityId: p
				},
				limit: d,
				offset: e
			});
			_(t.total), h((n) => e === 0 ? t.changes : [...n ?? [], ...t.changes]);
		} catch (e) {
			y(c(e, "Не вдалося завантажити історію змін"));
		} finally {
			x(!1);
		}
	}, [p]);
	t(() => {
		S(0);
	}, [S]);
	let C = p == null ? void 0 : m?.[0]?.entity_name;
	return /* @__PURE__ */ u("div", {
		className: "animate-fade-up text-sq-text max-w-4xl",
		children: [
			/* @__PURE__ */ l(a, {
				glyph: i,
				title: C ? `Історія змін: ${C}` : "Історія змін меню",
				back: p == null ? {
					to: "/admin/products",
					label: "Товари"
				} : {
					to: `/admin/products/${p}`,
					label: "Товар"
				},
				subtitle: "Хто і коли змінив товар, ціну, мітки чи модифікатори: власник, маркетолог чи продавець. Залишки й стоп-лист сюди не пишуться — це не зміни меню."
			}),
			v && /* @__PURE__ */ l("div", {
				className: "mb-5 rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm",
				role: "alert",
				children: v
			}),
			m && m.length === 0 && !v && /* @__PURE__ */ l("p", {
				className: "py-6 text-[15px] text-sq-muted",
				children: "Ще немає записів. Історія ведеться з дня, коли цю функцію ввімкнули: кожна наступна зміна меню з'явиться тут."
			}),
			m && m.length > 0 && /* @__PURE__ */ l(o, {
				rows: m,
				showName: p == null
			}),
			m && m.length < g && /* @__PURE__ */ l("button", {
				type: "button",
				className: "sq-btn-quiet mt-4",
				disabled: b,
				onClick: () => void S(m.length),
				children: "Показати ще"
			})
		]
	});
}
export { f as MenuChangesPage };
