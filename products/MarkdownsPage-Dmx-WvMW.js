import { useEffect as e, useState as t } from "react";
import { createPortal as n } from "react-dom";
import { Link as r } from "react-router-dom";
import { n as i, t as a, w as o } from "./Page-B1f_23x0.js";
import { t as s } from "./ConfirmSheet-ZNySQYJR.js";
import { a as c, c as l, i as u, n as d, s as f, u as p } from "./markdownsApi-B1Iy2_uQ.js";
import { n as m } from "./saveErrors-CKv8J4xz.js";
import { jsx as h, jsxs as g } from "react/jsx-runtime";
// src/modules/products/pages/MarkdownsPage.tsx
function _(e) {
	let t = e.ended_at ? new Date(e.ended_at).toLocaleDateString("uk-UA") : "";
	return e.ended_reason === "expired" ? `завершилась за датою ${t}` : `завершено вручну ${t}`;
}
function v({ m: e, onEnd: t }) {
	let n = e.ended_at == null;
	return /* @__PURE__ */ g("li", {
		className: "sq-row min-h-14 py-2.5 flex flex-wrap items-center gap-x-4 gap-y-1",
		"data-testid": "markdown-row",
		children: [/* @__PURE__ */ g("span", {
			className: "min-w-0 flex-1",
			children: [
				/* @__PURE__ */ h("span", {
					className: "block text-base font-medium text-sq-text truncate",
					children: l(e)
				}),
				/* @__PURE__ */ g("span", {
					className: "block text-[13px] text-sq-muted tabular-nums",
					children: [
						"−",
						e.percent,
						" % · ",
						p(e.rounding).toLowerCase(),
						" · ",
						d(e.items, e.products),
						n ? e.ends_on ? ` · діє до ${c(e.ends_on)}` : " · поки не завершите" : ` · ${_(e)}`
					]
				}),
				!n && /* @__PURE__ */ g("span", {
					className: "block text-[13px] text-sq-muted tabular-nums",
					children: [
						"Повернуто цін: ",
						e.restored ?? 0,
						e.skipped ? ` · залишено як змінені вручну: ${e.skipped}` : ""
					]
				})
			]
		}), n && t && /* @__PURE__ */ h("button", {
			type: "button",
			className: "sq-btn-quiet",
			onClick: t,
			children: "Завершити"
		})]
	});
}
function y() {
	let [c, d] = t(null), [p, _] = t(null), [y, b] = t(null), [x, S] = t(null);
	async function C() {
		d(await f());
	}
	e(() => {
		C().catch(() => _("Не вдалося завантажити уцінки"));
	}, []);
	async function w(e) {
		S(null), _(null);
		try {
			let t = await u(e.id);
			b(`«${l(e)}»: повернуто цін — ${t.restored}` + (t.skipped ? `, залишено як змінені вручну — ${t.skipped}` : "")), await C();
		} catch (t) {
			_(m(t, `Не вдалося завершити «${l(e)}»`));
		}
	}
	let T = c?.filter((e) => e.ended_at == null) ?? [], E = c?.filter((e) => e.ended_at != null) ?? [];
	return /* @__PURE__ */ g("div", {
		className: "animate-fade-up text-sq-text max-w-4xl",
		children: [
			/* @__PURE__ */ h(a, {
				glyph: o,
				title: "Уцінки",
				back: {
					to: "/admin/products",
					label: "Товари"
				},
				subtitle: "Масова уцінка: оберіть товари в списку й натисніть «Уцінити». Знижка рахується від старої ціни, стара ціна лишається закресленою на касі й на цінику, а «Завершити» повертає ціни — крім тих, що ви змінили вручну після уцінки."
			}),
			y && /* @__PURE__ */ h("div", {
				className: "mb-5 rounded-sq bg-amber-50 text-amber-800 px-4 py-3 text-sm",
				role: "status",
				children: y
			}),
			p && /* @__PURE__ */ h("div", {
				className: "mb-5 rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm",
				role: "alert",
				children: p
			}),
			c && c.length === 0 && /* @__PURE__ */ g("p", {
				className: "py-6 text-[15px] text-sq-muted",
				children: [
					"Ще жодної уцінки.",
					" ",
					/* @__PURE__ */ h(r, {
						to: "/admin/products",
						className: "font-semibold text-sq-blue",
						children: "Оберіть товари"
					}),
					" ",
					"у списку й натисніть «Уцінити»."
				]
			}),
			T.length > 0 && /* @__PURE__ */ g("section", {
				className: "mb-8",
				children: [/* @__PURE__ */ h(i, {
					title: "Діють",
					count: T.length
				}), /* @__PURE__ */ h("ul", { children: T.map((e) => /* @__PURE__ */ h(v, {
					m: e,
					onEnd: () => S(e)
				}, e.id)) })]
			}),
			E.length > 0 && /* @__PURE__ */ g("section", { children: [/* @__PURE__ */ h(i, {
				title: "Завершені",
				count: E.length
			}), /* @__PURE__ */ h("ul", { children: E.map((e) => /* @__PURE__ */ h(v, { m: e }, e.id)) })] }),
			x && n(/* @__PURE__ */ h(s, {
				title: `Завершити «${l(x)}»?`,
				message: "Ціни повернуться до тих, що були до уцінки. Варіанти, які ви змінили вручну після неї, залишаться як є.",
				confirmLabel: "Завершити",
				onConfirm: () => void w(x),
				onCancel: () => S(null)
			}), document.body)
		]
	});
}
export { y as MarkdownsPage };
