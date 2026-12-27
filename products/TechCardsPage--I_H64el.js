import { useCallback as e, useEffect as t, useMemo as n, useRef as r, useState as i } from "react";
import { Link as a, useNavigate as o, useSearchParams as s } from "react-router-dom";
import { api as c, formatUah as l, uahInputToCents as u, useAuthStore as d, useVertical as f } from "@pos/platform";
import { f as p, k as m, r as h, t as g, u as _ } from "./Page-B1f_23x0.js";
import { a as v, o as y, r as b, s as x, t as S } from "./formStyles-D6WRE0RY.js";
import { A as C, B as w, D as T, F as E, I as D, L as O, M as k, N as ee, O as te, P as ne, R as A, V as j, _ as M, a as N, c as P, i as re, j as F, o as ie, r as I, s as ae, t as L, z as R } from "./techCardsApi-CLxNUcgK.js";
import { S as oe, _ as z, a as B, f as V, h as H, i as se, n as ce, r as le, t as ue } from "./ingredientOptions-CV_EXNJt.js";
import { Fragment as U, jsx as W, jsxs as G } from "react/jsx-runtime";
// src/modules/products/components/RecipeDialog.tsx
function K(e) {
	return e.variants.filter((e) => e.is_active).map((e) => ({
		id: e.id,
		label: e.label,
		price: P(e.price_cents),
		unit: e.unit,
		recipeYield: e.recipe_yield == null ? "" : String(e.recipe_yield),
		components: (e.components ?? []).map(k)
	}));
}
function de({ product: e, products: t, costs: r, maxDepth: s, units: l, targetBps: f, kitchen: p, onProductChanged: m, onSaved: h, onClose: g }) {
	let _ = n(() => K(e), [e]), [v, y] = i(_), [b, S] = i(_[0]?.id ?? 0), [C, w] = i(!1), [D, O] = i(null), [ee, ne] = i(!1), [j, N] = i(null), P = o(), F = d((e) => e.auth?.store.name ?? ""), { print: ie, portal: ae } = I(), L = n(() => ue([...t], {
		excludeProductId: e.id,
		maxDepth: s
	}), [
		t,
		e.id,
		s
	]), R = v.find((e) => e.id === b) ?? v[0], z = v.filter((e, t) => JSON.stringify(e) !== JSON.stringify(_[t])), B = z.length > 0, V = e.sellable !== !1, H = le(B && !C, (e) => {
		ne(!1), N(e);
	}), ce = n(() => {
		let n = [];
		for (let t of v) t.id !== R?.id && t.components.length > 0 && n.push({
			key: `s${t.id}`,
			title: t.label || e.name,
			sibling: !0,
			components: t.components
		});
		for (let r of t) if (r.is_active && r.id !== e.id && r.kind === "composite") for (let e of r.variants) e.is_active && e.components?.length && n.push({
			key: `v${e.id}`,
			title: e.label ? `${r.name} · ${e.label}` : r.name,
			sibling: !1,
			components: e.components.map(k)
		});
		return n;
	}, [
		v,
		R?.id,
		t,
		e.id,
		e.name
	]);
	function de(e, t) {
		y((n) => n.map((n) => n.id === e ? {
			...n,
			...t
		} : n)), O(null);
	}
	async function et() {
		if (!C && B) {
			for (let e of z) {
				if (V && u(e.price) <= 0) {
					S(e.id), O("Вкажіть ціну продажу");
					return;
				}
				if (e.components.some((e) => e.quantity <= 0)) {
					S(e.id), O("Вкажіть кількість у кожному рядку");
					return;
				}
			}
			w(!0), O(null);
			try {
				for (let e of z) try {
					await c.updateVariant(e.id, {
						components: e.components,
						price_cents: u(e.price),
						...p ? { recipe_yield: M(e.recipeYield) } : {}
					});
				} catch (t) {
					throw S(e.id), t;
				}
				h();
			} catch (e) {
				O(oe(e, "Не вдалося зберегти рецепт")), w(!1);
			}
		}
	}
	function q() {
		N(null), B && !C ? ne(!0) : g();
	}
	let tt = (e) => {
		if (e.components.length === 0) return "немає рецепта";
		let t = E(A(r, e.components, e.id, M(e.recipeYield) ?? 1), u(e.price));
		return t == null ? "собівартість невідома" : te(t);
	};
	return R ? /* @__PURE__ */ W(x, {
		title: e.name,
		description: e.stock_mode === "derived" ? "Збирається, коли продається: продаж списує ці складники зі складу." : "Робиться наперед: складники списує документ «Виробництво».",
		size: "lg",
		onClose: q,
		onSubmit: (e) => {
			e.preventDefault(), et();
		},
		testId: "recipe-dialog",
		footer: j ? /* @__PURE__ */ G(U, { children: [
			/* @__PURE__ */ W("span", {
				className: "mr-auto text-[15px] text-sq-text",
				children: "Перейти без збереження рецепта?"
			}),
			/* @__PURE__ */ W("button", {
				type: "button",
				className: "sq-btn-quiet",
				onClick: () => N(null),
				children: "Ні, повернутись"
			}),
			/* @__PURE__ */ W("button", {
				type: "button",
				className: "min-h-11 px-4 rounded-sq text-[15px] font-semibold text-red-600 hover:bg-red-50",
				onClick: () => {
					N(null), H(j) || P(j);
				},
				"data-testid": "recipe-dialog-leave",
				children: "Перейти"
			})
		] }) : ee ? /* @__PURE__ */ G(U, { children: [
			/* @__PURE__ */ W("span", {
				className: "mr-auto text-[15px] text-sq-text",
				children: "Закрити без збереження?"
			}),
			/* @__PURE__ */ W("button", {
				type: "button",
				className: "sq-btn-quiet",
				onClick: () => ne(!1),
				children: "Ні, повернутись"
			}),
			/* @__PURE__ */ W("button", {
				type: "button",
				className: "min-h-11 px-4 rounded-sq text-[15px] font-semibold text-red-600 hover:bg-red-50",
				onClick: g,
				"data-testid": "recipe-dialog-discard",
				children: "Закрити"
			})
		] }) : /* @__PURE__ */ G(U, { children: [
			/* @__PURE__ */ W(a, {
				to: se(e.id),
				className: "mr-auto min-h-11 px-2 inline-flex items-center text-[15px] font-semibold text-sq-blue",
				children: "Відкрити картку"
			}),
			/* @__PURE__ */ W("button", {
				type: "button",
				className: "sq-btn-quiet",
				onClick: q,
				children: "Скасувати"
			}),
			/* @__PURE__ */ W("button", {
				type: "submit",
				className: "pos-btn-primary min-h-11 px-6 rounded-sq text-[15px] disabled:opacity-50",
				disabled: C || !B,
				"data-testid": "recipe-dialog-save",
				children: C ? "Збереження…" : "Зберегти"
			})
		] }),
		children: /* @__PURE__ */ G("div", {
			className: "space-y-4 pb-3",
			children: [
				D && /* @__PURE__ */ W("div", {
					className: "rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm",
					role: "alert",
					"data-testid": "recipe-dialog-error",
					children: D
				}),
				v.length > 1 && /* @__PURE__ */ W("div", {
					className: "flex flex-wrap gap-2",
					role: "tablist",
					"aria-label": "Розмір",
					children: v.map((e) => {
						let t = e.id === R.id;
						return /* @__PURE__ */ G("button", {
							type: "button",
							role: "tab",
							"aria-selected": t,
							onClick: () => S(e.id),
							"data-testid": `recipe-dialog-tab-${e.id}`,
							className: `min-h-11 px-3.5 rounded-[10px] text-left ${t ? "bg-sq-blue/[0.08] ring-2 ring-inset ring-sq-blue" : "bg-sq-surface ring-1 ring-inset ring-sq-divider hover:bg-sq-sidebar"}`,
							children: [/* @__PURE__ */ W("span", {
								className: `block text-[15px] ${t ? "font-semibold text-sq-blue" : "font-medium text-sq-text"}`,
								children: e.label || "Варіант"
							}), /* @__PURE__ */ W("span", {
								className: "block text-[12px] text-sq-muted tabular-nums",
								children: tt(e)
							})]
						}, e.id);
					})
				}),
				V && /* @__PURE__ */ G("label", {
					className: "flex flex-col gap-1.5 max-w-[14rem]",
					children: [/* @__PURE__ */ W("span", {
						className: "text-[13px] font-semibold text-sq-secondary",
						children: "Ціна продажу, грн"
					}), /* @__PURE__ */ W("input", {
						className: "sq-input tabular-nums",
						inputMode: "decimal",
						value: R.price,
						onChange: (e) => de(R.id, { price: e.target.value }),
						"data-testid": "recipe-dialog-price"
					})]
				}),
				/* @__PURE__ */ W(T, {
					value: R.components,
					options: L,
					onChange: (e) => de(R.id, { components: e }),
					money: {
						index: r,
						priceCents: u(R.price),
						targetBps: f,
						selfId: R.id,
						onSetCost: async (e, t) => {
							m(await c.updateVariant(e, { cost_milli: t }));
						}
					},
					create: {
						units: l,
						onCreated: m
					},
					sources: ce,
					cardHref: se,
					losses: p,
					batch: p ? {
						value: R.recipeYield,
						unit: R.unit,
						onChange: (e) => de(R.id, { recipeYield: e })
					} : void 0,
					onPrint: () => ie(re({
						store: F,
						title: e.name,
						size: R.label,
						components: R.components,
						index: r,
						batch: {
							amount: M(R.recipeYield) ?? 1,
							unit: R.unit
						}
					})),
					emptyText: "Рецепт порожній. Додайте складники — без них собівартість невідома."
				}, R.id),
				ae
			]
		})
	}) : null;
}
// src/modules/products/data/recipesApi.ts
function et(e) {
	return c.posRequest("post", "/products/components/replace", e);
}
// src/modules/products/lib/techCardLists.ts
function q(e, t) {
	let n = (t.components ?? []).map(k), r = A(e, n, t.id, Math.max(1, t.recipe_yield ?? 1)), i = E(r, t.price_cents), a = n.length === 0 ? "empty" : r.unpriced ? "unpriced" : i != null && i >= 1e4 ? "loss" : null;
	return {
		variantId: t.id,
		label: t.label,
		priceCents: t.price_cents,
		unit: t.unit,
		recipeYield: (t.recipe_yield ?? 1) > 1 ? t.recipe_yield : null,
		cost: r,
		bps: i,
		problem: a
	};
}
function tt(e, t, n) {
	let r = [];
	for (let i of e) {
		if (!i.is_active || i.kind !== "composite" || i.sellable !== !1 !== n) continue;
		let e = i.variants.filter((e) => e.is_active).map((e) => q(t, e));
		if (e.length === 0) continue;
		let a = e.map((e) => e.bps).filter((e) => e != null);
		r.push({
			productId: i.id,
			name: i.name,
			tagIds: i.tag_ids,
			madeAhead: i.stock_mode !== "derived",
			sizes: e,
			problems: [...new Set(e.map((e) => e.problem).filter((e) => e != null))],
			worstBps: a.length > 0 ? Math.max(...a) : null
		});
	}
	return nt(r);
}
function nt(e) {
	return [...e].sort((e, t) => e.worstBps == null && t.worstBps == null ? e.name.localeCompare(t.name, "uk") : e.worstBps == null ? 1 : t.worstBps == null ? -1 : t.worstBps - e.worstBps || e.name.localeCompare(t.name, "uk"));
}
function rt(e) {
	return e.problems.length > 0;
}
function it(e, t) {
	return t != null && e.worstBps != null && e.worstBps > t && e.worstBps < 1e4;
}
var at = {
	empty: "немає рецепта",
	unpriced: "немає ціни складника",
	loss: "дорожче за ціну"
};
function J(e, t, n, r) {
	let i = e.get(t);
	if (i) for (let t of i.components) {
		let i = e.get(t.component_variant_id);
		r.add(t.component_variant_id), i?.derived && !n.has(i.variantId) && (n.add(i.variantId), J(e, i.variantId, n, r));
	}
}
function ot(e, t, n = []) {
	let r = /* @__PURE__ */ new Map();
	for (let n of e) if (n.is_active && n.kind === "composite") for (let e of n.variants) {
		if (!e.is_active) continue;
		let i = /* @__PURE__ */ new Set();
		J(t, e.id, /* @__PURE__ */ new Set([e.id]), i);
		for (let e of i) {
			let t = r.get(e) ?? /* @__PURE__ */ new Map();
			t.set(n.id, n.name), r.set(e, t);
		}
	}
	let i = /* @__PURE__ */ new Map();
	for (let e of n) for (let t of e.modifiers) t.component_variant_id != null && i.set(t.component_variant_id, (i.get(t.component_variant_id) ?? 0) + 1);
	let a = [];
	for (let n of e) if (n.is_active) for (let e of n.variants) {
		if (!e.is_active) continue;
		let o = t.get(e.id);
		if (!o || o.derived) continue;
		let s = r.get(e.id), c = i.get(e.id) ?? 0;
		(s || c !== 0 || n.sellable === !1) && a.push({
			variantId: e.id,
			productId: n.id,
			caption: o.caption,
			unit: e.unit,
			costMilli: w(e),
			prepLossBps: e.prep_loss_bps ?? null,
			quantity: e.quantity,
			usedIn: [...(s ?? /* @__PURE__ */ new Map()).entries()].map(([e, t]) => ({
				productId: e,
				name: t
			})).sort((e, t) => e.name.localeCompare(t.name, "uk")),
			modifierUses: c
		});
	}
	return a.sort((e, t) => Number(e.costMilli > 0) - Number(t.costMilli > 0) || e.caption.localeCompare(t.caption, "uk"));
}
function Y(e, t) {
	let n = 0, r = /* @__PURE__ */ new Set();
	for (let i of e) if (i.is_active) for (let e of i.variants) (e.components ?? []).some((e) => e.component_variant_id === t) && (n += 1, r.add(i.id));
	return {
		recipes: n,
		productIds: [...r]
	};
}
// src/modules/products/components/ReplaceIngredientDialog.tsx
function st({ row: e, products: t, costs: r, options: a, onDone: o, onClose: s }) {
	let [c, l] = i(null), [u, d] = i("1"), [f, p] = i(!0), [m, h] = i(!1), [g, _] = i(null), v = n(() => a.filter((t) => t.variant_id !== e.variantId), [a, e.variantId]), y = c == null ? null : v.find((e) => e.variant_id === c) ?? null, b = n(() => Y(t, e.variantId), [t, e.variantId]), C = Number(u.trim().replace(",", ".")), w = Number.isFinite(C) && C > 0 && C <= 1e3, T = y != null && y.unit !== e.unit, E = b.recipes === 0 && (!f || e.modifierUses === 0);
	async function D() {
		if (!(m || c == null || !w || E)) {
			h(!0), _(null);
			try {
				o(await et({
					from_variant_id: e.variantId,
					to_variant_id: c,
					factor: C,
					include_modifiers: f && e.modifierUses > 0
				}), y?.caption ?? "");
			} catch (e) {
				_(oe(e, "Не вдалося замінити")), h(!1);
			}
		}
	}
	return /* @__PURE__ */ W(x, {
		title: `Замінити «${e.caption}»`,
		description: "В усіх рецептах, де він є. Назад — тією самою дією навпаки.",
		onClose: s,
		onSubmit: (e) => {
			e.preventDefault(), D();
		},
		testId: "replace-ingredient-dialog",
		footer: /* @__PURE__ */ G(U, { children: [
			/* @__PURE__ */ G("span", {
				className: "mr-auto text-[14px] text-sq-secondary",
				"data-testid": "replace-preview",
				children: [b.recipes > 0 ? `Зміниться ${b.recipes} ${H(b.recipes, [
					"рецепт",
					"рецепти",
					"рецептів"
				])}` : "У рецептах його немає", f && e.modifierUses > 0 ? ` і ${e.modifierUses} ${H(e.modifierUses, [
					"відповідь",
					"відповіді",
					"відповідей"
				])} модифікаторів` : ""]
			}),
			/* @__PURE__ */ W("button", {
				type: "button",
				className: "sq-btn-quiet",
				onClick: s,
				children: "Скасувати"
			}),
			/* @__PURE__ */ W("button", {
				type: "submit",
				className: "pos-btn-primary min-h-11 px-6 rounded-sq text-[15px] disabled:opacity-50",
				disabled: m || c == null || !w || E,
				"data-testid": "replace-save",
				children: m ? "Заміна…" : "Замінити"
			})
		] }),
		children: /* @__PURE__ */ G("div", {
			className: "space-y-4 pb-3",
			children: [
				g && /* @__PURE__ */ W("div", {
					className: "rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm",
					role: "alert",
					"data-testid": "replace-error",
					children: g
				}),
				/* @__PURE__ */ G("div", {
					className: "flex flex-col gap-1.5",
					children: [/* @__PURE__ */ W("span", {
						className: S,
						children: "На що замінити"
					}), /* @__PURE__ */ W(B, {
						options: v,
						value: c,
						onChange: l,
						placeholder: "Почніть набирати назву…",
						ariaLabel: "На що замінити",
						noteOf: (e) => {
							let t = r.get(e.variant_id);
							return t && t.costMilli > 0 ? R(t.costMilli, e.unit) : e.unit;
						},
						surface: "page",
						testId: "replace-to"
					})]
				}),
				/* @__PURE__ */ G("label", {
					className: "flex flex-col gap-1.5 max-w-[14rem]",
					children: [
						/* @__PURE__ */ W("span", {
							className: S,
							children: "Помножити кількості на"
						}),
						/* @__PURE__ */ W("input", {
							className: "sq-input tabular-nums",
							inputMode: "decimal",
							value: u,
							onChange: (e) => d(e.target.value),
							"data-testid": "replace-factor"
						}),
						!w && /* @__PURE__ */ W("span", {
							className: "text-sm text-red-600",
							children: "Вкажіть множник більший за нуль — порожнім він не буває"
						})
					]
				}),
				/* @__PURE__ */ W("p", {
					className: `text-[13px] leading-relaxed ${T ? "text-amber-700" : "text-sq-muted"}`,
					children: T ? `Одиниці різні: було в «${e.unit}», стане в «${y?.unit}». Число в рецепті лишиться тим самим, помноженим на множник, — перевірте його.` : "1 — кількості лишаються як є. Якщо нова заміна вже є в рецепті, кількості складуться."
				}),
				e.modifierUses > 0 && /* @__PURE__ */ G("label", {
					className: "inline-flex items-center gap-2 min-h-9 text-[15px] text-sq-text cursor-pointer",
					children: [/* @__PURE__ */ W("input", {
						type: "checkbox",
						className: "w-4 h-4 shrink-0 accent-[rgb(var(--sq-blue-rgb))]",
						checked: f,
						onChange: (e) => p(e.target.checked),
						"data-testid": "replace-modifiers"
					}), "І у відповідях модифікаторів, що його списують"]
				})
			]
		})
	});
}
// src/lib/parseDelimited.ts
var X = [
	";",
	",",
	"	",
	"|"
];
function Z(e) {
	let t = e.split(/\r?\n/).find((e) => e.trim()) ?? "", n = ";", r = 0;
	for (let e of X) {
		let i = 0, a = !1;
		for (let n = 0; n < t.length; n++) {
			let r = t[n];
			r === "\"" ? a = !a : !a && r === e && i++;
		}
		i > r && (n = e, r = i);
	}
	return n;
}
function Q(e, t, n = !1) {
	let r = [], i = [], a = "", o = !1, s = () => {
		i.push(a.trim()), a = "";
	}, c = () => {
		s(), (n || i.some((e) => e !== "")) && r.push(i), i = [];
	};
	for (let n = 0; n < e.length; n++) {
		let r = e[n];
		o ? r === "\"" ? e[n + 1] === "\"" ? (a += "\"", n++) : o = !1 : a += r : r === "\"" ? o = !0 : r === t ? s() : r === "\n" ? c() : r !== "\r" && (a += r);
	}
	return (a !== "" || i.length > 0) && c(), r;
}
function ct(e, t = {}) {
	let { text: n, encoding: r } = function(e) {
		try {
			return {
				text: new TextDecoder("utf-8", { fatal: !0 }).decode(e).replace(/^\uFEFF/, ""),
				encoding: "utf-8"
			};
		} catch {
			return {
				text: new TextDecoder("windows-1251").decode(e),
				encoding: "windows-1251"
			};
		}
	}(e), i = Z(n), a = Q(n.replace(/(\r?\n)+$/, ""), i, t.keepEmptyRows ?? !1);
	if (a.length === 0) return {
		headers: [],
		rows: [],
		delimiter: i,
		encoding: r
	};
	let o = t.hasHeader ?? !0, s = a.reduce((e, t) => Math.max(e, t.length), 0), c = o ? a[0].map((e, t) => e || `Колонка ${t + 1}`) : Array.from({ length: s }, (e, t) => `Колонка ${t + 1}`), l = o ? a.slice(1) : a;
	return {
		headers: Array.from({ length: s }, (e, t) => c[t] ?? `Колонка ${t + 1}`),
		rows: l.map((e) => Array.from({ length: s }, (t, n) => e[n] ?? "")),
		delimiter: i,
		encoding: r
	};
}
function lt(e) {
	return typeof e.arrayBuffer == "function" ? e.arrayBuffer() : new Promise((t, n) => {
		let r = new FileReader();
		r.onload = () => t(r.result), r.onerror = () => n(r.error ?? /* @__PURE__ */ Error("Не вдалося прочитати файл")), r.readAsArrayBuffer(e);
	});
}
// src/lib/csv.ts
function ut(e) {
	let t = String(e);
	return /[";\n]/.test(t) ? `"${t.replace(/"/g, "\"\"")}"` : t;
}
var dt = "﻿", en = [
	{
		key: "dish",
		title: "Страва",
		match: /страв|dish|блюд/i
	},
	{
		key: "variant",
		title: "Варіант",
		match: /варіант|розмір|variant|size/i
	},
	{
		key: "ingredient",
		title: "Складник",
		match: /складник|інгредієнт|ingredient|сировин/i
	},
	{
		key: "quantity",
		title: "Кількість",
		match: /кількість|к-сть|qty|quantity|вага|обсяг/i
	},
	{
		key: "unit",
		title: "Од.",
		match: /^од|одиниц|unit/i
	},
	{
		key: "price",
		title: "Ціна закупівлі",
		match: /ціна|price|вартість/i
	},
	{
		key: "yield",
		title: "Вихід",
		match: /вихід|выход|yield/i
	}
];
function tn(e) {
	let t = {}, n = /* @__PURE__ */ new Set();
	for (let r of en) {
		let i = e.findIndex((e, t) => !n.has(t) && r.match.test(e.trim()));
		t[r.key] = i >= 0 ? i : null, i >= 0 && n.add(i);
	}
	return t;
}
function nn(e) {
	let t = tn(e.headers), n = t.dish != null && t.ingredient != null, r = n ? t : {
		dish: 0,
		variant: 1,
		ingredient: 2,
		quantity: 3,
		unit: 4,
		price: 5,
		yield: 6
	}, i = n ? e.rows : [e.headers, ...e.rows], a = n ? 2 : 1, o = (e, t) => {
		let n = r[t];
		return n == null ? "" : (e[n] ?? "").trim();
	};
	return {
		rows: i.map((e, t) => ({
			line: a + t,
			dish: o(e, "dish"),
			variant: o(e, "variant"),
			ingredient: o(e, "ingredient"),
			quantity: o(e, "quantity"),
			unit: o(e, "unit"),
			price: o(e, "price"),
			yield: o(e, "yield")
		})).filter((e) => e.dish || e.ingredient || e.quantity),
		headerFound: n
	};
}
var rn = [
	[
		"Страва",
		"Варіант",
		"Складник",
		"Кількість",
		"Од.",
		"Ціна закупівлі (грн за кг / л / шт)",
		"Вихід (для напівфабрикату на варку)"
	],
	[
		"Борщ",
		"",
		"Буряк",
		"80",
		"г",
		"20",
		""
	],
	[
		"Борщ",
		"",
		"Капуста",
		"50",
		"г",
		"15",
		""
	],
	[
		"Борщ",
		"",
		"Яловичина",
		"70",
		"г",
		"280",
		""
	],
	[
		"Взвар",
		"1 л",
		"Сухофрукти",
		"120",
		"г",
		"200",
		""
	],
	[
		"Взвар",
		"1 л",
		"Цукор",
		"30",
		"г",
		"40",
		""
	],
	[
		"Взвар",
		"300 мл",
		"Сухофрукти",
		"40",
		"г",
		"",
		""
	],
	[
		"Взвар",
		"300 мл",
		"Цукор",
		"10",
		"г",
		"",
		""
	],
	[
		"Шашлик ПФ",
		"",
		"Шия свинна",
		"2",
		"кг",
		"300",
		"1,9 кг"
	],
	[
		"Шашлик ПФ",
		"",
		"Цибуля",
		"500",
		"г",
		"20",
		""
	],
	[
		"Шашлик",
		"",
		"Шашлик ПФ",
		"125",
		"г",
		"",
		""
	],
	[
		"Шашлик",
		"",
		"Лаваш",
		"50",
		"г",
		"80",
		""
	]
], an = (e) => `${(e / 100).toLocaleString("uk-UA", { maximumFractionDigits: 1 })} %`;
function on({ onClose: e, onApplied: t }) {
	let n = r(null), [a, o] = i(null), [s, c] = i(null), [u, d] = i(null), [f, p] = i(!1), [m, h] = i(null);
	async function g(e) {
		o(e.name), d(null), h(null);
		try {
			let { rows: t } = nn(ct(await lt(e), { keepEmptyRows: !0 }));
			if (t.length === 0) {
				c(null), h("У файлі немає рядків з техкартами");
				return;
			}
			c(t), p(!0), d(await L(t, !1));
		} catch (e) {
			h(sn(e));
		} finally {
			p(!1);
		}
	}
	async function _() {
		if (s) {
			p(!0), h(null);
			try {
				let e = await L(s, !0);
				d(e), e.applied && t();
			} catch (e) {
				h(sn(e));
			} finally {
				p(!1);
			}
		}
	}
	let v = u?.dishes.filter((e) => e.error) ?? [];
	return /* @__PURE__ */ W(x, {
		title: "Імпорт техкарт з таблиці",
		description: "Страва, варіант, складник, кількість (г, мл, шт), ціна закупівлі за кг, л чи шт. Складники, яких немає, створяться поза меню; страви стануть техкартами. Ціни замінить перший прихід.",
		onClose: e,
		size: "lg",
		testId: "tech-cards-import",
		footer: /* @__PURE__ */ G("div", {
			className: "flex flex-wrap items-center justify-between gap-2",
			children: [/* @__PURE__ */ W("button", {
				type: "button",
				className: "text-sm text-sq-blue font-semibold",
				onClick: () => function(e, t) {
					let n = new Blob([dt + t], { type: "text/csv;charset=utf-8;" }), r = URL.createObjectURL(n), i = document.createElement("a");
					i.href = r, i.download = e, document.body.appendChild(i), i.click(), i.remove(), URL.revokeObjectURL(r);
				}("tekhkarty-zrazok.csv", rn.map((e) => e.map(ut).join(";")).join("\r\n")),
				children: "Завантажити зразок"
			}), /* @__PURE__ */ G("div", {
				className: "flex gap-2",
				children: [/* @__PURE__ */ W("button", {
					type: "button",
					onClick: e,
					className: "sq-btn-quiet",
					children: u?.applied ? "Готово" : "Скасувати"
				}), u && !u.applied && /* @__PURE__ */ W("button", {
					type: "button",
					disabled: f || !u.ok,
					onClick: () => void _(),
					className: "sq-btn-primary",
					children: f ? "Застосовую…" : `Застосувати (${u.totals.dishes})`
				})]
			})]
		}),
		children: /* @__PURE__ */ G("div", {
			className: "space-y-4 text-sm",
			children: [
				/* @__PURE__ */ G("div", {
					className: "flex flex-wrap items-center gap-3",
					children: [
						/* @__PURE__ */ W("input", {
							ref: n,
							type: "file",
							accept: ".csv,text/csv,text/plain",
							"aria-label": "Файл техкарт",
							className: "hidden",
							onChange: (e) => {
								let t = e.target.files?.[0];
								t && g(t), e.target.value = "";
							}
						}),
						/* @__PURE__ */ W("button", {
							type: "button",
							onClick: () => n.current?.click(),
							disabled: f,
							className: "sq-btn-quiet",
							children: a ? "Інший файл" : "Обрати файл CSV"
						}),
						a && /* @__PURE__ */ G("span", {
							className: "text-sq-secondary",
							children: [a, s ? ` · рядків: ${s.length}` : ""]
						}),
						f && !u && /* @__PURE__ */ W("span", {
							className: "text-sq-secondary",
							children: "Перевіряю…"
						})
					]
				}),
				m && /* @__PURE__ */ W("p", {
					className: "rounded-sq bg-red-50 px-3 py-2 text-red-700",
					children: m
				}),
				u?.applied && /* @__PURE__ */ G("p", {
					role: "status",
					className: "rounded-sq bg-emerald-50 px-3 py-2 text-emerald-900",
					children: [
						"Готово: техкарт ",
						u.totals.dishes,
						", нових складників ",
						u.totals.ingredients_new,
						", цін записано",
						" ",
						u.totals.prices_set,
						"."
					]
				}),
				u && !u.applied && /* @__PURE__ */ G("p", {
					className: "text-sq-text",
					"data-testid": "tech-cards-import-totals",
					children: [
						"Страв: ",
						u.totals.dishes,
						" (стануть техкартами: ",
						u.totals.becomes_derived,
						", оновляться:",
						" ",
						u.totals.replaced,
						") · нових складників: ",
						u.totals.ingredients_new,
						" · цін: ",
						u.totals.prices_set
					]
				}),
				u && (u.errors.length > 0 || v.length > 0) && /* @__PURE__ */ G("div", {
					className: "rounded-sq bg-red-50 px-3 py-2 text-red-800",
					"data-testid": "tech-cards-import-errors",
					children: [/* @__PURE__ */ W("p", {
						className: "font-semibold",
						children: "Виправте в таблиці й завантажте знову — поки є помилки, нічого не записується:"
					}), /* @__PURE__ */ G("ul", {
						className: "mt-1 list-disc space-y-0.5 pl-5",
						children: [u.errors.map((e) => /* @__PURE__ */ W("li", { children: e }, e)), v.map((e) => /* @__PURE__ */ W("li", { children: e.error }, `${e.dish}|${e.variant ?? ""}`))]
					})]
				}),
				u && u.warnings.length > 0 && /* @__PURE__ */ W("ul", {
					className: "space-y-0.5 rounded-sq bg-amber-50 px-3 py-2 text-amber-900",
					children: u.warnings.map((e) => /* @__PURE__ */ W("li", { children: e }, e))
				}),
				u && u.dishes.some((e) => !e.error) && /* @__PURE__ */ G("table", {
					className: "sq-table",
					children: [/* @__PURE__ */ W("thead", { children: /* @__PURE__ */ G("tr", { children: [
						/* @__PURE__ */ W("th", { children: "Страва" }),
						/* @__PURE__ */ W("th", {
							className: "text-right",
							children: "Складників"
						}),
						/* @__PURE__ */ W("th", {
							className: "text-right",
							children: "Собівартість"
						}),
						/* @__PURE__ */ W("th", {
							className: "text-right",
							children: "Ціна"
						}),
						/* @__PURE__ */ W("th", {
							className: "text-right",
							children: "Food cost"
						})
					] }) }), /* @__PURE__ */ W("tbody", { children: u.dishes.filter((e) => !e.error).map((e) => /* @__PURE__ */ G("tr", { children: [
						/* @__PURE__ */ G("td", { children: [
							e.dish,
							e.variant ? /* @__PURE__ */ G("span", {
								className: "text-sq-secondary",
								children: [" · ", e.variant]
							}) : null,
							e.becomes === "replaced" ? /* @__PURE__ */ W("span", {
								className: "text-sq-secondary",
								children: " · оновиться"
							}) : null,
							e.recipe_yield == null ? null : /* @__PURE__ */ G("span", {
								className: "text-sq-secondary",
								children: [" · склад на вихід ", e.recipe_yield.toLocaleString("uk-UA")]
							})
						] }),
						/* @__PURE__ */ W("td", {
							className: "text-right tabular-nums",
							children: e.components.length
						}),
						/* @__PURE__ */ W("td", {
							className: "text-right tabular-nums",
							children: e.cost_cents == null ? "—" : l(e.cost_cents)
						}),
						/* @__PURE__ */ W("td", {
							className: "text-right tabular-nums",
							children: e.price_cents == null ? "—" : l(e.price_cents)
						}),
						/* @__PURE__ */ W("td", {
							className: "text-right tabular-nums",
							children: e.food_cost_bps == null ? "—" : an(e.food_cost_bps)
						})
					] }, `${e.dish}|${e.variant ?? ""}`)) })]
				})
			]
		})
	});
}
function sn(e) {
	let t = e?.response?.data;
	return t?.error ? t.error : e instanceof Error ? e.message : "Не вдалося перевірити таблицю";
}
function cn(e, t) {
	let { per: n, label: r } = j(t);
	return n > 1 && Math.abs(e) >= n ? `${String(Math.round(e / n * 1e3) / 1e3).replace(".", ",")} ${r}` : `${e} ${t || "шт"}`;
}
function ln({ size: e, single: t, targetBps: n }) {
	let r = e.bps == null ? "plain" : function(e, t) {
		return e >= 1e4 ? "red" : (t == null ? e >= 5e3 : e > t) ? "amber" : "plain";
	}(e.bps, n), i = e.bps == null ? 0 : Math.min(100, e.bps / 100);
	return /* @__PURE__ */ G("div", {
		className: "flex items-center gap-3 min-h-8 text-[15px] tabular-nums",
		"data-testid": `tech-size-${e.variantId}`,
		children: [
			!t && /* @__PURE__ */ W("span", {
				className: "w-14 shrink-0 text-[14px] text-sq-secondary truncate",
				children: e.label || "—"
			}),
			/* @__PURE__ */ W("span", {
				className: "w-20 shrink-0 text-right text-sq-secondary",
				children: e.priceCents > 0 ? O(e.priceCents) : "—"
			}),
			/* @__PURE__ */ G("span", {
				className: "w-24 shrink-0 text-right text-sq-text",
				children: [e.cost.lines.length === 0 ? "—" : `${e.cost.unpriced ? "від " : ""}${O(e.recipeYield == null ? e.cost.cents : e.cost.batchCents)}`, e.recipeYield != null && /* @__PURE__ */ G("span", {
					className: "block text-[12px] text-sq-muted",
					"data-testid": "tech-batch",
					children: ["варка ", N(e.recipeYield, e.unit)]
				})]
			}),
			/* @__PURE__ */ W("span", {
				className: "flex-1 min-w-[7rem] flex items-center gap-2",
				children: e.bps == null ? /* @__PURE__ */ W("span", {
					className: "text-[14px] text-amber-700 truncate",
					"data-testid": "tech-reason",
					children: e.cost.lines.length === 0 ? "немає рецепта" : e.cost.unpriced ? `немає ціни: ${e.cost.missing.slice(0, 2).join(", ")}${e.cost.missing.length > 2 ? "…" : ""}` : "немає ціни продажу"
				}) : /* @__PURE__ */ G(U, { children: [/* @__PURE__ */ W("span", {
					className: "flex-1 h-1.5 rounded-full bg-sq-empty overflow-hidden",
					"aria-hidden": !0,
					children: /* @__PURE__ */ W("span", {
						className: `block h-full rounded-full ${r === "red" ? "bg-red-500" : r === "amber" ? "bg-amber-500" : "bg-sq-blue"}`,
						style: { width: `${i}%` }
					})
				}), /* @__PURE__ */ W("span", {
					className: `w-16 shrink-0 text-right ${r === "red" ? "text-red-600 font-semibold" : r === "amber" ? "text-amber-700 font-medium" : "text-sq-text"}`,
					"data-testid": "tech-food-cost",
					children: te(e.bps)
				})] })
			}),
			/* @__PURE__ */ W("span", {
				className: "hidden sm:block w-24 shrink-0 text-right text-sq-secondary",
				children: e.bps == null ? "" : O(e.priceCents - e.cost.cents)
			})
		]
	});
}
function un({ row: e, targetBps: t, usedIn: n, onOpen: r }) {
	return /* @__PURE__ */ W("li", { children: /* @__PURE__ */ G("button", {
		type: "button",
		onClick: r,
		"data-testid": `tech-card-${e.productId}`,
		className: "w-full text-left rounded-card bg-sq-surface shadow-card px-4 py-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 hover:bg-sq-sidebar/60 transition-colors",
		children: [
			/* @__PURE__ */ G("span", {
				className: "min-w-0 flex-1 basis-52",
				children: [/* @__PURE__ */ W("span", {
					className: "block text-[16px] font-semibold text-sq-heading truncate",
					children: e.name
				}), /* @__PURE__ */ G("span", {
					className: "flex flex-wrap items-center gap-1.5 mt-0.5",
					children: [
						e.problems.map((e) => /* @__PURE__ */ W("span", {
							className: `${b} ${e === "loss" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`,
							children: at[e]
						}, e)),
						e.madeAhead && /* @__PURE__ */ W("span", {
							className: "h-[22px] px-2 rounded-md text-xs font-medium inline-flex items-center whitespace-nowrap ring-1 ring-inset ring-sq-divider text-sq-secondary",
							children: "наперед"
						}),
						n != null && /* @__PURE__ */ W("span", {
							className: "text-[13px] text-sq-muted",
							children: n === 0 ? "ніде не використовується" : `у ${n} ${H(n, [
								"рецепті",
								"рецептах",
								"рецептах"
							])}`
						})
					]
				})]
			}),
			/* @__PURE__ */ W("span", {
				className: "basis-full md:basis-[30rem] md:grow-0 min-w-0 flex flex-col",
				children: e.sizes.map((n) => /* @__PURE__ */ W(ln, {
					size: n,
					single: e.sizes.length === 1,
					targetBps: t
				}, n.variantId))
			}),
			/* @__PURE__ */ W(_, {
				size: 18,
				className: "hidden md:block shrink-0 text-sq-muted"
			})
		]
	}) });
}
function dn({ row: e, onSave: n }) {
	let r = C(e.prepLossBps), [a, o] = i(r), [s, c] = i(!1), [l, u] = i(null);
	t(() => o(r), [r]);
	async function d() {
		if (s || a.trim() === r) return;
		let e = F(a);
		if (e == null) u("від 0 до 99");
		else {
			c(!0), u(null);
			try {
				await n(a.trim() === "" ? null : e);
			} catch {
				u("не збереглося");
			} finally {
				c(!1);
			}
		}
	}
	return /* @__PURE__ */ G("span", {
		className: "inline-flex flex-col items-end",
		children: [/* @__PURE__ */ G("span", {
			className: "inline-flex items-center gap-1.5",
			children: [/* @__PURE__ */ W("input", {
				className: "sq-input !min-h-9 !w-16 text-right tabular-nums",
				inputMode: "decimal",
				placeholder: "—",
				"aria-label": `Відходи при обробці «${e.caption}», %`,
				title: "Звичайні відходи при обробці: шкірка, кістки. Підставляться в рецепт, коли додасте туди цей інгредієнт.",
				value: a,
				disabled: s,
				onChange: (e) => {
					o(e.target.value), u(null);
				},
				onBlur: () => void d(),
				onKeyDown: (e) => {
					e.key === "Enter" && (e.preventDefault(), e.target.blur());
				},
				"data-testid": `ingredient-loss-${e.variantId}`
			}), /* @__PURE__ */ W("span", {
				className: "text-[13px] text-sq-muted whitespace-nowrap",
				children: "% відходів"
			})]
		}), l && /* @__PURE__ */ W("span", {
			className: "text-[12px] text-red-600",
			children: l
		})]
	});
}
function er({ row: e, onSave: n }) {
	let { label: r } = j(e.unit), a = e.costMilli > 0 ? P(ee(e.costMilli, e.unit)) : "", [o, s] = i(a), [c, l] = i(!1), [d, f] = i(null);
	t(() => s(a), [a]);
	async function p() {
		if (c || o.trim() === a) return;
		let t = o.trim() === "" ? 0 : D(u(o), e.unit);
		if (o.trim() !== "" && t <= 0) f("вкажіть ціну");
		else {
			l(!0), f(null);
			try {
				await n(t);
			} catch {
				f("не збереглося");
			} finally {
				l(!1);
			}
		}
	}
	return /* @__PURE__ */ G("span", {
		className: "inline-flex flex-col items-end",
		children: [/* @__PURE__ */ G("span", {
			className: "inline-flex items-center gap-1.5",
			children: [/* @__PURE__ */ W("input", {
				className: `sq-input !min-h-9 !w-24 text-right tabular-nums ${e.costMilli <= 0 ? "ring-1 ring-inset ring-amber-400" : ""}`,
				inputMode: "decimal",
				placeholder: "немає",
				"aria-label": `Ціна закупівлі «${e.caption}» за ${r}, грн`,
				value: o,
				disabled: c,
				onChange: (e) => {
					s(e.target.value), f(null);
				},
				onBlur: () => void p(),
				onKeyDown: (e) => {
					e.key === "Enter" && (e.preventDefault(), e.target.blur());
				},
				"data-testid": `ingredient-price-${e.variantId}`
			}), /* @__PURE__ */ G("span", {
				className: "w-10 text-[13px] text-sq-muted",
				children: ["₴/", r]
			})]
		}), d && /* @__PURE__ */ W("span", {
			className: "text-[12px] text-red-600",
			children: d
		})]
	});
}
function tr() {
	let r = f(), o = ce(r).askDishFacts, l = r.maxCompositionDepth ?? 1, [u, d] = s(), _ = u.get("tab") === "preps" ? "preps" : u.get("tab") === "ingredients" ? "ingredients" : "dishes", b = u.get("show"), x = b === "attention" || b === "over" || b === "none" ? b : "all", [S, w] = i(null), [T, E] = i([]), [D, O] = i([]), [k, ee] = i(null), [A, j] = i(null), [M, N] = i(""), [P, re] = i(""), [F, I] = i(() => {
		let e = Number(u.get("open"));
		return Number.isInteger(e) && e > 0 ? e : null;
	}), [L, R] = i(null), [oe, B] = i(null), [se, le] = i(!1), [K, et] = ae(), [q, nt] = i(() => K == null ? "" : String(K / 100).replace(".", ",")), at = u.get("open");
	t(() => {
		let e = Number(at);
		Number.isInteger(e) && e > 0 && I(e);
	}, [at]);
	let J = e(async () => {
		let [e, t, n] = await Promise.all([
			c.getProducts(),
			c.getTags().catch(() => []),
			c.listModifierGroups().catch(() => [])
		]);
		w(e), E(t), O(n);
	}, []);
	t(() => {
		J().catch(() => {
			w([]), ee("Не вдалося завантажити техкарти");
		});
	}, [J]);
	let Y = n(() => S ?? [], [S]), X = n(() => ne(Y), [Y]), Z = n(() => function(e, t) {
		return tt(e, t, !0);
	}(Y, X), [Y, X]), Q = n(() => function(e, t) {
		return tt(e, t, !1);
	}(Y, X), [Y, X]), ct = n(() => o ? Y.filter((e) => e.is_active && e.kind !== "composite" && e.sellable !== !1).sort((e, t) => e.name.localeCompare(t.name, "uk")) : [], [Y, o]), lt = n(() => ot(Y, X, D), [
		Y,
		X,
		D
	]), ut = n(() => v(T), [T]), dt = n(() => ue(Y).filter((e) => !X.get(e.variant_id)?.derived), [Y, X]), en = e((e) => {
		w((t) => {
			let n = t ?? [];
			return n.some((t) => t.id === e.id) ? n.map((t) => t.id === e.id ? e : t) : [...n, e];
		});
	}, []);
	function tn(e, t) {
		let n = new URLSearchParams(u);
		t == null ? n.delete(e) : n.set(e, t), d(n, { replace: !0 });
	}
	let nn = z(M), rn = (e) => V(e.name, nn) && (P === "" || e.tagIds.includes(P)), an = Z.filter((e) => rn(e) && (x === "attention" ? rt(e) : x !== "over" || it(e, K))), sn = ct.filter((e) => V(e.name, nn) && (P === "" || e.tag_ids.includes(P))), ln = Q.filter(rn), tr = lt.filter((e) => V(e.caption, nn)), nr = Z.filter(rt).length, rr = Z.filter((e) => it(e, K)).length, ir = n(() => {
		let e = /* @__PURE__ */ new Map();
		for (let t of Y) if (t.is_active) for (let n of t.variants) {
			let t = /* @__PURE__ */ new Set();
			for (let r of n.components ?? []) {
				let n = X.get(r.component_variant_id)?.productId;
				n != null && !t.has(n) && (t.add(n), e.set(n, (e.get(n) ?? 0) + 1));
			}
		}
		return e;
	}, [Y, X]), ar = (e, t, n, r = !1) => {
		let i = x === e;
		return /* @__PURE__ */ G("button", {
			type: "button",
			"aria-pressed": i,
			onClick: () => tn("show", e === "all" ? null : e),
			"data-testid": `tech-filter-${e}`,
			className: `inline-flex items-center gap-1.5 min-h-9 px-3 rounded-full text-[14px] whitespace-nowrap ${i ? "bg-sq-blue text-white font-semibold" : "bg-sq-surface ring-1 ring-inset ring-sq-divider text-sq-text font-medium hover:bg-sq-sidebar"}`,
			children: [t, /* @__PURE__ */ W("span", {
				className: `tabular-nums text-[13px] font-normal ${i ? "text-white/80" : r && n > 0 ? "text-amber-700 font-semibold" : "text-sq-muted"}`,
				children: n
			})]
		}, e);
	}, $ = F == null ? null : Y.find((e) => e.id === F) ?? null;
	function or() {
		I(null), u.has("open") && tn("open", null);
	}
	let sr = S !== null && Z.length === 0 && Q.length === 0;
	return /* @__PURE__ */ G("div", {
		className: "animate-fade-up text-sq-text max-w-5xl",
		children: [
			/* @__PURE__ */ W(g, {
				glyph: p,
				title: "Техкарти",
				subtitle: /* @__PURE__ */ G(U, { children: [
					"Скільки коштує зібрати ",
					o ? "страву" : "товар",
					" і яку частку ціни це зʼїдає. Рецепт відкривається тут же. Собівартість рахується",
					" ",
					/* @__PURE__ */ W("strong", {
						className: "font-semibold text-sq-text",
						children: "за останніми цінами закупівлі"
					}),
					" складників, а не за середньою по партіях."
				] }),
				actions: /* @__PURE__ */ G(U, { children: [/* @__PURE__ */ G("label", {
					className: "inline-flex items-center gap-2 text-[15px] text-sq-secondary",
					title: "Ваша ціль: усе, що вище, буде позначено",
					children: [
						"Ціль food cost",
						/* @__PURE__ */ W("input", {
							className: "sq-input !w-16 text-right tabular-nums",
							inputMode: "decimal",
							placeholder: "—",
							"aria-label": "Ціль food cost, %",
							value: q,
							onChange: (e) => nt(e.target.value),
							onBlur: () => {
								let e = ie(q);
								et(e), nt(e == null ? "" : String(e / 100).replace(".", ",")), e == null && x === "over" && tn("show", null);
							},
							onKeyDown: (e) => {
								e.key === "Enter" && e.target.blur();
							},
							"data-testid": "tech-target"
						}),
						"%"
					]
				}), /* @__PURE__ */ W("button", {
					type: "button",
					className: "sq-btn-quiet",
					onClick: () => le(!0),
					children: "Імпорт з таблиці"
				})] })
			}),
			se && /* @__PURE__ */ W(on, {
				onClose: () => le(!1),
				onApplied: () => void J().catch(() => void 0)
			}),
			/* @__PURE__ */ G("div", {
				className: "space-y-4",
				children: [
					k && /* @__PURE__ */ W("div", {
						className: "rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm",
						"data-testid": "tech-cards-error",
						children: k
					}),
					A && /* @__PURE__ */ W("div", {
						className: "rounded-sq bg-emerald-50 text-emerald-800 px-4 py-3 text-sm",
						role: "status",
						"data-testid": "tech-cards-flash",
						children: A
					}),
					S === null && /* @__PURE__ */ W("p", {
						className: "text-[15px] text-sq-muted",
						children: "Завантаження…"
					}),
					S !== null && /* @__PURE__ */ G("div", {
						className: "flex flex-wrap items-center gap-3",
						children: [
							/* @__PURE__ */ W(h, {
								ariaLabel: "Що показати",
								value: _,
								options: [
									{
										value: "dishes",
										label: `${o ? "Страви" : "Товари"} · ${Z.length}`,
										testId: "tech-tab-dishes"
									},
									{
										value: "preps",
										label: `Заготовки · ${Q.length}`,
										testId: "tech-tab-preps"
									},
									{
										value: "ingredients",
										label: `Інгредієнти · ${lt.length}`,
										testId: "tech-tab-ingredients"
									}
								],
								onChange: (e) => {
									let t = new URLSearchParams(u);
									e === "dishes" ? t.delete("tab") : t.set("tab", e), t.delete("show"), d(t, { replace: !0 });
								}
							}),
							/* @__PURE__ */ G("div", {
								className: "relative flex-1 min-w-[12rem] max-w-sm",
								children: [/* @__PURE__ */ W(m, {
									size: 18,
									className: "absolute left-3 top-1/2 -translate-y-1/2 text-sq-muted pointer-events-none"
								}), /* @__PURE__ */ W("input", {
									className: "sq-input !pl-9",
									placeholder: _ === "ingredients" ? "Назва інгредієнта…" : "Назва…",
									"aria-label": "Пошук",
									value: M,
									onChange: (e) => N(e.target.value),
									"data-testid": "tech-search"
								})]
							}),
							_ !== "ingredients" && ut.length > 0 && /* @__PURE__ */ G("select", {
								className: "sq-input !w-auto max-w-[14rem]",
								"aria-label": "Мітка",
								value: P,
								onChange: (e) => re(e.target.value === "" ? "" : Number(e.target.value)),
								"data-testid": "tech-tag",
								children: [/* @__PURE__ */ W("option", {
									value: "",
									children: "Усі мітки"
								}), ut.map((e) => /* @__PURE__ */ W("option", {
									value: e.id,
									children: y(ut, e)
								}, e.id))]
							})
						]
					}),
					S !== null && _ === "dishes" && /* @__PURE__ */ G(U, { children: [
						/* @__PURE__ */ G("div", {
							className: "flex flex-wrap gap-2",
							children: [
								ar("all", "Усі", Z.length),
								ar("attention", "Потребують уваги", nr, !0),
								K != null && ar("over", `Вище цілі ${te(K)}`, rr, !0),
								o && ar("none", "Без рецепта", ct.length)
							]
						}),
						x !== "none" && an.length > 0 && /* @__PURE__ */ G(U, { children: [/* @__PURE__ */ G("div", {
							className: "hidden md:flex items-end gap-5 px-4 text-[12px] leading-4 text-sq-muted",
							"aria-hidden": !0,
							children: [
								/* @__PURE__ */ W("span", { className: "flex-1 basis-52" }),
								/* @__PURE__ */ G("span", {
									className: "basis-[30rem] grow-0 flex items-center gap-3",
									children: [
										/* @__PURE__ */ W("span", { className: "w-14 shrink-0" }),
										/* @__PURE__ */ W("span", {
											className: "w-20 shrink-0 text-right",
											children: "ціна"
										}),
										/* @__PURE__ */ W("span", {
											className: "w-24 shrink-0 text-right",
											children: "собівартість"
										}),
										/* @__PURE__ */ W("span", {
											className: "flex-1 min-w-[7rem] text-right pr-1",
											children: "food cost"
										}),
										/* @__PURE__ */ W("span", {
											className: "w-24 shrink-0 text-right",
											children: "маржа"
										})
									]
								}),
								/* @__PURE__ */ W("span", { className: "w-[18px] shrink-0" })
							]
						}), /* @__PURE__ */ W("ul", {
							className: "space-y-2",
							children: an.map((e) => /* @__PURE__ */ W(un, {
								row: e,
								targetBps: K,
								onOpen: () => I(e.productId)
							}, e.productId))
						})] }),
						x === "none" && /* @__PURE__ */ G(U, { children: [/* @__PURE__ */ W("p", {
							className: "text-[14px] text-sq-muted leading-relaxed max-w-2xl",
							children: "Це продається, але нічого не списує зі складу, і собівартість невідома. Для води в пляшці так і має бути; для страви, яку готують, — варто додати рецепт."
						}), /* @__PURE__ */ G("ul", {
							className: "rounded-card bg-sq-surface shadow-card divide-y divide-sq-divider overflow-hidden",
							children: [sn.map((e) => /* @__PURE__ */ G("li", {
								className: "flex items-center gap-3 px-4 min-h-12 py-1.5",
								"data-testid": `tech-bare-${e.id}`,
								children: [/* @__PURE__ */ W("span", {
									className: "min-w-0 flex-1 text-[15px] text-sq-text truncate",
									children: e.name
								}), /* @__PURE__ */ W(a, {
									to: `/admin/products/${e.id}#recipe`,
									className: "shrink-0 min-h-9 px-2 inline-flex items-center text-[15px] font-semibold text-sq-blue",
									children: "Додати рецепт"
								})]
							}, e.id)), sn.length === 0 && /* @__PURE__ */ W("li", {
								className: "px-4 py-6 text-center text-[15px] text-sq-secondary",
								children: "Усе, що продається, має рецепт."
							})]
						})] }),
						x !== "none" && an.length === 0 && /* @__PURE__ */ G("div", {
							className: "py-10 flex flex-col items-center gap-3 text-center",
							"data-testid": "tech-empty",
							children: [/* @__PURE__ */ W(p, { size: 48 }), /* @__PURE__ */ W("p", {
								className: "text-[15px] text-sq-secondary max-w-md leading-relaxed",
								children: sr ? /* @__PURE__ */ G(U, { children: [
									"Тут зʼявляться ",
									o ? "страви" : "товари",
									", які збирають зі складників. Додайте рецепт у",
									" ",
									/* @__PURE__ */ W(a, {
										to: "/admin/products",
										className: "text-sq-blue font-semibold",
										children: "картці товару"
									}),
									" ",
									"— розділ «",
									o ? "Рецепт" : "Склад",
									"»",
									o && ct.length > 0 ? ", або відкрийте «Без рецепта»" : "",
									"."
								] }) : x === "attention" ? "Усім техкартам можна вірити: рецепти заповнені, ціни складників є, ніщо не продається в мінус." : x === "over" ? "Жодна страва не перевищує вашу ціль." : "Нічого не знайдено."
							})]
						})
					] }),
					S !== null && _ === "preps" && /* @__PURE__ */ G(U, { children: [
						/* @__PURE__ */ W("p", {
							className: "text-[14px] text-sq-muted leading-relaxed max-w-2xl",
							children: "Заготовка — рецепт, який не продається сам, а йде в інші: соус, бульйон, тісто. Щоб зробити її, створіть товар, вимкніть «Продається на касі» й додайте йому рецепт."
						}),
						/* @__PURE__ */ W("ul", {
							className: "space-y-2",
							children: ln.map((e) => /* @__PURE__ */ W(un, {
								row: e,
								targetBps: null,
								usedIn: ir.get(e.productId) ?? 0,
								onOpen: () => I(e.productId)
							}, e.productId))
						}),
						ln.length === 0 && /* @__PURE__ */ W("p", {
							className: "py-8 text-center text-[15px] text-sq-secondary",
							children: Q.length === 0 ? "Заготовок ще немає." : "Нічого не знайдено."
						})
					] }),
					S !== null && _ === "ingredients" && /* @__PURE__ */ G(U, { children: [/* @__PURE__ */ G("p", {
						className: "text-[14px] text-sq-muted leading-relaxed max-w-2xl",
						children: [
							"Усе, що списують рецепти й модифікатори. Постачальник підняв ціну — впишіть нову тут, і собівартість кожної ",
							o ? "страви" : "позиції",
							" з цим інгредієнтом перерахується одразу. Прихід з ціною теж її оновлює. «% відходів» — скільки зазвичай іде в шкірку чи кістки: коли додасте інгредієнт у рецепт, брутто порахується з нетто само."
						]
					}), /* @__PURE__ */ G("ul", {
						className: "rounded-card bg-sq-surface shadow-card divide-y divide-sq-divider",
						children: [tr.map((e) => {
							let t = e.usedIn.length, n = oe === e.variantId;
							return /* @__PURE__ */ G("li", {
								className: "px-4 py-2",
								"data-testid": `ingredient-row-${e.variantId}`,
								children: [/* @__PURE__ */ G("div", {
									className: "flex flex-wrap items-center gap-x-4 gap-y-1.5 min-h-10",
									children: [
										/* @__PURE__ */ G("span", {
											className: "min-w-0 flex-1 basis-48",
											children: [/* @__PURE__ */ W(a, {
												to: `/admin/products/${e.productId}`,
												className: "text-[15px] font-medium text-sq-text hover:text-sq-blue",
												children: e.caption
											}), /* @__PURE__ */ G("span", {
												className: "block text-[13px] text-sq-muted tabular-nums",
												children: ["на складі ", cn(e.quantity, e.unit)]
											})]
										}),
										/* @__PURE__ */ W("button", {
											type: "button",
											className: "shrink-0 min-h-9 px-2 rounded-lg text-[14px] text-sq-blue font-medium hover:bg-sq-sidebar disabled:text-sq-muted disabled:hover:bg-transparent",
											disabled: t === 0,
											"aria-expanded": n,
											onClick: () => B(n ? null : e.variantId),
											"data-testid": `ingredient-uses-${e.variantId}`,
											children: t === 0 && e.modifierUses === 0 ? "ніде не використовується" : [t > 0 ? `у ${t} ${H(t, [
												"рецепті",
												"рецептах",
												"рецептах"
											])}` : "", e.modifierUses > 0 ? `${e.modifierUses} ${H(e.modifierUses, [
												"модифікатор",
												"модифікатори",
												"модифікаторів"
											])}` : ""].filter(Boolean).join(" · ")
										}),
										/* @__PURE__ */ W(er, {
											row: e,
											onSave: async (n) => {
												en(await c.updateVariant(e.variantId, { cost_milli: n })), j(t > 0 ? `«${e.caption}»: ціну збережено, собівартість перераховано в ${t} ${H(t, [
													"рецепті",
													"рецептах",
													"рецептах"
												])}.` : `«${e.caption}»: ціну збережено.`);
											}
										}),
										/* @__PURE__ */ W(dn, {
											row: e,
											onSave: async (t) => {
												en(await c.updateVariant(e.variantId, { prep_loss_bps: t })), j(t == null ? `«${e.caption}»: відходи прибрано.` : `«${e.caption}»: відходи ${C(t) || "0"} % — підставлятимуться в нові рядки рецептів.`);
											}
										}),
										/* @__PURE__ */ W("button", {
											type: "button",
											className: "shrink-0 min-h-9 px-2 rounded-lg text-[14px] font-semibold text-sq-blue hover:bg-sq-sidebar disabled:opacity-30",
											disabled: t === 0 && e.modifierUses === 0,
											onClick: () => R(e),
											"data-testid": `ingredient-replace-${e.variantId}`,
											children: "Замінити…"
										})
									]
								}), n && t > 0 && /* @__PURE__ */ W("ul", {
									className: "mt-1 mb-2 flex flex-wrap gap-1.5",
									"data-testid": `ingredient-used-${e.variantId}`,
									children: e.usedIn.map((e) => /* @__PURE__ */ W("li", { children: /* @__PURE__ */ W("button", {
										type: "button",
										className: "min-h-8 px-2.5 rounded-full bg-sq-sidebar text-[14px] text-sq-text hover:bg-sq-selected",
										onClick: () => I(e.productId),
										children: e.name
									}) }, e.productId))
								})]
							}, e.variantId);
						}), tr.length === 0 && /* @__PURE__ */ W("li", {
							className: "px-4 py-8 text-center text-[15px] text-sq-secondary",
							children: lt.length === 0 ? "Інгредієнтів ще немає: вони зʼявляться, щойно ви додасте їх у рецепт." : "Нічого не знайдено."
						})]
					})] })
				]
			}),
			$ && /* @__PURE__ */ W(de, {
				product: $,
				products: Y,
				costs: X,
				maxDepth: l,
				units: r.units,
				targetBps: K,
				kitchen: o,
				onProductChanged: en,
				onSaved: () => {
					or(), j(`«${$.name}»: рецепт збережено.`), J().catch(() => void 0);
				},
				onClose: or
			}, $.id),
			L && /* @__PURE__ */ W(st, {
				row: L,
				products: Y,
				costs: X,
				options: dt,
				onDone: (e, t) => {
					R(null), j(`«${L.caption}» замінено на «${t}»: ${e.recipes} ${H(e.recipes, [
						"рецепт",
						"рецепти",
						"рецептів"
					])}` + (e.modifiers > 0 ? ` і ${e.modifiers} ${H(e.modifiers, [
						"відповідь",
						"відповіді",
						"відповідей"
					])} модифікаторів` : "") + "."), J().catch(() => void 0);
				},
				onClose: () => R(null)
			})
		]
	});
}
export { tr as TechCardsPage };
