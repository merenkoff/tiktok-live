import { E as e, N as t, k as n, r, u as i } from "./Page-B1f_23x0.js";
import { s as a, t as o } from "./formStyles-D6WRE0RY.js";
import { S as s, _ as c, a as l, f as u } from "./ingredientOptions-TPpkaEgu.js";
import { useCallback as d, useEffect as f, useMemo as p, useRef as m, useState as h } from "react";
import { createPortal as g } from "react-dom";
import { Link as ee } from "react-router-dom";
import { Fragment as _, jsx as v, jsxs as y } from "react/jsx-runtime";
import { api as b, triggerPrint as x, uahInputToCents as S } from "@pos/platform";
// src/lib/costUnits.ts
var C = 1e3;
function w(e) {
	return Math.round(e / C);
}
function T(e, t) {
	return Math.round(e * 10 / t);
}
function E(e) {
	return e.cost_milli == null ? (e.cost_cents ?? 0) * C : e.cost_milli;
}
function D(e) {
	let t = (e ?? "").trim();
	return t === "г" ? {
		per: 1e3,
		label: "кг"
	} : t === "мл" ? {
		per: 1e3,
		label: "л"
	} : {
		per: 1,
		label: t || "шт"
	};
}
function O(e, t) {
	return !Number.isFinite(e) || !Number.isFinite(t) || t <= 0 ? 0 : Math.round(e * C / t);
}
function k(e, t) {
	return !Number.isFinite(e) || !Number.isFinite(t) || t <= 0 ? 0 : Math.round(e * t / C);
}
// src/modules/products/lib/recipeCost.ts
function A(e) {
	let t = /* @__PURE__ */ new Map();
	for (let n of e) {
		let e = n.kind === "composite";
		for (let r of n.variants) t.set(r.id, {
			variantId: r.id,
			productId: n.id,
			caption: r.label ? `${n.name} · ${r.label}` : n.name,
			unit: r.unit,
			costMilli: E(r),
			prepLossBps: r.prep_loss_bps ?? null,
			derived: e && n.stock_mode === "derived",
			recipe: e,
			recipeYield: Math.max(1, r.recipe_yield ?? 1),
			ingredient: n.sellable === !1,
			components: (r.components ?? []).map((e) => ({
				component_variant_id: e.component_variant_id,
				quantity: e.quantity,
				loss_bps: e.loss_bps ?? 0
			}))
		});
	}
	return t;
}
function j(e, t, n = /* @__PURE__ */ new Set()) {
	let r = e.get(t);
	if (!r) return {
		milli: 0,
		unpriced: !0
	};
	if (!r.derived) return {
		milli: r.costMilli,
		unpriced: r.costMilli <= 0
	};
	if (n.has(t)) return {
		milli: 0,
		unpriced: !0
	};
	let i = new Set(n).add(t), a = 0, o = !1;
	for (let t of r.components) {
		let n = j(e, t.component_variant_id, i);
		a += n.milli * t.quantity, n.unpriced && (o = !0);
	}
	return {
		milli: a / r.recipeYield,
		unpriced: o
	};
}
function te(e, t, n, r = 1) {
	let i = n == null ? /* @__PURE__ */ new Set() : /* @__PURE__ */ new Set([n]), a = [], o = [], s = 0;
	for (let n of t) {
		let t = j(e, n.component_variant_id, i), r = t.milli * n.quantity;
		s += r, t.unpriced && o.push(e.get(n.component_variant_id)?.caption ?? `Варіант ${n.component_variant_id}`), a.push({
			variantId: n.component_variant_id,
			quantity: n.quantity,
			unitMilli: t.milli,
			lineMilli: r,
			lineCents: w(r),
			unpriced: t.unpriced
		});
	}
	let c = s / Math.max(1, r);
	return {
		lines: a,
		milli: c,
		cents: w(c),
		batchCents: w(s),
		unpriced: o.length > 0,
		missing: o
	};
}
function ne(e, t) {
	return t <= 0 || e.lines.length === 0 || e.unpriced ? null : T(e.milli, t);
}
function re(e, t) {
	return e <= 0 || t <= 0 ? null : Math.ceil(e * 1e4 / t / 100) * 100;
}
function M(e, t) {
	let { per: n, label: r } = D(t);
	return `${N(k(e, n))}/${r}`;
}
function N(e) {
	let t = Math.abs(e), n = Math.floor(t / 100), r = t % 100, i = String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
	return `${e < 0 ? "−" : ""}${i}${r === 0 ? "" : `,${String(r).padStart(2, "0")}`} ₴`;
}
function P(e, t) {
	return O(e, D(t).per);
}
function F(e, t) {
	return k(e, D(t).per);
}
function I(e, t) {
	return e.map((e) => ({
		component_variant_id: e.component_variant_id,
		quantity: Math.max(1, Math.round(e.quantity * t)),
		loss_bps: e.loss_bps ?? 0
	}));
}
// src/modules/products/lib/recipeLoss.ts
var L = 9900;
function R(e) {
	return {
		component_variant_id: e.component_variant_id,
		quantity: e.quantity,
		loss_bps: e.loss_bps ?? 0
	};
}
function z(e, t) {
	return Math.round(e * (1e4 - t) / 1e4);
}
function ie(e, t) {
	return e > 0 ? Math.max(1, Math.round(e * 1e4 / (1e4 - Math.min(t, L)))) : 0;
}
function B(e) {
	let t = e.trim().replace("%", "").trim();
	if (t === "") return 0;
	if (!/^\d{1,2}([.,]\d{1,2})?$/.test(t)) return null;
	let n = Math.round(Number(t.replace(",", ".")) * 100);
	return n >= 0 && n <= 9900 ? n : null;
}
function V(e) {
	return e ? String(e / 100).replace(".", ",") : "";
}
function ae(e) {
	return e.some((e) => (e.loss_bps ?? 0) > 0);
}
function oe(e, t) {
	let n = 0, r = !1, i = [];
	for (let a of t) {
		let t = e.get(a.component_variant_id), o = t?.unit ?? "", s = z(a.quantity, a.loss_bps ?? 0);
		o === "г" || o === "мл" ? (n += s, o === "г" && (r = !0)) : s > 0 && i.push({
			caption: t?.caption ?? `Варіант ${a.component_variant_id}`,
			quantity: s,
			unit: o || "шт"
		});
	}
	return {
		weight: n,
		unit: r || n === 0 ? "г" : "мл",
		pieces: i
	};
}
function se(e) {
	let t = [];
	e.weight > 0 && t.push(`≈ ${e.weight} ${e.unit}`);
	for (let n of e.pieces) t.push(`${n.caption} × ${n.quantity} ${n.unit}`);
	return t.join(" + ");
}
// src/modules/products/components/NewIngredientDialog.tsx
function H(e) {
	return e === "г" ? "Грами (ціна за кг)" : e === "мл" ? "Мілілітри (ціна за л)" : e === "шт" ? "Штуки" : e;
}
function ce({ name: e, units: t, onCreated: n, onClose: i }) {
	let c = t.length > 0 ? t : ["шт"], [l, u] = h(e), [d, f] = h(c.includes("г") ? "г" : c[0]), [p, m] = h(""), [g, ee] = h(""), [x, C] = h(!1), [w, T] = h(null), { label: E } = D(d), O = P(S(p), d);
	async function k() {
		if (x) return;
		if (l.trim() === "") {
			T("Вкажіть назву");
			return;
		}
		let e = B(g);
		if (e == null) T("Відходи — від 0 до 99 %");
		else {
			C(!0), T(null);
			try {
				n(await b.createProduct({
					name: l.trim(),
					sellable: !1,
					variants: [{
						attributes: {},
						unit: d,
						price_cents: 0,
						cost_milli: O,
						...g.trim() === "" ? {} : { prep_loss_bps: e }
					}]
				}));
			} catch (e) {
				T(s(e, "Не вдалося створити інгредієнт")), C(!1);
			}
		}
	}
	return /* @__PURE__ */ v(a, {
		title: "Новий інгредієнт",
		description: "Товар, який не продається сам: його бачать склад і рецепти, а екран продажу — ні.",
		size: "sm",
		onClose: i,
		onSubmit: (e) => {
			e.preventDefault(), k();
		},
		testId: "new-ingredient-dialog",
		footer: /* @__PURE__ */ y(_, { children: [/* @__PURE__ */ v("button", {
			type: "button",
			className: "sq-btn-quiet",
			onClick: i,
			children: "Скасувати"
		}), /* @__PURE__ */ v("button", {
			type: "submit",
			className: "pos-btn-primary min-h-11 px-6 rounded-sq text-[15px] disabled:opacity-50",
			disabled: x,
			"data-testid": "new-ingredient-save",
			children: x ? "Створюємо…" : "Створити"
		})] }),
		children: /* @__PURE__ */ y("div", {
			className: "space-y-4 pb-3",
			children: [
				w && /* @__PURE__ */ v("div", {
					className: "rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm",
					role: "alert",
					children: w
				}),
				/* @__PURE__ */ y("label", {
					className: "flex flex-col gap-1.5",
					children: [/* @__PURE__ */ v("span", {
						className: o,
						children: "Назва"
					}), /* @__PURE__ */ v("input", {
						className: "sq-input",
						value: l,
						maxLength: 120,
						onChange: (e) => u(e.target.value),
						"data-testid": "new-ingredient-name"
					})]
				}),
				/* @__PURE__ */ y("div", {
					className: "flex flex-col gap-1.5",
					children: [/* @__PURE__ */ v("span", {
						className: o,
						children: "У чому рахуємо"
					}), /* @__PURE__ */ v(r, {
						ariaLabel: "Одиниця",
						className: "w-full",
						value: d,
						options: c.map((e) => ({
							value: e,
							label: H(e),
							testId: `new-ingredient-unit-${e}`
						})),
						onChange: f
					})]
				}),
				/* @__PURE__ */ y("label", {
					className: "flex flex-col gap-1.5",
					children: [
						/* @__PURE__ */ y("span", {
							className: o,
							children: [
								"Ціна закупівлі за 1 ",
								E,
								", грн"
							]
						}),
						/* @__PURE__ */ v("input", {
							className: "sq-input tabular-nums",
							inputMode: "decimal",
							placeholder: "Можна вказати пізніше",
							value: p,
							onChange: (e) => m(e.target.value),
							"data-testid": "new-ingredient-price"
						}),
						/* @__PURE__ */ v("span", {
							className: "text-[13px] text-sq-muted",
							children: "Без ціни собівартість страви буде «невідома» — її перепише перший прихід з ціною."
						})
					]
				}),
				/* @__PURE__ */ y("label", {
					className: "flex flex-col gap-1.5",
					children: [
						/* @__PURE__ */ v("span", {
							className: o,
							children: "Відходи при обробці, %"
						}),
						/* @__PURE__ */ v("input", {
							className: "sq-input tabular-nums",
							inputMode: "decimal",
							placeholder: "Якщо є: шкірка, кістки",
							value: g,
							onChange: (e) => ee(e.target.value),
							"data-testid": "new-ingredient-loss"
						}),
						/* @__PURE__ */ v("span", {
							className: "text-[13px] text-sq-muted",
							children: "Підставиться в рецепт: впишете нетто — брутто порахується само."
						})
					]
				})
			]
		})
	});
}
// src/modules/products/data/techCards.ts
function le(e) {
	return e.food_cost_bps == null ? e.leaf_count === 0 ? "немає рецепта" : e.price_cents <= 0 ? "немає ціни продажу" : e.has_unpriced_leaf ? "не вистачає собівартості складника" : "немає даних" : null;
}
function U(e) {
	return `${(e / 100).toFixed(1).replace(".", ",")} %`;
}
// src/modules/products/components/RecipeEditor.tsx
var W = "products:recipeGrossNet";
function ue() {
	try {
		return window.localStorage.getItem(W) === "1";
	} catch {
		return !1;
	}
}
function de(e) {
	try {
		e ? window.localStorage.setItem(W, "1") : window.localStorage.removeItem(W);
	} catch {}
}
function fe({ unit: e, onSave: t }) {
	let [n, r] = h(!1), [i, a] = h(""), [o, s] = h(!1), [c, l] = h(null), { label: u } = D(e);
	async function d() {
		let n = P(S(i), e);
		if (n <= 0) l("Вкажіть ціну");
		else {
			s(!0);
			try {
				await t(n), r(!1);
			} catch {
				l("Не збереглося");
			} finally {
				s(!1);
			}
		}
	}
	return n ? /* @__PURE__ */ y("span", {
		className: "inline-flex flex-col items-end gap-0.5",
		children: [/* @__PURE__ */ y("span", {
			className: "inline-flex items-center gap-1",
			children: [/* @__PURE__ */ v("input", {
				autoFocus: !0,
				className: "sq-input !min-h-9 !w-20 text-right tabular-nums",
				inputMode: "decimal",
				placeholder: `₴/${u}`,
				"aria-label": `Ціна закупівлі за ${u}, грн`,
				value: i,
				disabled: o,
				onChange: (e) => {
					a(e.target.value), l(null);
				},
				onKeyDown: (e) => {
					e.key === "Enter" ? (e.preventDefault(), d()) : e.key === "Escape" && (e.stopPropagation(), r(!1));
				},
				"data-testid": "recipe-cost-input"
			}), /* @__PURE__ */ v("button", {
				type: "button",
				className: "min-h-9 px-2 rounded-lg text-[14px] font-semibold text-sq-blue hover:bg-sq-sidebar disabled:opacity-40",
				disabled: o,
				onClick: () => void d(),
				"data-testid": "recipe-cost-save",
				children: "OK"
			})]
		}), /* @__PURE__ */ v("span", {
			className: `text-[12px] ${c ? "text-red-600" : "text-sq-muted"}`,
			children: c ?? "зберігається одразу, для всіх рецептів"
		})]
	}) : /* @__PURE__ */ v("button", {
		type: "button",
		className: "text-[14px] font-semibold text-amber-700 underline decoration-dotted underline-offset-2",
		onClick: () => r(!0),
		"data-testid": "recipe-set-cost",
		children: "вказати ціну"
	});
}
function pe({ bps: e, caption: t, onChange: n, onEnter: r }) {
	let [i, a] = h(() => V(e)), o = m(i);
	o.current = i, f(() => {
		B(o.current) !== e && a(V(e));
	}, [e]);
	let s = B(i) == null;
	return /* @__PURE__ */ v("input", {
		className: `sq-input !px-2 text-right tabular-nums ${s ? "ring-2 ring-inset ring-red-500" : ""}`,
		inputMode: "decimal",
		placeholder: "0",
		"aria-label": `Втрати «${t}», %`,
		"aria-invalid": s,
		value: i,
		onChange: (e) => {
			a(e.target.value);
			let t = B(e.target.value);
			t != null && n(t);
		},
		onKeyDown: (e) => {
			e.key === "Enter" && (e.preventDefault(), r());
		},
		"data-testid": "recipe-loss"
	});
}
function me({ sources: e, replacing: t, onPick: r, onClose: i }) {
	let [o, s] = h(""), [l, d] = h("1"), f = c(o), p = e.filter((e) => u(e.title, f)).slice(0, 30), m = Number(l.trim().replace(",", ".")), g = Number.isFinite(m) && m > 0 && m <= 100;
	return /* @__PURE__ */ v(a, {
		title: "Скопіювати рецепт",
		description: t > 0 ? `Теперішні рядки (${t}) буде замінено. Нічого не збережеться, доки ви не збережете.` : "Рядки підставляться сюди — їх можна поправити до збереження.",
		onClose: i,
		testId: "recipe-copy-dialog",
		children: /* @__PURE__ */ y("div", {
			className: "space-y-3 pb-3",
			children: [
				/* @__PURE__ */ y("div", {
					className: "flex flex-wrap items-end gap-3",
					children: [/* @__PURE__ */ y("div", {
						className: "relative flex-1 min-w-[12rem]",
						children: [/* @__PURE__ */ v(n, {
							size: 18,
							className: "absolute left-3 top-1/2 -translate-y-1/2 text-sq-muted pointer-events-none"
						}), /* @__PURE__ */ v("input", {
							className: "sq-input !pl-9",
							placeholder: "Назва страви…",
							"aria-label": "Пошук рецепта",
							value: o,
							onChange: (e) => s(e.target.value),
							"data-testid": "recipe-copy-search"
						})]
					}), /* @__PURE__ */ y("label", {
						className: "flex flex-col gap-1",
						children: [/* @__PURE__ */ v("span", {
							className: "text-[12px] text-sq-muted",
							children: "Помножити кількості на"
						}), /* @__PURE__ */ v("input", {
							className: "sq-input !w-28 tabular-nums",
							inputMode: "decimal",
							"aria-label": "Множник",
							value: l,
							onChange: (e) => d(e.target.value),
							"data-testid": "recipe-copy-factor"
						})]
					})]
				}),
				/* @__PURE__ */ v("p", {
					className: "text-[13px] text-sq-muted",
					children: "Для більшого розміру — наприклад, 1,5: кожна кількість помножиться й округлиться до цілого."
				}),
				/* @__PURE__ */ y("ul", {
					className: "space-y-2",
					children: [p.map((e) => /* @__PURE__ */ v("li", { children: /* @__PURE__ */ y("button", {
						type: "button",
						disabled: !g || e.components.length === 0,
						onClick: () => r(I(e.components, m)),
						"data-testid": `recipe-copy-${e.key}`,
						className: "w-full text-left flex items-center gap-3 p-3 rounded-xl ring-1 ring-inset ring-sq-divider hover:bg-sq-sidebar disabled:opacity-50 disabled:hover:bg-transparent",
						children: [
							/* @__PURE__ */ v("span", {
								className: "min-w-0 flex-1 text-[15px] font-semibold text-sq-text truncate",
								children: e.title
							}),
							e.sibling && /* @__PURE__ */ v("span", {
								className: "h-[22px] px-2 rounded-md text-xs font-medium inline-flex items-center whitespace-nowrap bg-sq-blue/10 text-sq-blue-press",
								children: "цей товар"
							}),
							/* @__PURE__ */ y("span", {
								className: "shrink-0 text-[13px] text-sq-muted tabular-nums",
								children: [e.components.length, " рядків"]
							})
						]
					}) }, e.key)), p.length === 0 && /* @__PURE__ */ v("li", {
						className: "py-6 text-center text-[15px] text-sq-secondary",
						children: "Рецептів не знайдено."
					})]
				})
			]
		})
	});
}
function G({ value: n, options: r, onChange: a, money: o, create: s, sources: c, onPrint: u, losses: d = !1, emptyText: g = "Порожньо. Складений товар без складу продати не можна.", batch: b, cardHref: x }) {
	let [S, C] = h(null), [w, T] = h(!1), [E, D] = h(null), O = m(/* @__PURE__ */ new Map()), k = m(/* @__PURE__ */ new Map()), A = m(null), j = ae(n), [P, F] = h(() => j || d && ue());
	f(() => {
		j && F(!0);
	}, [j]);
	let I = P || j, L = p(() => new Map(r.map((e) => [e.variant_id, e])), [r]), R = p(() => new Set(n.map((e) => e.component_variant_id)), [n]), B = p(() => r.filter((e) => !R.has(e.variant_id)), [r, R]), V = b && Number(b.value) > 1 ? Number(b.value) : 1, H = p(() => o ? te(o.index, n, o.selfId, V) : null, [
		o,
		n,
		V
	]);
	f(() => {
		if (E == null) return;
		let e = n.find((e) => e.component_variant_id === E), t = (I && (e?.loss_bps ?? 0) > 0 ? k.current.get(E) : void 0) ?? O.current.get(E);
		t && (t.focus(), t.select(), D(null));
	}, [
		E,
		n,
		I
	]);
	function le(e) {
		if (R.has(e)) return;
		let t = o?.index.get(e)?.prepLossBps ?? 0;
		a([...n, {
			component_variant_id: e,
			quantity: 1,
			loss_bps: t
		}]), D(e);
	}
	function W(e, t) {
		let r = [...n];
		r[e] = {
			...n[e],
			...t
		}, a(r);
	}
	let G = () => A.current?.focus(), K = o && I ? se(oe(o.index, n)) : "", q = o && b && (b.unit === "г" || b.unit === "мл") ? oe(o.index, n).weight : 0, J = b && (b.unit === "г" || b.unit === "мл") ? 100 : 1, Y = H && o ? ne(H, o.priceCents) : null, he = H && o && o.targetBps != null && !H.unpriced ? re(H.cents, o.targetBps) : null, ge = Y != null && o?.targetBps != null && Y > o.targetBps, X = Y != null && Y >= 1e4;
	return /* @__PURE__ */ y("div", {
		className: "space-y-2",
		"data-testid": "recipe-editor",
		children: [
			n.length > 0 && /* @__PURE__ */ y("div", {
				className: "hidden sm:flex items-end gap-3 text-[12px] leading-4 text-sq-muted",
				"aria-hidden": !0,
				children: [
					/* @__PURE__ */ v("span", { className: "flex-1" }),
					/* @__PURE__ */ v("span", {
						className: I ? "w-24" : "w-32",
						children: I ? "брутто" : "кількість"
					}),
					I && /* @__PURE__ */ v("span", {
						className: "w-14 whitespace-nowrap",
						children: "втрати %"
					}),
					I && /* @__PURE__ */ v("span", {
						className: "w-24",
						children: "нетто"
					}),
					o && /* @__PURE__ */ v("span", {
						className: "w-28 text-right",
						children: "ціна закупівлі"
					}),
					o && /* @__PURE__ */ v("span", {
						className: `${I ? "w-20" : "w-24"} text-right`,
						children: "сума"
					}),
					/* @__PURE__ */ v("span", { className: "w-9" })
				]
			}),
			n.length === 0 && /* @__PURE__ */ v("p", {
				className: "py-1 text-[15px] text-sq-muted",
				children: g
			}),
			/* @__PURE__ */ v("ul", { children: n.map((e, r) => {
				let s = L.get(e.component_variant_id), c = o?.index.get(e.component_variant_id), l = H?.lines[r], u = s?.caption ?? c?.caption ?? `Варіант ${e.component_variant_id}`, d = s?.unit ?? c?.unit ?? "", f = !!c && c.derived && c.components.length === 0, p = x && s ? x(s.product_id) : null;
				return /* @__PURE__ */ y("li", {
					"data-testid": "composition-row",
					className: `sq-row flex flex-wrap items-center gap-x-3 gap-y-1 min-h-12 py-1.5 ${l?.unpriced ? "bg-amber-50/60 -mx-2 px-2 rounded-lg" : ""}`,
					children: [
						/* @__PURE__ */ y("span", {
							className: `flex-1 ${I ? "basis-full sm:basis-32" : "basis-44"} min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5`,
							children: [
								p ? /* @__PURE__ */ y(ee, {
									to: p,
									title: `Відкрити картку: ${u}`,
									className: "group min-w-0 inline-flex items-center gap-0.5 text-[15px] text-sq-text hover:text-sq-blue",
									"data-testid": "recipe-line-card",
									children: [/* @__PURE__ */ v("span", {
										className: "truncate group-hover:underline",
										children: u
									}), /* @__PURE__ */ v(i, {
										size: 16,
										className: "shrink-0 text-sq-muted group-hover:text-sq-blue"
									})]
								}) : /* @__PURE__ */ v("span", {
									className: "text-[15px] text-sq-text truncate",
									children: u
								}),
								c?.recipe && /* @__PURE__ */ v("span", {
									className: "h-[22px] px-2 rounded-md text-xs font-medium inline-flex items-center whitespace-nowrap bg-sq-blue/10 text-sq-blue-press",
									children: "заготовка"
								}),
								f && /* @__PURE__ */ v("span", {
									className: "h-[22px] px-2 rounded-md text-xs font-medium inline-flex items-center whitespace-nowrap bg-amber-50 text-amber-800",
									children: "порожній рецепт"
								})
							]
						}),
						/* @__PURE__ */ y("span", {
							className: I ? "basis-[30%] grow sm:grow-0 sm:basis-auto sm:w-24 flex flex-col gap-0.5" : "w-32 flex flex-col",
							children: [I && /* @__PURE__ */ v("span", {
								className: "sm:hidden text-[12px] leading-4 text-sq-muted",
								children: "брутто"
							}), /* @__PURE__ */ y("span", {
								className: "flex items-center gap-1.5",
								children: [/* @__PURE__ */ v("input", {
									ref: (t) => {
										t ? O.current.set(e.component_variant_id, t) : O.current.delete(e.component_variant_id);
									},
									className: `sq-input text-right tabular-nums ${I ? "!px-2" : ""}`,
									inputMode: "numeric",
									"aria-label": I ? "Брутто" : "Кількість",
									value: e.quantity > 0 ? String(e.quantity) : "",
									onChange: (e) => W(r, { quantity: Number(e.target.value.replace(/\D/g, "")) || 0 }),
									onKeyDown: (e) => {
										e.key === "Enter" && (e.preventDefault(), G());
									}
								}), /* @__PURE__ */ v("span", {
									className: "w-7 text-[13px] text-sq-muted shrink-0",
									children: d
								})]
							})]
						}),
						I && /* @__PURE__ */ y("span", {
							className: "basis-[20%] grow sm:grow-0 sm:basis-auto sm:w-14 flex flex-col gap-0.5",
							children: [/* @__PURE__ */ v("span", {
								className: "sm:hidden text-[12px] leading-4 text-sq-muted",
								children: "втрати %"
							}), /* @__PURE__ */ v(pe, {
								bps: e.loss_bps ?? 0,
								caption: u,
								onChange: (e) => W(r, { loss_bps: e }),
								onEnter: G
							})]
						}),
						I && /* @__PURE__ */ y("span", {
							className: "basis-[30%] grow sm:grow-0 sm:basis-auto sm:w-24 flex flex-col gap-0.5",
							children: [/* @__PURE__ */ v("span", {
								className: "sm:hidden text-[12px] leading-4 text-sq-muted",
								children: "нетто"
							}), /* @__PURE__ */ y("span", {
								className: "flex items-center gap-1.5",
								children: [/* @__PURE__ */ v("input", {
									ref: (t) => {
										t ? k.current.set(e.component_variant_id, t) : k.current.delete(e.component_variant_id);
									},
									className: "sq-input !px-2 text-right tabular-nums",
									inputMode: "numeric",
									"aria-label": "Нетто",
									value: e.quantity > 0 ? String(z(e.quantity, e.loss_bps ?? 0)) : "",
									onChange: (t) => W(r, { quantity: ie(Number(t.target.value.replace(/\D/g, "")) || 0, e.loss_bps ?? 0) }),
									onKeyDown: (e) => {
										e.key === "Enter" && (e.preventDefault(), G());
									},
									"data-testid": "recipe-net"
								}), /* @__PURE__ */ v("span", {
									className: "w-7 text-[13px] text-sq-muted shrink-0",
									children: d
								})]
							})]
						}),
						o && /* @__PURE__ */ v("span", {
							className: "w-28 text-right text-[14px] text-sq-secondary tabular-nums",
							"data-testid": "recipe-unit-price",
							children: l?.unpriced ? c && !c.derived && o.onSetCost ? /* @__PURE__ */ v(fe, {
								unit: d,
								onSave: (t) => o.onSetCost(e.component_variant_id, t)
							}) : /* @__PURE__ */ v("span", {
								className: "text-amber-700",
								children: "немає ціни"
							}) : M(l?.unitMilli ?? 0, d)
						}),
						o && /* @__PURE__ */ v("span", {
							className: `${I ? "w-20" : "w-24"} text-right text-[15px] font-medium text-sq-text tabular-nums`,
							"data-testid": "recipe-line-sum",
							children: l?.unpriced ? "—" : N(l?.lineCents ?? 0)
						}),
						/* @__PURE__ */ v("button", {
							type: "button",
							className: "w-9 h-9 grid place-items-center rounded-full text-sq-secondary hover:bg-sq-empty shrink-0",
							"aria-label": `Прибрати «${u}»`,
							onClick: () => a(n.filter((e, t) => t !== r)),
							"data-testid": "recipe-remove",
							children: /* @__PURE__ */ v(t, { size: 18 })
						})
					]
				}, e.component_variant_id);
			}) }),
			/* @__PURE__ */ y("div", {
				className: "flex flex-wrap items-start gap-x-3 gap-y-2 pt-1",
				children: [
					/* @__PURE__ */ v("div", {
						className: "flex-1 basis-64 min-w-0",
						children: /* @__PURE__ */ v(l, {
							options: B,
							value: null,
							onChange: (e) => {
								e != null && le(e);
							},
							placeholder: n.length === 0 ? "Перший складник: почніть набирати назву…" : "Ще складник…",
							ariaLabel: "Додати складник",
							noteOf: o ? (e) => {
								let t = o.index.get(e.variant_id);
								return t && !t.derived && t.costMilli > 0 ? M(t.costMilli, e.unit) : e.unit;
							} : void 0,
							onCreate: s ? (e) => C(e) : void 0,
							inputRef: A,
							surface: "page",
							testId: "recipe-add"
						})
					}),
					c && c.length > 0 && /* @__PURE__ */ v("button", {
						type: "button",
						className: "min-h-11 px-3 rounded-[10px] text-[15px] font-semibold text-sq-blue hover:bg-sq-sidebar",
						onClick: () => T(!0),
						"data-testid": "recipe-copy",
						children: "Скопіювати рецепт…"
					}),
					(d || j) && n.length > 0 && /* @__PURE__ */ v("button", {
						type: "button",
						"aria-pressed": I,
						disabled: j,
						title: j ? "У рецепті є втрати — колонки показуються завжди" : "Показати вагу до обробки, втрати й вагу в страві",
						className: `min-h-11 px-3 rounded-[10px] text-[15px] font-semibold ${I ? "bg-sq-blue/10 text-sq-blue-press" : "text-sq-blue hover:bg-sq-sidebar"} disabled:cursor-default`,
						onClick: () => {
							de(!I), F(!I);
						},
						"data-testid": "recipe-gross-net",
						children: "Брутто / нетто"
					}),
					u && n.length > 0 && /* @__PURE__ */ y("button", {
						type: "button",
						className: "min-h-11 px-3 rounded-[10px] inline-flex items-center gap-1.5 text-[15px] font-semibold text-sq-blue hover:bg-sq-sidebar",
						onClick: u,
						"data-testid": "recipe-print",
						children: [/* @__PURE__ */ v(e, { size: 18 }), "Друк"]
					})
				]
			}),
			b && n.length > 0 && /* @__PURE__ */ y("div", {
				className: "space-y-1",
				"data-testid": "recipe-batch",
				children: [/* @__PURE__ */ y("label", {
					className: "flex flex-wrap items-center gap-2 text-[15px] text-sq-secondary",
					children: [
						/* @__PURE__ */ v("span", { children: "Склад записано на" }),
						/* @__PURE__ */ v("input", {
							className: "sq-input w-28 text-right tabular-nums",
							inputMode: "numeric",
							"aria-label": "Вихід",
							placeholder: "1",
							value: b.value,
							onChange: (e) => b.onChange(e.target.value.replace(/\D/g, "")),
							"data-testid": "recipe-batch-yield"
						}),
						/* @__PURE__ */ y("span", { children: [b.unit, " виходу"] }),
						b.value === "" && q > 1 && /* @__PURE__ */ y("button", {
							type: "button",
							className: "min-h-11 px-2 text-[15px] font-semibold text-sq-blue hover:bg-sq-sidebar rounded-[10px]",
							onClick: () => b.onChange(String(q)),
							"data-testid": "recipe-batch-take-net",
							children: [
								"вписати нетто ",
								q,
								" ",
								b.unit
							]
						})
					]
				}), /* @__PURE__ */ y("p", {
					className: "text-[13px] text-sq-muted leading-snug",
					children: [
						"Як у техкарті на варку: «шия 2000 г, сіль 10 г… вихід 1900 г» — кількості вище на всю варку, а страва бере з неї свої грами. Порожньо — склад на 1 ",
						b.unit,
						"."
					]
				})]
			}),
			I && n.length > 0 && /* @__PURE__ */ y("p", {
				className: "text-[13px] text-sq-muted leading-snug",
				"data-testid": "recipe-gross-net-hint",
				children: ["Брутто — скільки береться зі складу (воно списується й рахується в собівартість). Нетто — скільки потрапляє в страву. Впишіть нетто й відсоток втрат — брутто порахується само.", K && /* @__PURE__ */ y(_, { children: [" ", /* @__PURE__ */ y("strong", {
					className: "font-semibold text-sq-text tabular-nums",
					"data-testid": "recipe-yield",
					children: ["Вихід ", K]
				})] })]
			}),
			H && o && n.length > 0 && /* @__PURE__ */ y("div", {
				className: `mt-2 rounded-xl p-3.5 flex flex-wrap items-baseline gap-x-6 gap-y-1.5 ${X ? "bg-red-50" : H.unpriced ? "bg-amber-50" : "bg-sq-sidebar"}`,
				"data-testid": "recipe-totals",
				children: [
					V > 1 ? /* @__PURE__ */ y("span", {
						className: "text-[15px] text-sq-secondary",
						"data-testid": "recipe-batch-cost",
						children: [
							"Собівартість варки",
							" ",
							/* @__PURE__ */ v("strong", {
								className: "text-[17px] font-bold text-sq-heading tabular-nums",
								children: H.unpriced ? `від ${N(H.batchCents)}` : N(H.batchCents)
							}),
							/* @__PURE__ */ y("span", {
								className: "text-[13px] text-sq-muted",
								children: [
									" ",
									"· ",
									J,
									" ",
									b.unit,
									" — ",
									N(Math.round(H.milli * J / 1e3))
								]
							})
						]
					}) : /* @__PURE__ */ y("span", {
						className: "text-[15px] text-sq-secondary",
						children: [
							"Собівартість",
							" ",
							/* @__PURE__ */ v("strong", {
								className: "text-[17px] font-bold text-sq-heading tabular-nums",
								children: H.unpriced ? `від ${N(H.cents)}` : N(H.cents)
							})
						]
					}),
					H.unpriced ? /* @__PURE__ */ y("span", {
						className: "text-[14px] text-amber-800",
						children: [
							"Food cost невідомий — немає ціни: ",
							H.missing.slice(0, 3).join(", "),
							H.missing.length > 3 ? ` і ще ${H.missing.length - 3}` : ""
						]
					}) : o.priceCents <= 0 ? /* @__PURE__ */ v("span", {
						className: "text-[14px] text-sq-muted",
						children: "Вкажіть ціну продажу — зʼявиться food cost і маржа"
					}) : /* @__PURE__ */ y(_, { children: [
						/* @__PURE__ */ y("span", {
							className: "text-[15px] text-sq-secondary",
							children: [
								"Food cost",
								" ",
								/* @__PURE__ */ v("strong", {
									className: `text-[17px] font-bold tabular-nums ${X ? "text-red-600" : ge ? "text-amber-700" : "text-sq-heading"}`,
									"data-testid": "recipe-food-cost",
									children: Y == null ? "—" : U(Y)
								}),
								o.targetBps != null && /* @__PURE__ */ y("span", {
									className: "text-[13px] text-sq-muted",
									children: [" ціль ", U(o.targetBps)]
								})
							]
						}),
						/* @__PURE__ */ y("span", {
							className: "text-[15px] text-sq-secondary",
							children: [
								"Маржа",
								" ",
								/* @__PURE__ */ v("strong", {
									className: `text-[17px] font-bold tabular-nums ${X ? "text-red-600" : "text-sq-heading"}`,
									children: N(o.priceCents - H.cents)
								})
							]
						}),
						he != null && ge && /* @__PURE__ */ y("span", {
							className: "text-[14px] text-sq-secondary",
							"data-testid": "recipe-suggested",
							children: [
								"Для цілі ",
								U(o.targetBps),
								" ціна має бути від",
								" ",
								/* @__PURE__ */ v("strong", {
									className: "font-semibold text-sq-text tabular-nums",
									children: N(he)
								})
							]
						})
					] }),
					/* @__PURE__ */ v("span", {
						className: "basis-full text-[12px] text-sq-muted",
						children: "За останніми цінами закупівлі."
					})
				]
			}),
			S != null && s && /* @__PURE__ */ v(ce, {
				name: S,
				units: s.units,
				onCreated: (e) => {
					s.onCreated(e);
					let t = e.variants[0];
					t && le(t.id), C(null);
				},
				onClose: () => C(null)
			}),
			w && c && /* @__PURE__ */ v(me, {
				sources: c,
				replacing: n.length,
				onPick: (e) => {
					let t = e.filter((e) => L.has(e.component_variant_id)), n = /* @__PURE__ */ new Set();
					a(t.filter((e) => !n.has(e.component_variant_id) && (n.add(e.component_variant_id), !0))), T(!1);
				},
				onClose: () => T(!1)
			})
		]
	});
}
// src/modules/products/lib/productShape.ts
function K(e) {
	return e.kind === "composite" ? e.stock_mode === "derived" ? "derived" : "own" : "";
}
function q(e) {
	return e === "derived" ? "Продаж спише складники зі складу." : "Складники спише документ виробництва — «Склад → Виробництво».";
}
var J = [
	{
		value: "",
		label: "Звичайний товар"
	},
	{
		value: "derived",
		label: "Складений — збирається при продажу"
	},
	{
		value: "own",
		label: "Складений — збираємо заздалегідь"
	}
];
// src/modules/products/lib/gallery.ts
function Y(e, t) {
	return e.length === t.length && e.every((e, n) => e.url === t[n].url && e.color === t[n].color);
}
function he(e) {
	return e.map(({ url: e, color: t }) => {
		if (!e) throw Error("Фото ще не завантажено");
		return {
			url: e,
			color: t
		};
	});
}
function ge(e, t, n) {
	let r = e.slice();
	return r.splice(n, 0, ...r.splice(t, 1)), r;
}
function X(e, t) {
	return e.some((e) => e.error) ? "Повторіть або приберіть невдалі завантаження" : e.some((e) => e.file) ? "Завантажуємо фото…" : e.some((e) => e.color && !t.includes(e.color)) ? "Перевірте кольори фото" : null;
}
// src/modules/products/lib/dishNumbers.ts
function _e(e) {
	if (e == null || !Number.isFinite(e)) return "";
	let t = Math.floor(e / 10), n = e % 10;
	return `${t}${n ? `,${n}` : ""}`;
}
function ve(e) {
	return e == null || !Number.isFinite(e) ? "" : String(e);
}
function ye(e) {
	let t = e.trim();
	return t === "" ? null : t;
}
function be(e) {
	return ye(e);
}
// src/modules/products/lib/productDraft.ts
function xe(e) {
	return Number.isFinite(e) ? e % 100 == 0 ? String(e / 100) : (e / 100).toFixed(2) : "";
}
function Se(e) {
	return {
		id: e.id,
		label: e.label ?? "",
		quantity: e.quantity ?? 0,
		attributes: { ...e.attributes ?? {} },
		unit: e.unit,
		price: xe(e.price_cents),
		compareAtCents: e.compare_at_cents ?? null,
		cost: E(e) > 0 ? xe(F(E(e), e.unit)) : "",
		costMilli: E(e),
		sku: e.sku ?? "",
		barcode: e.barcode ?? "",
		pack: {
			qty: e.pack_qty == null ? "" : String(e.pack_qty),
			label: e.pack_label ?? ""
		},
		bottleMl: e.bottle_ml == null ? "" : String(e.bottle_ml),
		recipeYield: e.recipe_yield == null ? "" : String(e.recipe_yield),
		components: (e.components ?? []).map(R)
	};
}
function Ce(e) {
	return {
		name: e.name,
		onlineName: e.online_name ?? "",
		description: e.description ?? "",
		composition: e.composition ?? "",
		allergens: [...e.allergens ?? []],
		menuLabels: [...e.menu_labels ?? []],
		kcal: ve(e.kcal),
		strength: _e(e.strength_tenths),
		prepMinutes: ve(e.prep_minutes),
		imageUrl: e.image_url ?? null,
		photos: (e.images ?? []).map((e) => ({
			...e,
			key: e.url
		})),
		hasImages: Array.isArray(e.images),
		imagesVersion: e.images_version,
		imagesConflict: e.images_conflict,
		sellable: e.sellable !== !1,
		menuHidden: e.menu_hidden === !0,
		onlineHidden: e.online_hidden === !0,
		tillHome: e.till_home === !0,
		fiscalRegister: e.fiscal_register ?? 1,
		fiscalExcise: e.fiscal_excise === !0,
		excisePerUnit: e.excise_per_unit === !0,
		uktzed: e.fiscal_uktzed ?? "",
		shape: K(e),
		tagIds: [...e.tag_ids ?? []],
		groupIds: [...e.modifier_group_ids ?? []],
		variants: e.variants.filter((e) => e.is_active).map(Se)
	};
}
function we() {
	return {
		name: "",
		onlineName: "",
		description: "",
		composition: "",
		allergens: [],
		menuLabels: [],
		kcal: "",
		strength: "",
		prepMinutes: "",
		imageUrl: null,
		photos: [],
		sellable: !0,
		menuHidden: !1,
		onlineHidden: !1,
		tillHome: !1,
		fiscalRegister: 1,
		fiscalExcise: !1,
		excisePerUnit: !1,
		uktzed: "",
		shape: "",
		tagIds: [],
		groupIds: [],
		variants: []
	};
}
function Te(e, t) {
	return e.name.trim() !== "" || e.onlineName.trim() !== "" || e.description.trim() !== "" || e.composition.trim() !== "" || e.allergens.length > 0 || e.menuLabels.length > 0 || e.kcal.trim() !== "" || e.strength.trim() !== "" || e.prepMinutes.trim() !== "" || e.imageUrl != null || e.photos.length > 0 || !e.sellable || e.menuHidden || e.onlineHidden || e.tillHome || e.fiscalRegister !== 1 || e.fiscalExcise || e.uktzed.trim() !== "" || e.shape !== "" || e.tagIds.length > 0 || e.groupIds.length > 0 || t;
}
function Ee(e) {
	return e.label || "Варіант";
}
function De(e, t) {
	let n = /* @__PURE__ */ new Set([...Object.keys(e), ...Object.keys(t)]);
	for (let r of n) {
		let n = e[r], i = t[r];
		if ((n != null && n !== "" || i != null && i !== "") && String(n) !== String(i)) return !1;
	}
	return !0;
}
function Oe(e, t) {
	return e.length === t.length && e.every((e, n) => e.component_variant_id === t[n].component_variant_id && e.quantity === t[n].quantity && (e.loss_bps ?? 0) === (t[n].loss_bps ?? 0));
}
function ke(e) {
	return e.trim() === "" ? null : Number(e);
}
function Ae(e) {
	return e == null || e.trim() === "" ? null : Number(e);
}
function Z(e) {
	let t = e == null || e.trim() === "" ? null : Number(e);
	return t == null || !Number.isFinite(t) || t === 0 || t === 1 ? null : t;
}
function je(e, t) {
	return S(e.price) !== S(t.price) || Q(e) !== Q(t) || (e.compareAtCents ?? null) !== (t.compareAtCents ?? null) || e.sku.trim() !== t.sku.trim() || e.barcode.trim() !== t.barcode.trim() || e.unit !== t.unit || ke(e.pack.qty) !== ke(t.pack.qty) || e.pack.label.trim() !== t.pack.label.trim() || Ae(e.bottleMl) !== Ae(t.bottleMl) || Z(e.recipeYield) !== Z(t.recipeYield) || !De(e.attributes, t.attributes) || !Oe(e.components, t.components);
}
function Q(e) {
	let t = S(e.cost);
	return e.costMilli != null && F(e.costMilli, e.unit) === t ? e.costMilli : P(t, e.unit);
}
function Me(e, t, n = !1, r) {
	let i = e.sku.trim(), a = e.barcode.trim();
	return {
		attributes: e.attributes,
		unit: e.unit,
		price_cents: S(e.price),
		compare_at_cents: e.compareAtCents ?? null,
		...n ? {} : { cost_milli: Q(e) },
		...r && r.sku.trim() === i ? {} : { sku: i },
		...r && r.barcode.trim() === a ? {} : { barcode: a },
		pack_qty: ke(e.pack.qty),
		pack_label: e.pack.label.trim(),
		bottle_ml: Ae(e.bottleMl),
		...n ? {} : t === "keep" ? {
			components: e.components,
			recipe_yield: Z(e.recipeYield)
		} : t === "clear" ? {
			components: [],
			recipe_yield: null
		} : {}
	};
}
function Ne(e) {
	return {
		name: e.name.trim(),
		online_name: e.onlineName.trim() || null,
		description: e.description,
		composition: e.composition,
		allergens: e.allergens,
		menu_labels: e.menuLabels,
		kcal: ye(e.kcal),
		strength_percent: be(e.strength),
		prep_minutes: ye(e.prepMinutes),
		image_url: e.imageUrl,
		sellable: e.sellable,
		menu_hidden: e.menuHidden,
		online_hidden: e.onlineHidden,
		till_home: e.tillHome,
		fiscal_register: e.fiscalRegister,
		fiscal_excise: e.fiscalExcise,
		excise_per_unit: e.fiscalExcise && e.excisePerUnit,
		fiscal_uktzed: e.uktzed.trim() || null
	};
}
function Pe(e, t) {
	let { menu_labels: n, allergens: r, online_name: i, image_url: a, ...o } = Ne(t);
	return {
		...o,
		...e.imageUrl === t.imageUrl ? {} : { image_url: a },
		...$(e.menuLabels, t.menuLabels) ? {} : { menu_labels: n },
		...$(e.allergens, t.allergens) ? {} : { allergens: r },
		...e.onlineName.trim() === t.onlineName.trim() ? {} : { online_name: i }
	};
}
function $(e, t) {
	return e.length === t.length && e.every((e, n) => e === t[n]);
}
function Fe(e, t) {
	if (e.length !== t.length) return !1;
	let n = [...e].sort((e, t) => e - t), r = [...t].sort((e, t) => e - t);
	return n.every((e, t) => e === r[t]);
}
function Ie(e, t) {
	let n = new Map(t.variants.map((e) => [e.id, e]));
	return e.variants.flatMap((e) => {
		let t = e.sku.trim(), r = n.get(e.id);
		return t !== "" && r && r.sku.trim() === "" ? [{
			id: e.id,
			label: r.label,
			sku: t
		}] : [];
	});
}
function Le(e, t) {
	let n = new Map(e.variants.map((e) => [e.id, e]));
	return {
		gallery: !Y(e.photos, t.photos),
		details: e.name.trim() !== t.name.trim() || e.onlineName.trim() !== t.onlineName.trim() || e.description !== t.description || e.composition !== t.composition || !$(e.allergens, t.allergens) || !$(e.menuLabels, t.menuLabels) || e.kcal.trim() !== t.kcal.trim() || e.strength.trim() !== t.strength.trim() || e.prepMinutes.trim() !== t.prepMinutes.trim() || (e.imageUrl ?? null) !== (t.imageUrl ?? null) || e.sellable !== t.sellable || e.menuHidden !== t.menuHidden || e.onlineHidden !== t.onlineHidden || e.tillHome !== t.tillHome || e.fiscalRegister !== t.fiscalRegister || e.fiscalExcise !== t.fiscalExcise || e.excisePerUnit !== t.excisePerUnit || e.uktzed.trim() !== t.uktzed.trim(),
		shape: e.shape !== t.shape,
		tags: !Fe(e.tagIds, t.tagIds),
		groups: !$(e.groupIds.map(String), t.groupIds.map(String)),
		variants: t.variants.filter((e) => {
			let t = n.get(e.id);
			return !t || je(t, e);
		})
	};
}
function Re(e) {
	return e.gallery || e.details || e.shape || e.tags || e.groups || e.variants.length > 0;
}
// src/modules/products/lib/foodCostTarget.ts
var ze = "products:foodCostTarget", Be = "products:foodCostTarget";
function Ve() {
	try {
		let e = window.localStorage.getItem(ze), t = e == null ? NaN : Number(e);
		return Number.isInteger(t) && t >= 100 && t <= 9900 ? t : null;
	} catch {
		return null;
	}
}
function He(e) {
	try {
		e == null ? window.localStorage.removeItem(ze) : window.localStorage.setItem(ze, String(e));
	} catch {}
	window.dispatchEvent(new Event(Be));
}
function Ue(e) {
	let t = Number(e.trim().replace(",", "."));
	return !Number.isFinite(t) || t < 1 || t > 99 ? null : Math.round(t * 100);
}
function We() {
	let [e, t] = h(() => Ve());
	return f(() => {
		let e = () => t(Ve());
		return window.addEventListener(Be, e), () => window.removeEventListener(Be, e);
	}, []), [e, d((e) => He(e), [])];
}
// src/modules/products/lib/recipeBatch.ts
function Ge(e, t) {
	let n = t === "г" ? "кг" : t === "мл" ? "л" : null;
	return n && e >= 1e3 ? `${(e / 1e3).toLocaleString("uk-UA", { maximumFractionDigits: 3 })} ${n}` : `${e.toLocaleString("uk-UA")} ${t}`;
}
// src/modules/products/lib/techCardSheet.ts
function Ke(e) {
	let t = e.components.filter((e) => e.quantity > 0).map((t) => {
		let n = e.index.get(t.component_variant_id), r = t.loss_bps ?? 0;
		return {
			caption: n?.caption ?? `Варіант ${t.component_variant_id}`,
			unit: n?.unit ?? "",
			gross: t.quantity,
			loss: V(r),
			net: z(t.quantity, r),
			prep: !!n?.recipe
		};
	}), n = e.now ?? /* @__PURE__ */ new Date(), r = (e) => String(e).padStart(2, "0");
	return {
		store: e.store,
		title: e.title,
		size: e.size,
		date: `${r(n.getDate())}.${r(n.getMonth() + 1)}.${n.getFullYear()}`,
		lines: t,
		yield: e.batch && e.batch.amount > 1 ? `${Ge(e.batch.amount, e.batch.unit)} (склад — на всю варку)` : se(oe(e.index, e.components)),
		lossy: t.some((e) => e.loss !== "")
	};
}
// src/modules/products/components/TechCardPrintable.tsx
function qe({ sheet: e }) {
	return e ? /* @__PURE__ */ y("div", {
		className: "act-print-area",
		"data-testid": "tech-card-printable",
		children: [
			/* @__PURE__ */ v("p", {
				className: "act-print-store",
				children: e.store
			}),
			/* @__PURE__ */ v("h1", {
				className: "act-print-title",
				children: "Технологічна карта"
			}),
			/* @__PURE__ */ y("p", {
				className: "act-print-meta",
				children: [
					e.title,
					e.size ? ` · ${e.size}` : "",
					" · на 1 порцію · ",
					e.date
				]
			}),
			/* @__PURE__ */ y("table", {
				className: "act-print-table",
				children: [/* @__PURE__ */ v("thead", { children: /* @__PURE__ */ y("tr", { children: [
					/* @__PURE__ */ v("th", { children: "Складник" }),
					/* @__PURE__ */ v("th", { children: e.lossy ? "Брутто" : "Кількість" }),
					e.lossy && /* @__PURE__ */ v("th", { children: "Нетто" }),
					e.lossy && /* @__PURE__ */ v("th", { children: "Втрати, %" })
				] }) }), /* @__PURE__ */ v("tbody", { children: e.lines.map((t, n) => /* @__PURE__ */ y("tr", { children: [
					/* @__PURE__ */ y("td", { children: [t.caption, t.prep ? " (заготовка)" : ""] }),
					/* @__PURE__ */ y("td", { children: [
						t.gross,
						" ",
						t.unit
					] }),
					e.lossy && /* @__PURE__ */ y("td", { children: [
						t.net,
						" ",
						t.unit
					] }),
					e.lossy && /* @__PURE__ */ v("td", { children: t.loss })
				] }, n)) })]
			}),
			e.yield && /* @__PURE__ */ y("p", {
				className: "act-print-total",
				children: ["Вихід: ", e.yield]
			})
		]
	}) : null;
}
// src/modules/products/lib/useTechCardPrint.tsx
function Je() {
	let [e, t] = h(null);
	return f(() => {
		if (!e) return;
		let n = () => t(null);
		window.addEventListener("afterprint", n);
		let r = requestAnimationFrame(x);
		return () => {
			window.removeEventListener("afterprint", n), cancelAnimationFrame(r);
		};
	}, [e]), {
		print: d((e) => t(e), []),
		portal: typeof document < "u" ? g(/* @__PURE__ */ v(qe, { sheet: e }), document.body) : null
	};
}
// src/modules/products/data/techCardsApi.ts
function Ye() {
	return b.posRequest("get", "/products/tech-cards");
}
function Xe(e, t) {
	return b.posRequest("post", "/products/tech-cards/import", {
		rows: e,
		apply: t
	}, { timeout: 12e4 });
}
export { V as A, E as B, he as C, G as D, q as E, ne as F, P as I, N as L, R as M, F as N, U as O, A as P, te as R, ge as S, J as T, D as V, Z as _, Ge as a, Me as b, xe as c, Ne as d, Pe as f, Re as g, we as h, Ke as i, B as j, le as k, Ie as l, Ce as m, Ye as n, Ue as o, Le as p, Je as r, We as s, Xe as t, Te as u, Ee as v, Y as w, X as x, Se as y, M as z };
