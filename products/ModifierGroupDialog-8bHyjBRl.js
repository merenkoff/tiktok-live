import { useMemo as e, useRef as t, useState as n } from "react";
import { Link as r, useNavigate as i } from "react-router-dom";
import { M as a, N as ee, a as te, b as ne, c as re, i as ie, r as ae, u as o } from "./Page-B1f_23x0.js";
import { n as oe, s as se, t as s } from "./formStyles-D6WRE0RY.js";
import { C as c, S as ce, a as le, i as l, l as ue, m as de, p as et, r as tt, v as nt, x as rt, y as it } from "./ingredientOptions-CV_EXNJt.js";
import { api as u } from "@pos/platform";
import { t as at } from "./menuOnly-BqoABokY.js";
import { Fragment as d, jsx as f, jsxs as p } from "react/jsx-runtime";
// src/modules/products/data/modifiersApi.ts
function m(e, t) {
	return e == null ? u.posRequest("post", "/modifier-groups", t) : u.posRequest("put", `/modifier-groups/${e}`, t);
}
function h(e, t) {
	return u.posRequest("put", `/modifier-groups/${e}`, { is_active: t });
}
function g(e, t) {
	return u.posRequest("put", `/modifier-groups/${e}/products`, { product_ids: t });
}
// src/modules/products/lib/groupDraft.ts
var _ = 0;
function v() {
	return _ += 1, `a${_}`;
}
function y() {
	return {
		key: v(),
		name: "",
		delta: "",
		sizes: {},
		isDefault: !1,
		isActive: !0,
		componentId: null,
		componentQty: ""
	};
}
function b(e) {
	return e.id === void 0 && e.name.trim() === "" && e.delta.trim() === "" && !e.isDefault && e.componentId == null && Object.values(e.sizes).every((e) => e.trim() === "");
}
function x(e) {
	let t = e[e.length - 1];
	return t && b(t) ? e : [...e, y()];
}
function S(e) {
	return e === 0 ? "" : String(e / 100).replace(".", ",");
}
function C(e) {
	return e.trim().replace(/\s+/g, " ").toLowerCase();
}
function w(e, t) {
	let n = {};
	for (let r of t) {
		let t = (e.label_deltas ?? []).find((e) => C(e.label) === C(r));
		n[r] = t ? t.price_delta_cents === 0 ? "0" : S(t.price_delta_cents) : "";
	}
	return {
		key: v(),
		id: e.id,
		name: e.name,
		delta: S(e.price_delta_cents),
		sizes: n,
		isDefault: e.is_default,
		isActive: e.is_active,
		componentId: e.component_variant_id,
		componentQty: e.component_quantity == null ? "" : String(e.component_quantity)
	};
}
function ot(e) {
	let t = /* @__PURE__ */ new Map();
	for (let n of e.modifiers) for (let e of n.label_deltas ?? []) t.has(C(e.label)) || t.set(C(e.label), e.label);
	let n = [];
	for (let r of e.labels_in_use ?? []) t.has(C(r)) && (n.push(r), t.delete(C(r)));
	return [...n, ...t.values()];
}
function st(e) {
	let t = ot(e);
	return {
		name: e.name,
		pick: e.max_select === 1 ? "one" : "many",
		required: e.min_select >= 1,
		min: Math.max(1, e.min_select),
		max: Math.max(2, e.max_select),
		isActive: e.is_active,
		sizeColumns: t,
		answers: x(e.modifiers.map((e) => w(e, t)))
	};
}
function ct(e = "") {
	return {
		name: e,
		pick: "one",
		required: !1,
		min: 1,
		max: 3,
		isActive: !0,
		sizeColumns: [],
		answers: [y()]
	};
}
var lt = [
	{
		id: "milk",
		name: "Молоко",
		pick: "one",
		required: !0,
		answers: [
			"звичайне",
			"безлактозне",
			"вівсяне",
			"кокосове"
		]
	},
	{
		id: "syrup",
		name: "Сироп",
		pick: "many",
		required: !1,
		max: 3,
		answers: [
			"ваніль",
			"карамель",
			"лісовий горіх"
		]
	},
	{
		id: "doneness",
		name: "Просмаження",
		pick: "one",
		required: !0,
		answers: [
			"rare",
			"medium rare",
			"medium",
			"medium well",
			"well done"
		]
	},
	{
		id: "side",
		name: "Гарнір",
		pick: "one",
		required: !0,
		answers: [
			"картопля фрі",
			"пюре",
			"овочі гриль",
			"рис"
		]
	},
	{
		id: "sauce",
		name: "Соус",
		pick: "many",
		required: !1,
		max: 2,
		answers: [
			"кетчуп",
			"часниковий",
			"барбекю",
			"сирний"
		]
	},
	{
		id: "extras",
		name: "Додатки",
		pick: "many",
		required: !1,
		max: 5,
		answers: [
			"подвійний сир",
			"бекон",
			"яйце",
			"халапеньйо"
		]
	},
	{
		id: "portion",
		name: "Порція",
		pick: "one",
		required: !1,
		answers: ["половина", "подвійна"]
	}
];
function T(e) {
	if (e.pick === "one") return {
		min_select: +!!e.required,
		max_select: 1
	};
	let t = Math.min(50, Math.max(2, e.max));
	return {
		min_select: e.required ? Math.min(t, Math.max(1, e.min)) : 0,
		max_select: t
	};
}
function E(e) {
	return e.answers.filter((e) => !b(e));
}
function D(e, { writeOffs: t = !0 } = {}) {
	let n = E(e).map((n) => {
		let r = n.componentId != null, i = t ? {
			component_variant_id: r ? n.componentId : null,
			component_quantity: r ? Number(n.componentQty) || 0 : null
		} : {};
		return {
			...n.id === void 0 ? {} : { id: n.id },
			name: n.name.trim(),
			price_delta_cents: c(n.delta),
			label_deltas: e.sizeColumns.filter((e) => (n.sizes[e] ?? "").trim() !== "").map((e) => ({
				label: e,
				price_delta_cents: c(n.sizes[e])
			})),
			is_default: n.isDefault && n.isActive,
			is_active: n.isActive,
			...i
		};
	});
	return {
		name: e.name.trim(),
		...T(e),
		is_active: e.isActive,
		modifiers: n
	};
}
function ut(e) {
	if (e.name.trim() === "") return "Назвіть питання — наприклад, «Молоко» чи «Соус»";
	let t = E(e);
	if (t.length === 0) return "Додайте хоча б одну відповідь";
	let n = /* @__PURE__ */ new Set();
	for (let e of t) {
		let t = e.name.trim();
		if (t === "") return "Одна з відповідей без назви — впишіть її або приберіть рядок";
		let r = C(t);
		if (n.has(r)) return `Відповідь «${t}» записано двічі`;
		if (n.add(r), e.componentId != null) {
			let n = Number(e.componentQty);
			if (!Number.isInteger(n) || n <= 0) return `«${t}»: вкажіть, скільки списувати — цілим числом`;
		}
	}
	let { max_select: r } = T(e), i = t.filter((e) => e.isDefault && e.isActive).length;
	return i > r ? r === 1 ? "Відповіддю «як завжди» може бути лише одна" : `Відповідей «як завжди» (${i}) більше, ніж можна обрати (${r})` : null;
}
function O(e, t, n) {
	return {
		...e,
		answers: x(e.answers.map((e) => e.key === t ? {
			...e,
			...n
		} : e))
	};
}
function k(e, t, n) {
	let r = e.answers.findIndex((e) => e.key === t), i = r + n;
	if (r < 0 || i < 0 || i >= e.answers.length || b(e.answers[r]) || b(e.answers[i])) return e;
	let a = [...e.answers];
	return [a[r], a[i]] = [a[i], a[r]], {
		...e,
		answers: a
	};
}
function dt(e, t) {
	let n = e.answers.find((e) => e.key === t);
	if (!n) return {
		draft: e,
		refused: !1
	};
	if (n.isDefault) return {
		draft: O(e, t, { isDefault: !1 }),
		refused: !1
	};
	if (e.pick === "one") return {
		draft: {
			...e,
			answers: x(e.answers.map((e) => ({
				...e,
				isDefault: e.key === t
			})))
		},
		refused: !1
	};
	let { max_select: r } = T(e);
	return e.answers.filter((e) => e.isDefault && e.isActive).length >= r ? {
		draft: e,
		refused: !0
	} : {
		draft: O(e, t, { isDefault: !0 }),
		refused: !1
	};
}
function en(e, t) {
	if (t === e.pick) return e;
	if (t === "many") return {
		...e,
		pick: t
	};
	let n = !1;
	return {
		...e,
		pick: t,
		answers: e.answers.map((e) => e.isDefault ? n ? {
			...e,
			isDefault: !1
		} : (n = !0, e) : e)
	};
}
function A(e, t) {
	let n = t.trim().replace(/\s+/g, " ");
	return n === "" || e.sizeColumns.some((e) => C(e) === C(n)) ? e : {
		...e,
		sizeColumns: [...e.sizeColumns, n]
	};
}
function j(e, t) {
	return {
		...e,
		sizeColumns: e.sizeColumns.filter((e) => e !== t),
		answers: e.answers.map((e) => {
			let n = { ...e.sizes };
			return delete n[t], {
				...e,
				sizes: n
			};
		})
	};
}
// src/modules/products/components/ModifierGroupDialog.tsx
function M({ value: e, min: t, max: n, onChange: r, label: i, testId: a }) {
	return /* @__PURE__ */ p("span", {
		className: "inline-flex items-center gap-1.5",
		"data-testid": a,
		children: [
			/* @__PURE__ */ f("span", {
				className: "text-[15px] text-sq-text",
				children: i
			}),
			/* @__PURE__ */ f("button", {
				type: "button",
				className: "w-9 h-9 grid place-items-center rounded-lg bg-sq-surface ring-1 ring-inset ring-sq-divider text-sq-text disabled:opacity-40",
				"aria-label": `${i}: менше`,
				disabled: e <= t,
				onClick: () => r(e - 1),
				children: "−"
			}),
			/* @__PURE__ */ f("span", {
				className: "min-w-6 text-center text-[15px] font-semibold tabular-nums",
				children: e
			}),
			/* @__PURE__ */ f("button", {
				type: "button",
				className: "w-9 h-9 grid place-items-center rounded-lg bg-sq-surface ring-1 ring-inset ring-sq-divider text-sq-text disabled:opacity-40",
				"aria-label": `${i}: більше`,
				disabled: e >= n,
				onClick: () => r(e + 1),
				children: "+"
			})
		]
	});
}
function N({ group: r, initialName: o = "", options: l, dish: u, others: h, fork: g, onSaved: _, onClose: v }) {
	let S = e(() => r ? st(r) : ct(o), [r, o]), [w, ot] = n(S), [N, tn] = n(S), [nn, F] = n(null), I = at(), [rn, L] = n(null), [an, on] = n(null), [R, z] = n(!1), [sn, B] = n(!1), [V, H] = n(null), cn = i(), [ln, un] = n(S.sizeColumns.length > 0), [U, W] = n(""), G = t(/* @__PURE__ */ new Map()), dn = de(u), er = e(() => new Map(l.map((e) => [e.variant_id, e])), [l]), K = r?.labels_in_use ?? [], tr = new Set(K.map(C)), q = !function(e, t) {
		return JSON.stringify(D(e)) === JSON.stringify(D(t));
	}(w, N), nr = tt(q && !R, (e) => {
		B(!1), H(e);
	}), J = T(w), Y = (h?.count ?? 0) > 0, rr = !!g && !(I && w.answers.some((e) => e.componentId != null)), X = w.sizeColumns.length <= 2;
	function Z(e) {
		ot(e), L(null), on(null);
	}
	function ir() {
		H(null), q && !R ? B(!0) : v();
	}
	function ar(e) {
		e && G.current.get(e)?.focus();
	}
	function Q(e, t) {
		e.key === "Enter" && (e.preventDefault(), ar(w.answers[t + 1]?.key));
	}
	async function or(e) {
		if (R) return;
		let t = ut(w);
		if (t) L(t);
		else {
			z(!0), L(null);
			try {
				let t = D(w, { writeOffs: !I });
				if (e && r && g) {
					let e = C(t.name) === C(r.name) ? `${t.name} (${g.productName || "копія"})`.slice(0, 80) : t.name;
					_(await m(null, {
						...t,
						name: e,
						modifiers: t.modifiers.map(({ id: e, ...t }) => t)
					}), "forked");
				} else {
					let e = await m(r?.id ?? null, t);
					tn(w), _(e, "saved");
				}
			} catch (e) {
				L(ce(e, "Не вдалося зберегти")), z(!1);
			}
		}
	}
	let sr = E(w), $ = sr.filter((e) => e.isActive && e.name.trim() !== ""), cr = w.required && w.pick === "one" && !sr.some((e) => e.isDefault && e.isActive);
	return /* @__PURE__ */ f(se, {
		title: r ? "Модифікатор" : "Новий модифікатор",
		description: "Питання, яке каса ставить про позицію, і відповіді на нього.",
		size: "lg",
		onClose: ir,
		onSubmit: (e) => {
			e.preventDefault(), or(!1);
		},
		testId: "modifier-group-dialog",
		footer: V ? /* @__PURE__ */ p(d, { children: [
			/* @__PURE__ */ f("span", {
				className: "mr-auto text-[15px] text-sq-text",
				children: "Перейти без збереження модифікатора?"
			}),
			/* @__PURE__ */ f("button", {
				type: "button",
				className: "sq-btn-quiet",
				onClick: () => H(null),
				children: "Ні, повернутись"
			}),
			/* @__PURE__ */ f("button", {
				type: "button",
				className: "min-h-11 px-4 rounded-sq text-[15px] font-semibold text-red-600 hover:bg-red-50",
				onClick: () => {
					H(null), nr(V) || cn(V);
				},
				"data-testid": "modifier-group-leave",
				children: "Перейти"
			})
		] }) : sn ? /* @__PURE__ */ p(d, { children: [
			/* @__PURE__ */ f("span", {
				className: "mr-auto text-[15px] text-sq-text",
				children: "Закрити без збереження?"
			}),
			/* @__PURE__ */ f("button", {
				type: "button",
				className: "sq-btn-quiet",
				onClick: () => B(!1),
				children: "Ні, повернутись"
			}),
			/* @__PURE__ */ f("button", {
				type: "button",
				className: "min-h-11 px-4 rounded-sq text-[15px] font-semibold text-red-600 hover:bg-red-50",
				onClick: v,
				"data-testid": "modifier-group-discard",
				children: "Закрити"
			})
		] }) : /* @__PURE__ */ p(d, { children: [
			Y && rr && r && /* @__PURE__ */ p("button", {
				type: "button",
				className: "sq-btn-quiet mr-auto",
				disabled: R,
				onClick: () => void or(!0),
				"data-testid": "modifier-group-fork",
				children: ["Зберегти лише для цієї ", u ? "страви" : "позиції"]
			}),
			/* @__PURE__ */ f("button", {
				type: "button",
				className: "sq-btn-quiet",
				onClick: ir,
				children: "Скасувати"
			}),
			/* @__PURE__ */ f("button", {
				type: "submit",
				className: "pos-btn-primary min-h-11 px-6 rounded-sq text-[15px] disabled:opacity-50",
				disabled: R || !!r && !q,
				"data-testid": "modifier-group-save",
				children: R ? "Збереження…" : Y ? `Зберегти для всіх (${(h?.count ?? 0) + +!!g})` : "Зберегти"
			})
		] }),
		children: /* @__PURE__ */ p("div", {
			className: "space-y-6 pb-3",
			children: [
				Y && h && /* @__PURE__ */ p("div", {
					className: "rounded-sq bg-amber-50 text-amber-900 px-4 py-3 text-[15px] leading-relaxed",
					"data-testid": "modifier-group-shared",
					children: [
						"Це питання ставлять ",
						g ? "ще " : "",
						rt(h.count, dn),
						": ",
						et(h.names),
						". Зміни побачать усі.",
						rr && ` Щоб змінити лише тут — «Зберегти лише для цієї ${u ? "страви" : "позиції"}».`
					]
				}),
				rn && /* @__PURE__ */ f("div", {
					className: "rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm",
					role: "alert",
					"data-testid": "modifier-group-error",
					children: rn
				}),
				/* @__PURE__ */ p("section", {
					className: "space-y-3",
					children: [/* @__PURE__ */ p("label", {
						className: "flex flex-col gap-1.5",
						children: [/* @__PURE__ */ f("span", {
							className: s,
							children: "Питання"
						}), /* @__PURE__ */ f("input", {
							className: "sq-input",
							placeholder: "Молоко, соус, просмаження…",
							value: w.name,
							maxLength: 80,
							onChange: (e) => Z({
								...w,
								name: e.target.value
							}),
							onKeyDown: (e) => {
								e.key === "Enter" && (e.preventDefault(), ar(w.answers[0]?.key));
							},
							"data-testid": "modifier-group-name"
						})]
					}), !r && u && /* @__PURE__ */ p("div", {
						className: "flex flex-wrap items-center gap-2",
						"data-testid": "modifier-group-templates",
						children: [/* @__PURE__ */ f("span", {
							className: "text-[13px] text-sq-muted",
							children: "Почати з готового:"
						}), lt.map((e) => /* @__PURE__ */ f("button", {
							type: "button",
							className: "min-h-8 px-3 rounded-full bg-sq-surface ring-1 ring-inset ring-sq-divider text-[14px] font-medium text-sq-text hover:bg-sq-sidebar",
							onClick: () => {
								Z(function(e) {
									let t = e.id === "milk" ? 0 : -1;
									return {
										name: e.name,
										pick: e.pick,
										required: e.required,
										min: 1,
										max: e.max ?? 3,
										isActive: !0,
										sizeColumns: [],
										answers: x(e.answers.map((e, n) => ({
											...y(),
											name: e,
											isDefault: n === t
										})))
									};
								}(e)), un(!1);
							},
							"data-testid": `modifier-template-${e.id}`,
							children: e.name
						}, e.id))]
					})]
				}),
				/* @__PURE__ */ p("section", {
					className: "space-y-3",
					children: [
						/* @__PURE__ */ f("p", {
							className: s,
							children: "Скільки відповідей обирає касир"
						}),
						/* @__PURE__ */ p("div", {
							className: "flex flex-wrap items-center gap-x-5 gap-y-3",
							children: [
								/* @__PURE__ */ f(ae, {
									ariaLabel: "Скільки відповідей",
									value: w.pick,
									options: [{
										value: "one",
										label: "Одну",
										testId: "modifier-pick-one"
									}, {
										value: "many",
										label: "Кілька",
										testId: "modifier-pick-many"
									}],
									onChange: (e) => Z(en(w, e))
								}),
								/* @__PURE__ */ p("label", {
									className: "inline-flex items-center gap-2 min-h-9 text-[15px] text-sq-text cursor-pointer",
									children: [/* @__PURE__ */ f("input", {
										type: "checkbox",
										className: oe,
										checked: w.required,
										onChange: (e) => Z({
											...w,
											required: e.target.checked
										}),
										"data-testid": "modifier-required"
									}), "Обовʼязково обрати"]
								}),
								w.pick === "many" && /* @__PURE__ */ f(M, {
									label: "не більше",
									value: Math.max(2, w.max),
									min: 2,
									max: 50,
									onChange: (e) => Z({
										...w,
										max: e,
										min: Math.min(w.min, e)
									}),
									testId: "modifier-max"
								}),
								w.pick === "many" && w.required && /* @__PURE__ */ f(M, {
									label: "щонайменше",
									value: Math.min(w.min, Math.max(2, w.max)),
									min: 1,
									max: Math.max(2, w.max),
									onChange: (e) => Z({
										...w,
										min: e
									}),
									testId: "modifier-min"
								})
							]
						}),
						/* @__PURE__ */ p("p", {
							className: "text-[13px] text-sq-muted leading-relaxed",
							"data-testid": "modifier-rule-sentence",
							children: [nt(J), cr && " Позначте одну відповідь «як завжди» — тоді каса пробиває позицію одним дотиком, а питає лише коли треба інакше."]
						})
					]
				}),
				/* @__PURE__ */ p("section", {
					className: "space-y-2",
					children: [
						/* @__PURE__ */ p("div", {
							className: "flex items-baseline justify-between gap-3",
							children: [/* @__PURE__ */ f("p", {
								className: s,
								children: "Відповіді"
							}), /* @__PURE__ */ f("p", {
								className: "text-[13px] text-sq-muted",
								children: "Доплата може бути з мінусом: «половина −20»"
							})]
						}),
						X && /* @__PURE__ */ p("div", {
							className: "hidden sm:flex items-end gap-2 px-2 text-[11px] leading-4 text-sq-muted",
							"aria-hidden": !0,
							children: [
								/* @__PURE__ */ f("span", { className: "w-7 shrink-0" }),
								/* @__PURE__ */ f("span", { className: "flex-1 min-w-[10rem]" }),
								/* @__PURE__ */ f("span", {
									className: "w-24 text-right pr-1",
									children: w.sizeColumns.length > 0 ? "інші розміри, ₴" : "доплата, ₴"
								}),
								w.sizeColumns.map((e) => /* @__PURE__ */ p("span", {
									className: "w-24 text-right pr-1 truncate",
									children: [e, ", ₴"]
								}, e)),
								/* @__PURE__ */ f("span", { className: "w-[7.25rem] shrink-0" }),
								/* @__PURE__ */ f("span", { className: "w-11 shrink-0" })
							]
						}),
						/* @__PURE__ */ f("ul", {
							className: "space-y-2",
							children: w.answers.map((e, t) => {
								let n = b(e), r = e.componentId == null ? null : er.get(e.componentId), i = nn === e.key, ae = t > 0 && !b(w.answers[t - 1]), o = t < w.answers.length - 1 && !b(w.answers[t + 1]);
								return /* @__PURE__ */ p("li", {
									className: `rounded-xl ring-1 ring-inset ${n ? "ring-sq-divider bg-transparent" : "ring-sq-divider bg-sq-surface"} ${e.isActive ? "" : "opacity-60"}`,
									"data-testid": n ? "answer-row-new" : "answer-row",
									children: [/* @__PURE__ */ p("div", {
										className: "flex flex-wrap items-start gap-2 p-2",
										children: [
											/* @__PURE__ */ p("div", {
												className: "flex flex-col shrink-0 pt-0.5",
												children: [/* @__PURE__ */ f("button", {
													type: "button",
													className: "w-7 h-5 grid place-items-center rounded text-sq-secondary hover:bg-sq-sidebar disabled:opacity-25",
													"aria-label": "Вище",
													disabled: n || !ae,
													onClick: () => Z(k(w, e.key, -1)),
													children: /* @__PURE__ */ f(te, { size: 16 })
												}), /* @__PURE__ */ f("button", {
													type: "button",
													className: "w-7 h-5 grid place-items-center rounded text-sq-secondary hover:bg-sq-sidebar disabled:opacity-25",
													"aria-label": "Нижче",
													disabled: n || !o,
													onClick: () => Z(k(w, e.key, 1)),
													children: /* @__PURE__ */ f(ie, { size: 16 })
												})]
											}),
											/* @__PURE__ */ p("div", {
												className: "flex-1 min-w-[10rem]",
												children: [/* @__PURE__ */ f("input", {
													ref: (t) => {
														t ? G.current.set(e.key, t) : G.current.delete(e.key);
													},
													className: "sq-input",
													placeholder: n ? t === 0 ? "Перша відповідь — наприклад, «звичайне»" : "Ще відповідь…" : "Назва відповіді",
													"aria-label": "Відповідь",
													value: e.name,
													maxLength: 80,
													onChange: (t) => Z(O(w, e.key, { name: t.target.value })),
													onKeyDown: (e) => Q(e, t),
													"data-testid": "answer-name"
												}), !n && !i && !I && /* @__PURE__ */ p("span", {
													className: "mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5",
													children: [/* @__PURE__ */ f("button", {
														type: "button",
														className: "text-left text-[13px] text-sq-blue font-medium",
														onClick: () => F(e.key),
														"data-testid": "answer-writeoff-link",
														children: e.componentId == null ? "+ списання зі складу" : `списує: ${r?.caption ?? "складник"} × ${e.componentQty || "?"} ${r?.unit ?? ""}`.trim()
													}), r && /* @__PURE__ */ f(P, { part: r })]
												})]
											}),
											/* @__PURE__ */ p("div", {
												className: "flex flex-wrap items-end gap-2",
												children: [/* @__PURE__ */ p("label", {
													className: "flex flex-col",
													children: [w.sizeColumns.length > 0 && /* @__PURE__ */ f("span", {
														className: X ? "sm:hidden text-[11px] leading-4 text-sq-muted" : "text-[11px] leading-4 text-sq-muted",
														children: "інші розміри"
													}), /* @__PURE__ */ f("input", {
														className: "sq-input tabular-nums !w-24 text-right",
														inputMode: "decimal",
														placeholder: "0 ₴",
														"aria-label": "Доплата, ₴",
														value: e.delta,
														onChange: (t) => Z(O(w, e.key, { delta: t.target.value })),
														onKeyDown: (e) => Q(e, t),
														"data-testid": "answer-delta"
													})]
												}), w.sizeColumns.map((n) => /* @__PURE__ */ p("label", {
													className: "flex flex-col",
													children: [/* @__PURE__ */ f("span", {
														className: X ? "sm:hidden text-[11px] leading-4 text-sq-muted max-w-24 truncate" : "text-[11px] leading-4 text-sq-muted max-w-24 truncate",
														children: n
													}), /* @__PURE__ */ f("input", {
														className: "sq-input tabular-nums !w-24 text-right",
														inputMode: "decimal",
														placeholder: e.delta.trim() === "" ? "0 ₴" : e.delta,
														"aria-label": `Доплата для «${n}», ₴`,
														value: e.sizes[n] ?? "",
														onChange: (t) => Z(O(w, e.key, { sizes: {
															...e.sizes,
															[n]: t.target.value
														} })),
														onKeyDown: (e) => Q(e, t),
														"data-testid": `answer-size-${n}`
													})]
												}, n))]
											}),
											/* @__PURE__ */ p("button", {
												type: "button",
												"aria-pressed": e.isDefault,
												disabled: n || !e.isActive,
												onClick: () => function(e) {
													let t = dt(w, e.key);
													t.refused ? on(`«Як завжди» вже ${J.max_select} — стільки касир і може обрати. Зніміть одну або збільште «не більше».`) : Z(t.draft);
												}(e),
												className: `shrink-0 min-h-11 w-[7.25rem] rounded-[10px] inline-flex items-center justify-center gap-1.5 text-[14px] disabled:opacity-40 ${e.isDefault ? "bg-sq-blue/[0.08] ring-2 ring-inset ring-sq-blue text-sq-blue font-semibold" : "ring-1 ring-inset ring-sq-divider text-sq-secondary font-medium hover:bg-sq-sidebar"}`,
												"data-testid": "answer-default",
												children: [e.isDefault && /* @__PURE__ */ f(re, { size: 16 }), "як завжди"]
											}),
											/* @__PURE__ */ f("button", {
												type: "button",
												className: "shrink-0 w-11 h-11 grid place-items-center rounded-[10px] text-sq-secondary hover:bg-sq-sidebar disabled:opacity-25",
												"aria-label": i ? "Згорнути" : I ? "Інше" : "Списання й інше",
												"aria-expanded": i,
												disabled: n,
												onClick: () => F(i ? null : e.key),
												"data-testid": "answer-more",
												children: i ? /* @__PURE__ */ f(ee, { size: 18 }) : /* @__PURE__ */ f(ne, { size: 20 })
											})
										]
									}), i && !n && /* @__PURE__ */ p("div", {
										className: "mx-2 mb-2 rounded-[10px] bg-sq-sidebar p-3 space-y-3",
										"data-testid": "answer-details",
										children: [!I && /* @__PURE__ */ p(d, { children: [/* @__PURE__ */ p("div", {
											className: "grid gap-2 sm:grid-cols-[minmax(0,1fr)_8rem] items-end",
											children: [/* @__PURE__ */ p("div", {
												className: "flex flex-col gap-1.5 min-w-0",
												children: [
													/* @__PURE__ */ f("span", {
														className: "text-[13px] font-semibold text-sq-secondary",
														children: "Списує зі складу"
													}),
													/* @__PURE__ */ f(le, {
														options: l,
														value: e.componentId,
														onChange: (t) => Z(O(w, e.key, {
															componentId: t,
															componentQty: t == null ? "" : e.componentQty || "1"
														})),
														testId: "answer-component"
													}),
													r && /* @__PURE__ */ f(P, { part: r })
												]
											}), e.componentId != null && /* @__PURE__ */ p("label", {
												className: "flex flex-col gap-1.5",
												children: [/* @__PURE__ */ p("span", {
													className: "text-[13px] font-semibold text-sq-secondary",
													children: ["Скільки", r ? `, ${r.unit}` : ""]
												}), /* @__PURE__ */ f("input", {
													className: "sq-input !bg-sq-surface tabular-nums text-right",
													inputMode: "numeric",
													value: e.componentQty,
													onChange: (t) => Z(O(w, e.key, { componentQty: t.target.value.replace(/\D/g, "") })),
													"data-testid": "answer-component-qty"
												})]
											})]
										}), /* @__PURE__ */ f("p", {
											className: "text-[13px] text-sq-muted leading-relaxed",
											children: "«Вівсяне» списує вівсяне молоко, а не звичайне — так склад сходиться з тим, що налили."
										})] }), /* @__PURE__ */ p("div", {
											className: "flex flex-wrap items-center justify-between gap-3",
											children: [/* @__PURE__ */ p("label", {
												className: "inline-flex items-center gap-2 min-h-9 text-[15px] text-sq-text cursor-pointer",
												children: [/* @__PURE__ */ f("input", {
													type: "checkbox",
													className: "w-4 h-4 shrink-0 accent-[rgb(var(--sq-blue-rgb))]",
													checked: !e.isActive,
													onChange: (t) => Z(O(w, e.key, {
														isActive: !t.target.checked,
														...t.target.checked ? { isDefault: !1 } : {}
													})),
													"data-testid": "answer-hidden"
												}), "Тимчасово не показувати на касі"]
											}), /* @__PURE__ */ p("button", {
												type: "button",
												className: "min-h-9 px-2 rounded-lg inline-flex items-center gap-1.5 text-[15px] font-semibold text-red-600 hover:bg-red-50",
												onClick: () => {
													Z(function(e, t) {
														return {
															...e,
															answers: x(e.answers.filter((e) => e.key !== t))
														};
													}(w, e.key)), F(null);
												},
												"data-testid": "answer-remove",
												children: [/* @__PURE__ */ f(a, { size: 18 }), "Видалити відповідь"]
											})]
										})]
									})]
								}, e.key);
							})
						}),
						an && /* @__PURE__ */ f("p", {
							className: "text-[13px] text-amber-700",
							role: "status",
							"data-testid": "modifier-group-hint",
							children: an
						})
					]
				}),
				/* @__PURE__ */ p("section", {
					className: "space-y-2",
					"data-testid": "modifier-sizes",
					children: [/* @__PURE__ */ p("label", {
						className: "inline-flex items-center gap-2 min-h-9 text-[15px] text-sq-text cursor-pointer",
						children: [
							/* @__PURE__ */ f("input", {
								type: "checkbox",
								className: oe,
								checked: ln,
								onChange: (e) => {
									un(e.target.checked), e.target.checked || Z(w.sizeColumns.reduce((e, t) => j(e, t), w));
								},
								"data-testid": "modifier-sizes-toggle"
							}),
							"Доплата залежить від розміру",
							/* @__PURE__ */ f("span", {
								className: "text-[13px] text-sq-muted",
								children: "— бортик дорожчий на великій піці"
							})
						]
					}), ln && /* @__PURE__ */ p("div", {
						className: "space-y-2",
						children: [/* @__PURE__ */ p("div", {
							className: "flex flex-wrap items-center gap-2",
							children: [
								[...K, ...w.sizeColumns.filter((e) => !tr.has(C(e)))].map((e) => {
									let t = w.sizeColumns.some((t) => C(t) === C(e)), n = K.length > 0 && !tr.has(C(e));
									return /* @__PURE__ */ p("button", {
										type: "button",
										"aria-pressed": t,
										title: n ? "Жоден товар цього питання не має такого розміру" : void 0,
										onClick: () => Z(t ? j(w, w.sizeColumns.find((t) => C(t) === C(e)) ?? e) : A(w, e)),
										className: `min-h-9 px-3 rounded-[10px] text-[15px] ${t ? "bg-sq-blue/[0.08] ring-2 ring-inset ring-sq-blue text-sq-blue font-semibold" : "bg-sq-surface ring-1 ring-inset ring-sq-divider text-sq-text font-medium hover:bg-sq-sidebar"}`,
										"data-testid": `modifier-size-chip-${e}`,
										children: [e, n && /* @__PURE__ */ f("span", {
											className: "ml-1.5 text-[13px] font-normal text-amber-700",
											children: "немає в товарах"
										})]
									}, e);
								}),
								/* @__PURE__ */ f("input", {
									className: "sq-input !w-36",
									placeholder: "Свій розмір",
									"aria-label": "Свій розмір",
									value: U,
									onChange: (e) => W(e.target.value),
									onKeyDown: (e) => {
										e.key === "Enter" && (e.preventDefault(), Z(A(w, U)), W(""));
									},
									"data-testid": "modifier-size-custom"
								}),
								/* @__PURE__ */ f("button", {
									type: "button",
									className: "min-h-9 px-2 text-[15px] font-semibold text-sq-blue disabled:opacity-40",
									disabled: U.trim() === "",
									onClick: () => {
										Z(A(w, U)), W("");
									},
									children: "Додати"
								})
							]
						}), /* @__PURE__ */ p("p", {
							className: "text-[13px] text-sq-muted leading-relaxed",
							children: ["Оберіть розміри — біля кожної відповіді зʼявиться поле для них. Порожнє поле розміру означає звичайну доплату.", K.length === 0 && " Розміри підставляться самі, щойно питання буде додано до товарів із варіантами."]
						})]
					})]
				}),
				/* @__PURE__ */ p("section", {
					className: "rounded-xl bg-sq-sidebar p-3.5 space-y-2.5",
					"data-testid": "modifier-preview",
					children: [
						/* @__PURE__ */ f("p", {
							className: s,
							children: "Так побачить касир"
						}),
						/* @__PURE__ */ p("p", {
							className: "text-[15px] font-semibold text-sq-heading",
							children: [
								w.name.trim() || "Питання",
								" ",
								/* @__PURE__ */ f("span", {
									className: "text-[13px] font-normal text-sq-muted",
									children: it(J)
								}),
								!w.isActive && /* @__PURE__ */ f("span", {
									className: "h-[22px] px-2 rounded-md text-xs font-medium inline-flex items-center whitespace-nowrap ml-2 ring-1 ring-inset ring-sq-divider text-sq-secondary",
									children: "вимкнено"
								})
							]
						}),
						/* @__PURE__ */ p("div", {
							className: "flex flex-wrap gap-2",
							children: [$.map((e) => {
								let t = ue(c(e.delta));
								return /* @__PURE__ */ p("span", {
									className: `inline-flex items-center gap-1.5 min-h-10 px-3.5 rounded-[10px] text-[15px] ${e.isDefault ? "bg-sq-blue text-white font-semibold" : "bg-sq-surface ring-1 ring-inset ring-sq-divider text-sq-text font-medium"}`,
									children: [e.name.trim(), t && /* @__PURE__ */ f("span", {
										className: e.isDefault ? "text-white/85 font-normal" : "text-sq-secondary font-normal",
										children: t
									})]
								}, e.key);
							}), $.length === 0 && /* @__PURE__ */ f("span", {
								className: "text-[15px] text-sq-muted",
								children: "Без відповідей каса питання не покаже"
							})]
						})
					]
				})
			]
		})
	});
}
function P({ part: e }) {
	return /* @__PURE__ */ p(r, {
		to: l(e.product_id),
		title: `Відкрити картку: ${e.caption}`,
		className: "group self-start inline-flex items-center gap-0.5 text-[13px] text-sq-secondary hover:text-sq-blue",
		"data-testid": "answer-component-card",
		children: [/* @__PURE__ */ f("span", {
			className: "group-hover:underline",
			children: "картка складника"
		}), /* @__PURE__ */ f(o, {
			size: 14,
			className: "shrink-0"
		})]
	});
}
export { h as a, m as i, st as n, g as o, D as r, N as t };
