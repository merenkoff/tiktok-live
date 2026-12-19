import { useCallback as e, useEffect as t, useMemo as n, useRef as r, useState as i } from "react";
import { Link as a, useNavigate as o, useSearchParams as s } from "react-router-dom";
import { api as c, formatUah as l, uahInputToCents as u, useAuthStore as d, useVertical as f } from "@pos/platform";
import { f as p, k as m, r as h, t as g, u as _ } from "./Page-B1f_23x0.js";
import { a as v, o as y, r as b, s as x, t as S } from "./formStyles-D6WRE0RY.js";
import { A as C, B as w, D as T, F as E, I as D, L as O, M as k, N as ee, O as te, P as ne, R as re, V as A, _ as j, a as M, c as N, i as ie, j as ae, o as oe, r as P, s as se, t as F, z as I } from "./techCardsApi-L_20tbbW.js";
import { S as ce, _ as L, a as R, f as z, h as B, i as le, n as ue, r as de, t as fe } from "./ingredientOptions-TPpkaEgu.js";
import { Fragment as V, jsx as H, jsxs as U } from "react/jsx-runtime";
// src/modules/products/components/RecipeDialog.tsx
function W(e) {
	return e.variants.filter((e) => e.is_active).map((e) => ({
		id: e.id,
		label: e.label,
		price: N(e.price_cents),
		unit: e.unit,
		recipeYield: e.recipe_yield == null ? "" : String(e.recipe_yield),
		components: (e.components ?? []).map(k)
	}));
}
function pe({ product: e, products: t, costs: r, maxDepth: s, units: l, targetBps: f, kitchen: p, onProductChanged: m, onSaved: h, onClose: g }) {
	let _ = n(() => W(e), [e]), [v, y] = i(_), [b, S] = i(_[0]?.id ?? 0), [C, w] = i(!1), [D, O] = i(null), [ee, ne] = i(!1), [A, M] = i(null), N = o(), ae = d((e) => e.auth?.store.name ?? ""), { print: oe, portal: se } = P(), F = n(() => fe([...t], {
		excludeProductId: e.id,
		maxDepth: s
	}), [
		t,
		e.id,
		s
	]), I = v.find((e) => e.id === b) ?? v[0], L = v.filter((e, t) => JSON.stringify(e) !== JSON.stringify(_[t])), R = L.length > 0, z = e.sellable !== !1, B = de(R && !C, (e) => {
		ne(!1), M(e);
	}), ue = n(() => {
		let n = [];
		for (let t of v) t.id !== I?.id && t.components.length > 0 && n.push({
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
		I?.id,
		t,
		e.id,
		e.name
	]);
	function pe(e, t) {
		y((n) => n.map((n) => n.id === e ? {
			...n,
			...t
		} : n)), O(null);
	}
	async function me() {
		if (!C && R) {
			for (let e of L) {
				if (z && u(e.price) <= 0) {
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
				for (let e of L) try {
					await c.updateVariant(e.id, {
						components: e.components,
						price_cents: u(e.price),
						...p ? { recipe_yield: j(e.recipeYield) } : {}
					});
				} catch (t) {
					throw S(e.id), t;
				}
				h();
			} catch (e) {
				O(ce(e, "Не вдалося зберегти рецепт")), w(!1);
			}
		}
	}
	function G() {
		M(null), R && !C ? ne(!0) : g();
	}
	let K = (e) => {
		if (e.components.length === 0) return "немає рецепта";
		let t = E(re(r, e.components, e.id, j(e.recipeYield) ?? 1), u(e.price));
		return t == null ? "собівартість невідома" : te(t);
	};
	return I ? /* @__PURE__ */ H(x, {
		title: e.name,
		description: e.stock_mode === "derived" ? "Збирається, коли продається: продаж списує ці складники зі складу." : "Робиться наперед: складники списує документ «Виробництво».",
		size: "lg",
		onClose: G,
		onSubmit: (e) => {
			e.preventDefault(), me();
		},
		testId: "recipe-dialog",
		footer: A ? /* @__PURE__ */ U(V, { children: [
			/* @__PURE__ */ H("span", {
				className: "mr-auto text-[15px] text-sq-text",
				children: "Перейти без збереження рецепта?"
			}),
			/* @__PURE__ */ H("button", {
				type: "button",
				className: "sq-btn-quiet",
				onClick: () => M(null),
				children: "Ні, повернутись"
			}),
			/* @__PURE__ */ H("button", {
				type: "button",
				className: "min-h-11 px-4 rounded-sq text-[15px] font-semibold text-red-600 hover:bg-red-50",
				onClick: () => {
					M(null), B(A) || N(A);
				},
				"data-testid": "recipe-dialog-leave",
				children: "Перейти"
			})
		] }) : ee ? /* @__PURE__ */ U(V, { children: [
			/* @__PURE__ */ H("span", {
				className: "mr-auto text-[15px] text-sq-text",
				children: "Закрити без збереження?"
			}),
			/* @__PURE__ */ H("button", {
				type: "button",
				className: "sq-btn-quiet",
				onClick: () => ne(!1),
				children: "Ні, повернутись"
			}),
			/* @__PURE__ */ H("button", {
				type: "button",
				className: "min-h-11 px-4 rounded-sq text-[15px] font-semibold text-red-600 hover:bg-red-50",
				onClick: g,
				"data-testid": "recipe-dialog-discard",
				children: "Закрити"
			})
		] }) : /* @__PURE__ */ U(V, { children: [
			/* @__PURE__ */ H(a, {
				to: le(e.id),
				className: "mr-auto min-h-11 px-2 inline-flex items-center text-[15px] font-semibold text-sq-blue",
				children: "Відкрити картку"
			}),
			/* @__PURE__ */ H("button", {
				type: "button",
				className: "sq-btn-quiet",
				onClick: G,
				children: "Скасувати"
			}),
			/* @__PURE__ */ H("button", {
				type: "submit",
				className: "pos-btn-primary min-h-11 px-6 rounded-sq text-[15px] disabled:opacity-50",
				disabled: C || !R,
				"data-testid": "recipe-dialog-save",
				children: C ? "Збереження…" : "Зберегти"
			})
		] }),
		children: /* @__PURE__ */ U("div", {
			className: "space-y-4 pb-3",
			children: [
				D && /* @__PURE__ */ H("div", {
					className: "rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm",
					role: "alert",
					"data-testid": "recipe-dialog-error",
					children: D
				}),
				v.length > 1 && /* @__PURE__ */ H("div", {
					className: "flex flex-wrap gap-2",
					role: "tablist",
					"aria-label": "Розмір",
					children: v.map((e) => {
						let t = e.id === I.id;
						return /* @__PURE__ */ U("button", {
							type: "button",
							role: "tab",
							"aria-selected": t,
							onClick: () => S(e.id),
							"data-testid": `recipe-dialog-tab-${e.id}`,
							className: `min-h-11 px-3.5 rounded-[10px] text-left ${t ? "bg-sq-blue/[0.08] ring-2 ring-inset ring-sq-blue" : "bg-sq-surface ring-1 ring-inset ring-sq-divider hover:bg-sq-sidebar"}`,
							children: [/* @__PURE__ */ H("span", {
								className: `block text-[15px] ${t ? "font-semibold text-sq-blue" : "font-medium text-sq-text"}`,
								children: e.label || "Варіант"
							}), /* @__PURE__ */ H("span", {
								className: "block text-[12px] text-sq-muted tabular-nums",
								children: K(e)
							})]
						}, e.id);
					})
				}),
				z && /* @__PURE__ */ U("label", {
					className: "flex flex-col gap-1.5 max-w-[14rem]",
					children: [/* @__PURE__ */ H("span", {
						className: "text-[13px] font-semibold text-sq-secondary",
						children: "Ціна продажу, грн"
					}), /* @__PURE__ */ H("input", {
						className: "sq-input tabular-nums",
						inputMode: "decimal",
						value: I.price,
						onChange: (e) => pe(I.id, { price: e.target.value }),
						"data-testid": "recipe-dialog-price"
					})]
				}),
				/* @__PURE__ */ H(T, {
					value: I.components,
					options: F,
					onChange: (e) => pe(I.id, { components: e }),
					money: {
						index: r,
						priceCents: u(I.price),
						targetBps: f,
						selfId: I.id,
						onSetCost: async (e, t) => {
							m(await c.updateVariant(e, { cost_milli: t }));
						}
					},
					create: {
						units: l,
						onCreated: m
					},
					sources: ue,
					cardHref: le,
					losses: p,
					batch: p ? {
						value: I.recipeYield,
						unit: I.unit,
						onChange: (e) => pe(I.id, { recipeYield: e })
					} : void 0,
					onPrint: () => oe(ie({
						store: ae,
						title: e.name,
						size: I.label,
						components: I.components,
						index: r,
						batch: {
							amount: j(I.recipeYield) ?? 1,
							unit: I.unit
						}
					})),
					emptyText: "Рецепт порожній. Додайте складники — без них собівартість невідома."
				}, I.id),
				se
			]
		})
	}) : null;
}
// src/modules/products/data/recipesApi.ts
function me(e) {
	return c.posRequest("post", "/products/components/replace", e);
}
// src/modules/products/lib/techCardLists.ts
function G(e, t) {
	let n = (t.components ?? []).map(k), r = re(e, n, t.id, Math.max(1, t.recipe_yield ?? 1)), i = E(r, t.price_cents), a = n.length === 0 ? "empty" : r.unpriced ? "unpriced" : i != null && i >= 1e4 ? "loss" : null;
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
function K(e, t, n) {
	let r = [];
	for (let i of e) {
		if (!i.is_active || i.kind !== "composite" || i.sellable !== !1 !== n) continue;
		let e = i.variants.filter((e) => e.is_active).map((e) => G(t, e));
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
	return he(r);
}
function he(e) {
	return [...e].sort((e, t) => e.worstBps == null && t.worstBps == null ? e.name.localeCompare(t.name, "uk") : e.worstBps == null ? 1 : t.worstBps == null ? -1 : t.worstBps - e.worstBps || e.name.localeCompare(t.name, "uk"));
}
function ge(e, t) {
	return K(e, t, !0);
}
function _e(e, t) {
	return K(e, t, !1);
}
function ve(e) {
	return e.filter((e) => e.is_active && e.kind !== "composite" && e.sellable !== !1).sort((e, t) => e.name.localeCompare(t.name, "uk"));
}
function ye(e) {
	return e.problems.length > 0;
}
function be(e, t) {
	return t != null && e.worstBps != null && e.worstBps > t && e.worstBps < 1e4;
}
var q = {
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
function xe(e, t, n = []) {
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
function Se({ row: e, products: t, costs: r, options: a, onDone: o, onClose: s }) {
	let [c, l] = i(null), [u, d] = i("1"), [f, p] = i(!0), [m, h] = i(!1), [g, _] = i(null), v = n(() => a.filter((t) => t.variant_id !== e.variantId), [a, e.variantId]), y = c == null ? null : v.find((e) => e.variant_id === c) ?? null, b = n(() => Y(t, e.variantId), [t, e.variantId]), C = Number(u.trim().replace(",", ".")), w = Number.isFinite(C) && C > 0 && C <= 1e3, T = y != null && y.unit !== e.unit, E = b.recipes === 0 && (!f || e.modifierUses === 0);
	async function D() {
		if (!(m || c == null || !w || E)) {
			h(!0), _(null);
			try {
				o(await me({
					from_variant_id: e.variantId,
					to_variant_id: c,
					factor: C,
					include_modifiers: f && e.modifierUses > 0
				}), y?.caption ?? "");
			} catch (e) {
				_(ce(e, "Не вдалося замінити")), h(!1);
			}
		}
	}
	return /* @__PURE__ */ H(x, {
		title: `Замінити «${e.caption}»`,
		description: "В усіх рецептах, де він є. Назад — тією самою дією навпаки.",
		onClose: s,
		onSubmit: (e) => {
			e.preventDefault(), D();
		},
		testId: "replace-ingredient-dialog",
		footer: /* @__PURE__ */ U(V, { children: [
			/* @__PURE__ */ U("span", {
				className: "mr-auto text-[14px] text-sq-secondary",
				"data-testid": "replace-preview",
				children: [b.recipes > 0 ? `Зміниться ${b.recipes} ${B(b.recipes, [
					"рецепт",
					"рецепти",
					"рецептів"
				])}` : "У рецептах його немає", f && e.modifierUses > 0 ? ` і ${e.modifierUses} ${B(e.modifierUses, [
					"відповідь",
					"відповіді",
					"відповідей"
				])} модифікаторів` : ""]
			}),
			/* @__PURE__ */ H("button", {
				type: "button",
				className: "sq-btn-quiet",
				onClick: s,
				children: "Скасувати"
			}),
			/* @__PURE__ */ H("button", {
				type: "submit",
				className: "pos-btn-primary min-h-11 px-6 rounded-sq text-[15px] disabled:opacity-50",
				disabled: m || c == null || !w || E,
				"data-testid": "replace-save",
				children: m ? "Заміна…" : "Замінити"
			})
		] }),
		children: /* @__PURE__ */ U("div", {
			className: "space-y-4 pb-3",
			children: [
				g && /* @__PURE__ */ H("div", {
					className: "rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm",
					role: "alert",
					"data-testid": "replace-error",
					children: g
				}),
				/* @__PURE__ */ U("div", {
					className: "flex flex-col gap-1.5",
					children: [/* @__PURE__ */ H("span", {
						className: S,
						children: "На що замінити"
					}), /* @__PURE__ */ H(R, {
						options: v,
						value: c,
						onChange: l,
						placeholder: "Почніть набирати назву…",
						ariaLabel: "На що замінити",
						noteOf: (e) => {
							let t = r.get(e.variant_id);
							return t && t.costMilli > 0 ? I(t.costMilli, e.unit) : e.unit;
						},
						surface: "page",
						testId: "replace-to"
					})]
				}),
				/* @__PURE__ */ U("label", {
					className: "flex flex-col gap-1.5 max-w-[14rem]",
					children: [
						/* @__PURE__ */ H("span", {
							className: S,
							children: "Помножити кількості на"
						}),
						/* @__PURE__ */ H("input", {
							className: "sq-input tabular-nums",
							inputMode: "decimal",
							value: u,
							onChange: (e) => d(e.target.value),
							"data-testid": "replace-factor"
						}),
						!w && /* @__PURE__ */ H("span", {
							className: "text-sm text-red-600",
							children: "Вкажіть множник більший за нуль — порожнім він не буває"
						})
					]
				}),
				/* @__PURE__ */ H("p", {
					className: `text-[13px] leading-relaxed ${T ? "text-amber-700" : "text-sq-muted"}`,
					children: T ? `Одиниці різні: було в «${e.unit}», стане в «${y?.unit}». Число в рецепті лишиться тим самим, помноженим на множник, — перевірте його.` : "1 — кількості лишаються як є. Якщо нова заміна вже є в рецепті, кількості складуться."
				}),
				e.modifierUses > 0 && /* @__PURE__ */ U("label", {
					className: "inline-flex items-center gap-2 min-h-9 text-[15px] text-sq-text cursor-pointer",
					children: [/* @__PURE__ */ H("input", {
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
}
function Ce(e) {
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
function we(e, t, n = !1) {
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
function Te(e, t = {}) {
	let { text: n, encoding: r } = Z(e), i = Ce(n), a = we(n.replace(/(\r?\n)+$/, ""), i, t.keepEmptyRows ?? !1);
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
function Ee(e) {
	return typeof e.arrayBuffer == "function" ? e.arrayBuffer() : new Promise((t, n) => {
		let r = new FileReader();
		r.onload = () => t(r.result), r.onerror = () => n(r.error ?? /* @__PURE__ */ Error("Не вдалося прочитати файл")), r.readAsArrayBuffer(e);
	});
}
// src/lib/csv.ts
function De(e) {
	let t = String(e);
	return /[";\n]/.test(t) ? `"${t.replace(/"/g, "\"\"")}"` : t;
}
function Oe(e) {
	return e.map((e) => e.map(De).join(";")).join("\r\n");
}
var ke = "﻿";
function Ae(e, t) {
	let n = new Blob([ke + t], { type: "text/csv;charset=utf-8;" }), r = URL.createObjectURL(n), i = document.createElement("a");
	i.href = r, i.download = e, document.body.appendChild(i), i.click(), i.remove(), URL.revokeObjectURL(r);
}
// src/modules/products/lib/techCardTable.ts
var je = [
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
function Me(e) {
	let t = {}, n = /* @__PURE__ */ new Set();
	for (let r of je) {
		let i = e.findIndex((e, t) => !n.has(t) && r.match.test(e.trim()));
		t[r.key] = i >= 0 ? i : null, i >= 0 && n.add(i);
	}
	return t;
}
function Ne(e) {
	let t = Me(e.headers), n = t.dish != null && t.ingredient != null, r = n ? t : {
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
var Pe = [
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
], Fe = (e) => `${(e / 100).toLocaleString("uk-UA", { maximumFractionDigits: 1 })} %`;
function Ie({ onClose: e, onApplied: t }) {
	let n = r(null), [a, o] = i(null), [s, c] = i(null), [u, d] = i(null), [f, p] = i(!1), [m, h] = i(null);
	async function g(e) {
		o(e.name), d(null), h(null);
		try {
			let { rows: t } = Ne(Te(await Ee(e), { keepEmptyRows: !0 }));
			if (t.length === 0) {
				c(null), h("У файлі немає рядків з техкартами");
				return;
			}
			c(t), p(!0), d(await F(t, !1));
		} catch (e) {
			h(Le(e));
		} finally {
			p(!1);
		}
	}
	async function _() {
		if (s) {
			p(!0), h(null);
			try {
				let e = await F(s, !0);
				d(e), e.applied && t();
			} catch (e) {
				h(Le(e));
			} finally {
				p(!1);
			}
		}
	}
	let v = u?.dishes.filter((e) => e.error) ?? [];
	return /* @__PURE__ */ H(x, {
		title: "Імпорт техкарт з таблиці",
		description: "Страва, варіант, складник, кількість (г, мл, шт), ціна закупівлі за кг, л чи шт. Складники, яких немає, створяться поза меню; страви стануть техкартами. Ціни замінить перший прихід.",
		onClose: e,
		size: "lg",
		testId: "tech-cards-import",
		footer: /* @__PURE__ */ U("div", {
			className: "flex flex-wrap items-center justify-between gap-2",
			children: [/* @__PURE__ */ H("button", {
				type: "button",
				className: "text-sm text-sq-blue font-semibold",
				onClick: () => Ae("tekhkarty-zrazok.csv", Oe(Pe)),
				children: "Завантажити зразок"
			}), /* @__PURE__ */ U("div", {
				className: "flex gap-2",
				children: [/* @__PURE__ */ H("button", {
					type: "button",
					onClick: e,
					className: "sq-btn-quiet",
					children: u?.applied ? "Готово" : "Скасувати"
				}), u && !u.applied && /* @__PURE__ */ H("button", {
					type: "button",
					disabled: f || !u.ok,
					onClick: () => void _(),
					className: "sq-btn-primary",
					children: f ? "Застосовую…" : `Застосувати (${u.totals.dishes})`
				})]
			})]
		}),
		children: /* @__PURE__ */ U("div", {
			className: "space-y-4 text-sm",
			children: [
				/* @__PURE__ */ U("div", {
					className: "flex flex-wrap items-center gap-3",
					children: [
						/* @__PURE__ */ H("input", {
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
						/* @__PURE__ */ H("button", {
							type: "button",
							onClick: () => n.current?.click(),
							disabled: f,
							className: "sq-btn-quiet",
							children: a ? "Інший файл" : "Обрати файл CSV"
						}),
						a && /* @__PURE__ */ U("span", {
							className: "text-sq-secondary",
							children: [a, s ? ` · рядків: ${s.length}` : ""]
						}),
						f && !u && /* @__PURE__ */ H("span", {
							className: "text-sq-secondary",
							children: "Перевіряю…"
						})
					]
				}),
				m && /* @__PURE__ */ H("p", {
					className: "rounded-sq bg-red-50 px-3 py-2 text-red-700",
					children: m
				}),
				u?.applied && /* @__PURE__ */ U("p", {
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
				u && !u.applied && /* @__PURE__ */ U("p", {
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
				u && (u.errors.length > 0 || v.length > 0) && /* @__PURE__ */ U("div", {
					className: "rounded-sq bg-red-50 px-3 py-2 text-red-800",
					"data-testid": "tech-cards-import-errors",
					children: [/* @__PURE__ */ H("p", {
						className: "font-semibold",
						children: "Виправте в таблиці й завантажте знову — поки є помилки, нічого не записується:"
					}), /* @__PURE__ */ U("ul", {
						className: "mt-1 list-disc space-y-0.5 pl-5",
						children: [u.errors.map((e) => /* @__PURE__ */ H("li", { children: e }, e)), v.map((e) => /* @__PURE__ */ H("li", { children: e.error }, `${e.dish}|${e.variant ?? ""}`))]
					})]
				}),
				u && u.warnings.length > 0 && /* @__PURE__ */ H("ul", {
					className: "space-y-0.5 rounded-sq bg-amber-50 px-3 py-2 text-amber-900",
					children: u.warnings.map((e) => /* @__PURE__ */ H("li", { children: e }, e))
				}),
				u && u.dishes.some((e) => !e.error) && /* @__PURE__ */ U("table", {
					className: "sq-table",
					children: [/* @__PURE__ */ H("thead", { children: /* @__PURE__ */ U("tr", { children: [
						/* @__PURE__ */ H("th", { children: "Страва" }),
						/* @__PURE__ */ H("th", {
							className: "text-right",
							children: "Складників"
						}),
						/* @__PURE__ */ H("th", {
							className: "text-right",
							children: "Собівартість"
						}),
						/* @__PURE__ */ H("th", {
							className: "text-right",
							children: "Ціна"
						}),
						/* @__PURE__ */ H("th", {
							className: "text-right",
							children: "Food cost"
						})
					] }) }), /* @__PURE__ */ H("tbody", { children: u.dishes.filter((e) => !e.error).map((e) => /* @__PURE__ */ U("tr", { children: [
						/* @__PURE__ */ U("td", { children: [
							e.dish,
							e.variant ? /* @__PURE__ */ U("span", {
								className: "text-sq-secondary",
								children: [" · ", e.variant]
							}) : null,
							e.becomes === "replaced" ? /* @__PURE__ */ H("span", {
								className: "text-sq-secondary",
								children: " · оновиться"
							}) : null,
							e.recipe_yield == null ? null : /* @__PURE__ */ U("span", {
								className: "text-sq-secondary",
								children: [" · склад на вихід ", e.recipe_yield.toLocaleString("uk-UA")]
							})
						] }),
						/* @__PURE__ */ H("td", {
							className: "text-right tabular-nums",
							children: e.components.length
						}),
						/* @__PURE__ */ H("td", {
							className: "text-right tabular-nums",
							children: e.cost_cents == null ? "—" : l(e.cost_cents)
						}),
						/* @__PURE__ */ H("td", {
							className: "text-right tabular-nums",
							children: e.price_cents == null ? "—" : l(e.price_cents)
						}),
						/* @__PURE__ */ H("td", {
							className: "text-right tabular-nums",
							children: e.food_cost_bps == null ? "—" : Fe(e.food_cost_bps)
						})
					] }, `${e.dish}|${e.variant ?? ""}`)) })]
				})
			]
		})
	});
}
function Le(e) {
	let t = e?.response?.data;
	return t?.error ? t.error : e instanceof Error ? e.message : "Не вдалося перевірити таблицю";
}
// src/modules/products/pages/TechCardsPage.tsx
function Re(e, t) {
	return e >= 1e4 ? "red" : (t == null ? e >= 5e3 : e > t) ? "amber" : "plain";
}
function ze(e, t) {
	let { per: n, label: r } = A(t);
	return n > 1 && Math.abs(e) >= n ? `${String(Math.round(e / n * 1e3) / 1e3).replace(".", ",")} ${r}` : `${e} ${t || "шт"}`;
}
function Q({ size: e, single: t, targetBps: n }) {
	let r = e.bps == null ? "plain" : Re(e.bps, n), i = e.bps == null ? 0 : Math.min(100, e.bps / 100);
	return /* @__PURE__ */ U("div", {
		className: "flex items-center gap-3 min-h-8 text-[15px] tabular-nums",
		"data-testid": `tech-size-${e.variantId}`,
		children: [
			!t && /* @__PURE__ */ H("span", {
				className: "w-14 shrink-0 text-[14px] text-sq-secondary truncate",
				children: e.label || "—"
			}),
			/* @__PURE__ */ H("span", {
				className: "w-20 shrink-0 text-right text-sq-secondary",
				children: e.priceCents > 0 ? O(e.priceCents) : "—"
			}),
			/* @__PURE__ */ U("span", {
				className: "w-24 shrink-0 text-right text-sq-text",
				children: [e.cost.lines.length === 0 ? "—" : `${e.cost.unpriced ? "від " : ""}${O(e.recipeYield == null ? e.cost.cents : e.cost.batchCents)}`, e.recipeYield != null && /* @__PURE__ */ U("span", {
					className: "block text-[12px] text-sq-muted",
					"data-testid": "tech-batch",
					children: ["варка ", M(e.recipeYield, e.unit)]
				})]
			}),
			/* @__PURE__ */ H("span", {
				className: "flex-1 min-w-[7rem] flex items-center gap-2",
				children: e.bps == null ? /* @__PURE__ */ H("span", {
					className: "text-[14px] text-amber-700 truncate",
					"data-testid": "tech-reason",
					children: e.cost.lines.length === 0 ? "немає рецепта" : e.cost.unpriced ? `немає ціни: ${e.cost.missing.slice(0, 2).join(", ")}${e.cost.missing.length > 2 ? "…" : ""}` : "немає ціни продажу"
				}) : /* @__PURE__ */ U(V, { children: [/* @__PURE__ */ H("span", {
					className: "flex-1 h-1.5 rounded-full bg-sq-empty overflow-hidden",
					"aria-hidden": !0,
					children: /* @__PURE__ */ H("span", {
						className: `block h-full rounded-full ${r === "red" ? "bg-red-500" : r === "amber" ? "bg-amber-500" : "bg-sq-blue"}`,
						style: { width: `${i}%` }
					})
				}), /* @__PURE__ */ H("span", {
					className: `w-16 shrink-0 text-right ${r === "red" ? "text-red-600 font-semibold" : r === "amber" ? "text-amber-700 font-medium" : "text-sq-text"}`,
					"data-testid": "tech-food-cost",
					children: te(e.bps)
				})] })
			}),
			/* @__PURE__ */ H("span", {
				className: "hidden sm:block w-24 shrink-0 text-right text-sq-secondary",
				children: e.bps == null ? "" : O(e.priceCents - e.cost.cents)
			})
		]
	});
}
function Be({ row: e, targetBps: t, usedIn: n, onOpen: r }) {
	return /* @__PURE__ */ H("li", { children: /* @__PURE__ */ U("button", {
		type: "button",
		onClick: r,
		"data-testid": `tech-card-${e.productId}`,
		className: "w-full text-left rounded-card bg-sq-surface shadow-card px-4 py-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 hover:bg-sq-sidebar/60 transition-colors",
		children: [
			/* @__PURE__ */ U("span", {
				className: "min-w-0 flex-1 basis-52",
				children: [/* @__PURE__ */ H("span", {
					className: "block text-[16px] font-semibold text-sq-heading truncate",
					children: e.name
				}), /* @__PURE__ */ U("span", {
					className: "flex flex-wrap items-center gap-1.5 mt-0.5",
					children: [
						e.problems.map((e) => /* @__PURE__ */ H("span", {
							className: `${b} ${e === "loss" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`,
							children: q[e]
						}, e)),
						e.madeAhead && /* @__PURE__ */ H("span", {
							className: "h-[22px] px-2 rounded-md text-xs font-medium inline-flex items-center whitespace-nowrap ring-1 ring-inset ring-sq-divider text-sq-secondary",
							children: "наперед"
						}),
						n != null && /* @__PURE__ */ H("span", {
							className: "text-[13px] text-sq-muted",
							children: n === 0 ? "ніде не використовується" : `у ${n} ${B(n, [
								"рецепті",
								"рецептах",
								"рецептах"
							])}`
						})
					]
				})]
			}),
			/* @__PURE__ */ H("span", {
				className: "basis-full md:basis-[30rem] md:grow-0 min-w-0 flex flex-col",
				children: e.sizes.map((n) => /* @__PURE__ */ H(Q, {
					size: n,
					single: e.sizes.length === 1,
					targetBps: t
				}, n.variantId))
			}),
			/* @__PURE__ */ H(_, {
				size: 18,
				className: "hidden md:block shrink-0 text-sq-muted"
			})
		]
	}) });
}
function Ve({ row: e, onSave: n }) {
	let r = C(e.prepLossBps), [a, o] = i(r), [s, c] = i(!1), [l, u] = i(null);
	t(() => o(r), [r]);
	async function d() {
		if (s || a.trim() === r) return;
		let e = ae(a);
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
	return /* @__PURE__ */ U("span", {
		className: "inline-flex flex-col items-end",
		children: [/* @__PURE__ */ U("span", {
			className: "inline-flex items-center gap-1.5",
			children: [/* @__PURE__ */ H("input", {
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
			}), /* @__PURE__ */ H("span", {
				className: "text-[13px] text-sq-muted whitespace-nowrap",
				children: "% відходів"
			})]
		}), l && /* @__PURE__ */ H("span", {
			className: "text-[12px] text-red-600",
			children: l
		})]
	});
}
function He({ row: e, onSave: n }) {
	let { label: r } = A(e.unit), a = e.costMilli > 0 ? N(ee(e.costMilli, e.unit)) : "", [o, s] = i(a), [c, l] = i(!1), [d, f] = i(null);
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
	return /* @__PURE__ */ U("span", {
		className: "inline-flex flex-col items-end",
		children: [/* @__PURE__ */ U("span", {
			className: "inline-flex items-center gap-1.5",
			children: [/* @__PURE__ */ H("input", {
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
			}), /* @__PURE__ */ U("span", {
				className: "w-10 text-[13px] text-sq-muted",
				children: ["₴/", r]
			})]
		}), d && /* @__PURE__ */ H("span", {
			className: "text-[12px] text-red-600",
			children: d
		})]
	});
}
function $() {
	let r = f(), o = ue(r).askDishFacts, l = r.maxCompositionDepth ?? 1, [u, d] = s(), _ = u.get("tab") === "preps" ? "preps" : u.get("tab") === "ingredients" ? "ingredients" : "dishes", b = u.get("show"), x = b === "attention" || b === "over" || b === "none" ? b : "all", [S, w] = i(null), [T, E] = i([]), [D, O] = i([]), [k, ee] = i(null), [re, A] = i(null), [j, M] = i(""), [N, ie] = i(""), [ae, P] = i(() => {
		let e = Number(u.get("open"));
		return Number.isInteger(e) && e > 0 ? e : null;
	}), [F, I] = i(null), [ce, R] = i(null), [le, de] = i(!1), [W, me] = se(), [G, K] = i(() => W == null ? "" : String(W / 100).replace(".", ",")), he = u.get("open");
	t(() => {
		let e = Number(he);
		Number.isInteger(e) && e > 0 && P(e);
	}, [he]);
	let q = e(async () => {
		let [e, t, n] = await Promise.all([
			c.getProducts(),
			c.getTags().catch(() => []),
			c.listModifierGroups().catch(() => [])
		]);
		w(e), E(t), O(n);
	}, []);
	t(() => {
		q().catch(() => {
			w([]), ee("Не вдалося завантажити техкарти");
		});
	}, [q]);
	let J = n(() => S ?? [], [S]), Y = n(() => ne(J), [J]), X = n(() => ge(J, Y), [J, Y]), Z = n(() => _e(J, Y), [J, Y]), Ce = n(() => o ? ve(J) : [], [J, o]), we = n(() => xe(J, Y, D), [
		J,
		Y,
		D
	]), Te = n(() => v(T), [T]), Ee = n(() => fe(J).filter((e) => !Y.get(e.variant_id)?.derived), [J, Y]), De = e((e) => {
		w((t) => {
			let n = t ?? [];
			return n.some((t) => t.id === e.id) ? n.map((t) => t.id === e.id ? e : t) : [...n, e];
		});
	}, []);
	function Oe(e, t) {
		let n = new URLSearchParams(u);
		t == null ? n.delete(e) : n.set(e, t), d(n, { replace: !0 });
	}
	let ke = L(j), Ae = (e) => z(e.name, ke) && (N === "" || e.tagIds.includes(N)), je = X.filter((e) => Ae(e) && (x === "attention" ? ye(e) : x !== "over" || be(e, W))), Me = Ce.filter((e) => z(e.name, ke) && (N === "" || e.tag_ids.includes(N))), Ne = Z.filter(Ae), Pe = we.filter((e) => z(e.caption, ke)), Fe = X.filter(ye).length, Le = X.filter((e) => be(e, W)).length, Re = n(() => {
		let e = /* @__PURE__ */ new Map();
		for (let t of J) if (t.is_active) for (let n of t.variants) {
			let t = /* @__PURE__ */ new Set();
			for (let r of n.components ?? []) {
				let n = Y.get(r.component_variant_id)?.productId;
				n != null && !t.has(n) && (t.add(n), e.set(n, (e.get(n) ?? 0) + 1));
			}
		}
		return e;
	}, [J, Y]), Q = (e, t, n, r = !1) => {
		let i = x === e;
		return /* @__PURE__ */ U("button", {
			type: "button",
			"aria-pressed": i,
			onClick: () => Oe("show", e === "all" ? null : e),
			"data-testid": `tech-filter-${e}`,
			className: `inline-flex items-center gap-1.5 min-h-9 px-3 rounded-full text-[14px] whitespace-nowrap ${i ? "bg-sq-blue text-white font-semibold" : "bg-sq-surface ring-1 ring-inset ring-sq-divider text-sq-text font-medium hover:bg-sq-sidebar"}`,
			children: [t, /* @__PURE__ */ H("span", {
				className: `tabular-nums text-[13px] font-normal ${i ? "text-white/80" : r && n > 0 ? "text-amber-700 font-semibold" : "text-sq-muted"}`,
				children: n
			})]
		}, e);
	}, $ = ae == null ? null : J.find((e) => e.id === ae) ?? null;
	function Ue() {
		P(null), u.has("open") && Oe("open", null);
	}
	let We = S !== null && X.length === 0 && Z.length === 0;
	return /* @__PURE__ */ U("div", {
		className: "animate-fade-up text-sq-text max-w-5xl",
		children: [
			/* @__PURE__ */ H(g, {
				glyph: p,
				title: "Техкарти",
				subtitle: /* @__PURE__ */ U(V, { children: [
					"Скільки коштує зібрати ",
					o ? "страву" : "товар",
					" і яку частку ціни це зʼїдає. Рецепт відкривається тут же. Собівартість рахується",
					" ",
					/* @__PURE__ */ H("strong", {
						className: "font-semibold text-sq-text",
						children: "за останніми цінами закупівлі"
					}),
					" складників, а не за середньою по партіях."
				] }),
				actions: /* @__PURE__ */ U(V, { children: [/* @__PURE__ */ U("label", {
					className: "inline-flex items-center gap-2 text-[15px] text-sq-secondary",
					title: "Ваша ціль: усе, що вище, буде позначено",
					children: [
						"Ціль food cost",
						/* @__PURE__ */ H("input", {
							className: "sq-input !w-16 text-right tabular-nums",
							inputMode: "decimal",
							placeholder: "—",
							"aria-label": "Ціль food cost, %",
							value: G,
							onChange: (e) => K(e.target.value),
							onBlur: () => {
								let e = oe(G);
								me(e), K(e == null ? "" : String(e / 100).replace(".", ",")), e == null && x === "over" && Oe("show", null);
							},
							onKeyDown: (e) => {
								e.key === "Enter" && e.target.blur();
							},
							"data-testid": "tech-target"
						}),
						"%"
					]
				}), /* @__PURE__ */ H("button", {
					type: "button",
					className: "sq-btn-quiet",
					onClick: () => de(!0),
					children: "Імпорт з таблиці"
				})] })
			}),
			le && /* @__PURE__ */ H(Ie, {
				onClose: () => de(!1),
				onApplied: () => void q().catch(() => void 0)
			}),
			/* @__PURE__ */ U("div", {
				className: "space-y-4",
				children: [
					k && /* @__PURE__ */ H("div", {
						className: "rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm",
						"data-testid": "tech-cards-error",
						children: k
					}),
					re && /* @__PURE__ */ H("div", {
						className: "rounded-sq bg-emerald-50 text-emerald-800 px-4 py-3 text-sm",
						role: "status",
						"data-testid": "tech-cards-flash",
						children: re
					}),
					S === null && /* @__PURE__ */ H("p", {
						className: "text-[15px] text-sq-muted",
						children: "Завантаження…"
					}),
					S !== null && /* @__PURE__ */ U("div", {
						className: "flex flex-wrap items-center gap-3",
						children: [
							/* @__PURE__ */ H(h, {
								ariaLabel: "Що показати",
								value: _,
								options: [
									{
										value: "dishes",
										label: `${o ? "Страви" : "Товари"} · ${X.length}`,
										testId: "tech-tab-dishes"
									},
									{
										value: "preps",
										label: `Заготовки · ${Z.length}`,
										testId: "tech-tab-preps"
									},
									{
										value: "ingredients",
										label: `Інгредієнти · ${we.length}`,
										testId: "tech-tab-ingredients"
									}
								],
								onChange: (e) => {
									let t = new URLSearchParams(u);
									e === "dishes" ? t.delete("tab") : t.set("tab", e), t.delete("show"), d(t, { replace: !0 });
								}
							}),
							/* @__PURE__ */ U("div", {
								className: "relative flex-1 min-w-[12rem] max-w-sm",
								children: [/* @__PURE__ */ H(m, {
									size: 18,
									className: "absolute left-3 top-1/2 -translate-y-1/2 text-sq-muted pointer-events-none"
								}), /* @__PURE__ */ H("input", {
									className: "sq-input !pl-9",
									placeholder: _ === "ingredients" ? "Назва інгредієнта…" : "Назва…",
									"aria-label": "Пошук",
									value: j,
									onChange: (e) => M(e.target.value),
									"data-testid": "tech-search"
								})]
							}),
							_ !== "ingredients" && Te.length > 0 && /* @__PURE__ */ U("select", {
								className: "sq-input !w-auto max-w-[14rem]",
								"aria-label": "Мітка",
								value: N,
								onChange: (e) => ie(e.target.value === "" ? "" : Number(e.target.value)),
								"data-testid": "tech-tag",
								children: [/* @__PURE__ */ H("option", {
									value: "",
									children: "Усі мітки"
								}), Te.map((e) => /* @__PURE__ */ H("option", {
									value: e.id,
									children: y(Te, e)
								}, e.id))]
							})
						]
					}),
					S !== null && _ === "dishes" && /* @__PURE__ */ U(V, { children: [
						/* @__PURE__ */ U("div", {
							className: "flex flex-wrap gap-2",
							children: [
								Q("all", "Усі", X.length),
								Q("attention", "Потребують уваги", Fe, !0),
								W != null && Q("over", `Вище цілі ${te(W)}`, Le, !0),
								o && Q("none", "Без рецепта", Ce.length)
							]
						}),
						x !== "none" && je.length > 0 && /* @__PURE__ */ U(V, { children: [/* @__PURE__ */ U("div", {
							className: "hidden md:flex items-end gap-5 px-4 text-[12px] leading-4 text-sq-muted",
							"aria-hidden": !0,
							children: [
								/* @__PURE__ */ H("span", { className: "flex-1 basis-52" }),
								/* @__PURE__ */ U("span", {
									className: "basis-[30rem] grow-0 flex items-center gap-3",
									children: [
										/* @__PURE__ */ H("span", { className: "w-14 shrink-0" }),
										/* @__PURE__ */ H("span", {
											className: "w-20 shrink-0 text-right",
											children: "ціна"
										}),
										/* @__PURE__ */ H("span", {
											className: "w-24 shrink-0 text-right",
											children: "собівартість"
										}),
										/* @__PURE__ */ H("span", {
											className: "flex-1 min-w-[7rem] text-right pr-1",
											children: "food cost"
										}),
										/* @__PURE__ */ H("span", {
											className: "w-24 shrink-0 text-right",
											children: "маржа"
										})
									]
								}),
								/* @__PURE__ */ H("span", { className: "w-[18px] shrink-0" })
							]
						}), /* @__PURE__ */ H("ul", {
							className: "space-y-2",
							children: je.map((e) => /* @__PURE__ */ H(Be, {
								row: e,
								targetBps: W,
								onOpen: () => P(e.productId)
							}, e.productId))
						})] }),
						x === "none" && /* @__PURE__ */ U(V, { children: [/* @__PURE__ */ H("p", {
							className: "text-[14px] text-sq-muted leading-relaxed max-w-2xl",
							children: "Це продається, але нічого не списує зі складу, і собівартість невідома. Для води в пляшці так і має бути; для страви, яку готують, — варто додати рецепт."
						}), /* @__PURE__ */ U("ul", {
							className: "rounded-card bg-sq-surface shadow-card divide-y divide-sq-divider overflow-hidden",
							children: [Me.map((e) => /* @__PURE__ */ U("li", {
								className: "flex items-center gap-3 px-4 min-h-12 py-1.5",
								"data-testid": `tech-bare-${e.id}`,
								children: [/* @__PURE__ */ H("span", {
									className: "min-w-0 flex-1 text-[15px] text-sq-text truncate",
									children: e.name
								}), /* @__PURE__ */ H(a, {
									to: `/admin/products/${e.id}#recipe`,
									className: "shrink-0 min-h-9 px-2 inline-flex items-center text-[15px] font-semibold text-sq-blue",
									children: "Додати рецепт"
								})]
							}, e.id)), Me.length === 0 && /* @__PURE__ */ H("li", {
								className: "px-4 py-6 text-center text-[15px] text-sq-secondary",
								children: "Усе, що продається, має рецепт."
							})]
						})] }),
						x !== "none" && je.length === 0 && /* @__PURE__ */ U("div", {
							className: "py-10 flex flex-col items-center gap-3 text-center",
							"data-testid": "tech-empty",
							children: [/* @__PURE__ */ H(p, { size: 48 }), /* @__PURE__ */ H("p", {
								className: "text-[15px] text-sq-secondary max-w-md leading-relaxed",
								children: We ? /* @__PURE__ */ U(V, { children: [
									"Тут зʼявляться ",
									o ? "страви" : "товари",
									", які збирають зі складників. Додайте рецепт у",
									" ",
									/* @__PURE__ */ H(a, {
										to: "/admin/products",
										className: "text-sq-blue font-semibold",
										children: "картці товару"
									}),
									" ",
									"— розділ «",
									o ? "Рецепт" : "Склад",
									"»",
									o && Ce.length > 0 ? ", або відкрийте «Без рецепта»" : "",
									"."
								] }) : x === "attention" ? "Усім техкартам можна вірити: рецепти заповнені, ціни складників є, ніщо не продається в мінус." : x === "over" ? "Жодна страва не перевищує вашу ціль." : "Нічого не знайдено."
							})]
						})
					] }),
					S !== null && _ === "preps" && /* @__PURE__ */ U(V, { children: [
						/* @__PURE__ */ H("p", {
							className: "text-[14px] text-sq-muted leading-relaxed max-w-2xl",
							children: "Заготовка — рецепт, який не продається сам, а йде в інші: соус, бульйон, тісто. Щоб зробити її, створіть товар, вимкніть «Продається на касі» й додайте йому рецепт."
						}),
						/* @__PURE__ */ H("ul", {
							className: "space-y-2",
							children: Ne.map((e) => /* @__PURE__ */ H(Be, {
								row: e,
								targetBps: null,
								usedIn: Re.get(e.productId) ?? 0,
								onOpen: () => P(e.productId)
							}, e.productId))
						}),
						Ne.length === 0 && /* @__PURE__ */ H("p", {
							className: "py-8 text-center text-[15px] text-sq-secondary",
							children: Z.length === 0 ? "Заготовок ще немає." : "Нічого не знайдено."
						})
					] }),
					S !== null && _ === "ingredients" && /* @__PURE__ */ U(V, { children: [/* @__PURE__ */ U("p", {
						className: "text-[14px] text-sq-muted leading-relaxed max-w-2xl",
						children: [
							"Усе, що списують рецепти й модифікатори. Постачальник підняв ціну — впишіть нову тут, і собівартість кожної ",
							o ? "страви" : "позиції",
							" з цим інгредієнтом перерахується одразу. Прихід з ціною теж її оновлює. «% відходів» — скільки зазвичай іде в шкірку чи кістки: коли додасте інгредієнт у рецепт, брутто порахується з нетто само."
						]
					}), /* @__PURE__ */ U("ul", {
						className: "rounded-card bg-sq-surface shadow-card divide-y divide-sq-divider",
						children: [Pe.map((e) => {
							let t = e.usedIn.length, n = ce === e.variantId;
							return /* @__PURE__ */ U("li", {
								className: "px-4 py-2",
								"data-testid": `ingredient-row-${e.variantId}`,
								children: [/* @__PURE__ */ U("div", {
									className: "flex flex-wrap items-center gap-x-4 gap-y-1.5 min-h-10",
									children: [
										/* @__PURE__ */ U("span", {
											className: "min-w-0 flex-1 basis-48",
											children: [/* @__PURE__ */ H(a, {
												to: `/admin/products/${e.productId}`,
												className: "text-[15px] font-medium text-sq-text hover:text-sq-blue",
												children: e.caption
											}), /* @__PURE__ */ U("span", {
												className: "block text-[13px] text-sq-muted tabular-nums",
												children: ["на складі ", ze(e.quantity, e.unit)]
											})]
										}),
										/* @__PURE__ */ H("button", {
											type: "button",
											className: "shrink-0 min-h-9 px-2 rounded-lg text-[14px] text-sq-blue font-medium hover:bg-sq-sidebar disabled:text-sq-muted disabled:hover:bg-transparent",
											disabled: t === 0,
											"aria-expanded": n,
											onClick: () => R(n ? null : e.variantId),
											"data-testid": `ingredient-uses-${e.variantId}`,
											children: t === 0 && e.modifierUses === 0 ? "ніде не використовується" : [t > 0 ? `у ${t} ${B(t, [
												"рецепті",
												"рецептах",
												"рецептах"
											])}` : "", e.modifierUses > 0 ? `${e.modifierUses} ${B(e.modifierUses, [
												"модифікатор",
												"модифікатори",
												"модифікаторів"
											])}` : ""].filter(Boolean).join(" · ")
										}),
										/* @__PURE__ */ H(He, {
											row: e,
											onSave: async (n) => {
												De(await c.updateVariant(e.variantId, { cost_milli: n })), A(t > 0 ? `«${e.caption}»: ціну збережено, собівартість перераховано в ${t} ${B(t, [
													"рецепті",
													"рецептах",
													"рецептах"
												])}.` : `«${e.caption}»: ціну збережено.`);
											}
										}),
										/* @__PURE__ */ H(Ve, {
											row: e,
											onSave: async (t) => {
												De(await c.updateVariant(e.variantId, { prep_loss_bps: t })), A(t == null ? `«${e.caption}»: відходи прибрано.` : `«${e.caption}»: відходи ${C(t) || "0"} % — підставлятимуться в нові рядки рецептів.`);
											}
										}),
										/* @__PURE__ */ H("button", {
											type: "button",
											className: "shrink-0 min-h-9 px-2 rounded-lg text-[14px] font-semibold text-sq-blue hover:bg-sq-sidebar disabled:opacity-30",
											disabled: t === 0 && e.modifierUses === 0,
											onClick: () => I(e),
											"data-testid": `ingredient-replace-${e.variantId}`,
											children: "Замінити…"
										})
									]
								}), n && t > 0 && /* @__PURE__ */ H("ul", {
									className: "mt-1 mb-2 flex flex-wrap gap-1.5",
									"data-testid": `ingredient-used-${e.variantId}`,
									children: e.usedIn.map((e) => /* @__PURE__ */ H("li", { children: /* @__PURE__ */ H("button", {
										type: "button",
										className: "min-h-8 px-2.5 rounded-full bg-sq-sidebar text-[14px] text-sq-text hover:bg-sq-selected",
										onClick: () => P(e.productId),
										children: e.name
									}) }, e.productId))
								})]
							}, e.variantId);
						}), Pe.length === 0 && /* @__PURE__ */ H("li", {
							className: "px-4 py-8 text-center text-[15px] text-sq-secondary",
							children: we.length === 0 ? "Інгредієнтів ще немає: вони зʼявляться, щойно ви додасте їх у рецепт." : "Нічого не знайдено."
						})]
					})] })
				]
			}),
			$ && /* @__PURE__ */ H(pe, {
				product: $,
				products: J,
				costs: Y,
				maxDepth: l,
				units: r.units,
				targetBps: W,
				kitchen: o,
				onProductChanged: De,
				onSaved: () => {
					Ue(), A(`«${$.name}»: рецепт збережено.`), q().catch(() => void 0);
				},
				onClose: Ue
			}, $.id),
			F && /* @__PURE__ */ H(Se, {
				row: F,
				products: J,
				costs: Y,
				options: Ee,
				onDone: (e, t) => {
					I(null), A(`«${F.caption}» замінено на «${t}»: ${e.recipes} ${B(e.recipes, [
						"рецепт",
						"рецепти",
						"рецептів"
					])}` + (e.modifiers > 0 ? ` і ${e.modifiers} ${B(e.modifiers, [
						"відповідь",
						"відповіді",
						"відповідей"
					])} модифікаторів` : "") + "."), q().catch(() => void 0);
				},
				onClose: () => I(null)
			})
		]
	});
}
export { $ as TechCardsPage };
