import { useCallback as e, useEffect as t, useMemo as n, useRef as r, useState as i } from "react";
import { createPortal as a } from "react-dom";
import { Link as o } from "react-router-dom";
import { api as s, useVertical as c } from "@pos/platform";
import { C as l, T as u, _ as d, b as f, c as ee, k as te, t as ne } from "./Page-B1f_23x0.js";
import { t as p } from "./ConfirmSheet-ZNySQYJR.js";
import { a as m, o as h, s as g } from "./formStyles-D6WRE0RY.js";
import { n as _, t as v } from "./menuOnly-BqoABokY.js";
import { S as y, _ as re, c as b, d as x, f as S, g as C, m as ie, n as w, o as ae, p as T, s as oe, t as se, u as ce, y as E } from "./ingredientOptions-CV_EXNJt.js";
import { a as D, i as O, n as k, o as A, r as j, t as M } from "./ModifierGroupDialog-8bHyjBRl.js";
import { Fragment as N, jsx as P, jsxs as F } from "react/jsx-runtime";
// src/modules/products/components/GroupProductsDialog.tsx
function I({ group: e, groups: t, products: r, flatTags: a, dish: o, onSaved: s, onClose: c }) {
	let l = n(() => new Set(e.product_ids ?? []), [e]), [u, d] = i(() => new Set(l)), [f, ne] = i(""), [p, m] = i("all"), [v, x] = i(!1), [C, w] = i(null), ae = ie(o), T = n(() => r.filter((e) => e.is_active && (e.sellable !== !1 || l.has(e.id))).sort((e, t) => e.name.localeCompare(t.name, "uk")), [r, l]), oe = n(() => new Map(t.map((e) => [e.id, e.name])), [t]), se = n(() => {
		let e = /* @__PURE__ */ new Map();
		for (let t of T) for (let n of t.tag_ids) e.set(n, (e.get(n) ?? 0) + 1);
		return a.filter((t) => e.has(t.id)).map((t) => ({
			tag: t,
			count: e.get(t.id) ?? 0
		}));
	}, [T, a]), ce = re(f), E = T.filter((e) => p === "picked" && !u.has(e.id) || typeof p == "number" && !e.tag_ids.includes(p) ? !1 : S(e.name, ce)), D = E.filter((e) => u.has(e.id)).length, O = E.length > 0 && D === E.length, k = [...u].filter((e) => !l.has(e)).length, j = [...l].filter((e) => !u.has(e)).length, M = k > 0 || j > 0;
	function I(e) {
		d((t) => {
			let n = new Set(t);
			for (let t of E) e ? n.add(t.id) : n.delete(t.id);
			return n;
		});
	}
	async function L() {
		if (!v && M) {
			x(!0), w(null);
			try {
				let t = await A(e.id, [...u]);
				s(t.group, {
					added: t.added,
					removed: t.removed
				});
			} catch (e) {
				w(y(e, "Не вдалося зберегти")), x(!1);
			}
		}
	}
	let R = (e, t, n, r) => {
		let i = p === e;
		return /* @__PURE__ */ F("button", {
			type: "button",
			"aria-pressed": i,
			onClick: () => m(e),
			"data-testid": `group-products-scope-${String(e)}`,
			className: `shrink-0 inline-flex items-center gap-1.5 min-h-9 px-3 rounded-full text-[14px] whitespace-nowrap ${i ? "bg-sq-blue text-white font-semibold" : "bg-sq-surface ring-1 ring-inset ring-sq-divider text-sq-text font-medium hover:bg-sq-sidebar"}`,
			children: [
				r !== void 0 && !i && /* @__PURE__ */ P(_, { color: r }),
				t,
				/* @__PURE__ */ P("span", {
					className: `tabular-nums text-[13px] font-normal ${i ? "text-white/80" : "text-sq-muted"}`,
					children: n
				})
			]
		}, String(e));
	};
	return /* @__PURE__ */ P(g, {
		title: `Хто питає «${e.name}»`,
		description: `Позначте ${o ? "страви" : "товари"}, для яких каса ставитиме це питання. Оберіть мітку — і додайте всю категорію одразу.`,
		size: "lg",
		onClose: c,
		onSubmit: (e) => {
			e.preventDefault(), L();
		},
		testId: "group-products-dialog",
		footer: /* @__PURE__ */ F(N, { children: [
			/* @__PURE__ */ P("span", {
				className: "mr-auto text-[15px] text-sq-secondary",
				"data-testid": "group-products-summary",
				children: M ? [k > 0 ? `додати до ${k}` : "", j > 0 ? `прибрати з ${j}` : ""].filter(Boolean).join(", ") : `Питають: ${b(u.size, ae)}`
			}),
			/* @__PURE__ */ P("button", {
				type: "button",
				className: "sq-btn-quiet",
				onClick: c,
				children: "Скасувати"
			}),
			/* @__PURE__ */ P("button", {
				type: "submit",
				className: "pos-btn-primary min-h-11 px-6 rounded-sq text-[15px] disabled:opacity-50",
				disabled: !M || v,
				"data-testid": "group-products-save",
				children: v ? "Збереження…" : "Зберегти"
			})
		] }),
		children: /* @__PURE__ */ F("div", {
			className: "space-y-3 pb-3",
			children: [
				C && /* @__PURE__ */ P("div", {
					className: "rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm",
					role: "alert",
					children: C
				}),
				/* @__PURE__ */ F("div", {
					className: "relative",
					children: [/* @__PURE__ */ P(te, {
						size: 18,
						className: "absolute left-3 top-1/2 -translate-y-1/2 text-sq-muted pointer-events-none"
					}), /* @__PURE__ */ P("input", {
						className: "sq-input !pl-9",
						placeholder: `Назва ${o ? "страви" : "товару"}…`,
						"aria-label": "Пошук",
						value: f,
						onChange: (e) => ne(e.target.value),
						"data-testid": "group-products-search"
					})]
				}),
				/* @__PURE__ */ F("div", {
					className: "flex gap-2 overflow-x-auto pb-1 -mx-1 px-1",
					children: [
						R("all", "Усі", T.length),
						R("picked", "Обрані", u.size),
						se.map(({ tag: e, count: t }) => R(e.id, h(a, e), t, e.color))
					]
				}),
				/* @__PURE__ */ F("div", {
					className: "flex items-center justify-between gap-3 min-h-9",
					children: [/* @__PURE__ */ F("span", {
						className: "text-[13px] text-sq-muted",
						children: [
							"Показано ",
							E.length,
							", з них обрано ",
							D
						]
					}), E.length > 0 && /* @__PURE__ */ P("button", {
						type: "button",
						className: "min-h-9 px-2 rounded-lg text-[15px] font-semibold text-sq-blue hover:bg-sq-sidebar",
						onClick: () => I(!O),
						"data-testid": "group-products-toggle-shown",
						children: O ? "Зняти всі показані" : `Обрати всі показані (${E.length})`
					})]
				}),
				/* @__PURE__ */ F("ul", {
					className: "rounded-xl ring-1 ring-inset ring-sq-divider divide-y divide-sq-divider overflow-hidden",
					children: [E.map((t) => {
						let n = u.has(t.id), r = (t.modifier_group_ids ?? []).filter((t) => t !== e.id).map((e) => oe.get(e)).filter((e) => !!e);
						return /* @__PURE__ */ P("li", { children: /* @__PURE__ */ F("button", {
							type: "button",
							role: "checkbox",
							"aria-checked": n,
							onClick: () => function(e) {
								d((t) => {
									let n = new Set(t);
									return n.has(e) ? n.delete(e) : n.add(e), n;
								});
							}(t.id),
							"data-testid": `group-products-row-${t.id}`,
							className: `w-full text-left flex items-center gap-3 px-3 min-h-12 py-1.5 ${n ? "bg-sq-blue/[0.06]" : "hover:bg-sq-sidebar"}`,
							children: [/* @__PURE__ */ P("span", {
								className: `w-5 h-5 shrink-0 rounded-md grid place-items-center ${n ? "bg-sq-blue text-white" : "ring-1 ring-inset ring-sq-divider bg-sq-surface"}`,
								"aria-hidden": !0,
								children: n && /* @__PURE__ */ P(ee, { size: 14 })
							}), /* @__PURE__ */ F("span", {
								className: "min-w-0 flex-1",
								children: [/* @__PURE__ */ P("span", {
									className: "block text-[15px] text-sq-text truncate",
									children: t.name
								}), r.length > 0 && /* @__PURE__ */ F("span", {
									className: "block text-[13px] text-sq-muted truncate",
									children: ["уже питає: ", r.join(" · ")]
								})]
							})]
						}) }, t.id);
					}), E.length === 0 && /* @__PURE__ */ P("li", {
						className: "px-3 py-6 text-center text-[15px] text-sq-secondary",
						children: "Нічого не знайдено."
					})]
				})
			]
		})
	});
}
// src/modules/products/pages/ModifiersPage.tsx
var L = {
	unused: "Ніде не питають",
	no_answers: "Без відповідей",
	off: "Вимкнені"
};
function R(e, t) {
	for (let n = 1; n < 100; n += 1) {
		let r = `${e} (копія${n === 1 ? "" : ` ${n}`})`.slice(0, 80);
		if (!t.has(r.toLowerCase())) return r;
	}
	return `${e} (копія)`.slice(0, 80);
}
function z() {
	let ee = c(), h = v(), g = w(ee).askDishFacts, _ = ie(g), [S, A] = i(null), [z, le] = i([]), [B, ue] = i([]), [V, H] = i(null), [U, W] = i(null), [G, de] = i(""), [K, et] = i("all"), [q, J] = i(null), [Y, X] = i(null), tt = r(null), nt = n(() => se(z), [z]), rt = n(() => m(B), [B]), Z = e(async () => {
		let [e, t, n] = await Promise.all([
			s.listModifierGroups(),
			s.getProducts(),
			s.getTags().catch(() => [])
		]);
		A(e), le(t), ue(n);
	}, []);
	t(() => {
		Z().catch(() => {
			A([]), H("Не вдалося завантажити");
		});
	}, [Z]), t(() => {
		if (Y == null) return;
		let e = (e) => {
			tt.current?.contains(e.target) || X(null);
		};
		return document.addEventListener("mousedown", e), () => document.removeEventListener("mousedown", e);
	}, [Y]);
	function Q(e) {
		A((t) => {
			let n = t ?? [];
			return n.some((t) => t.id === e.id) ? n.map((t) => t.id === e.id ? e : t) : [...n, e];
		});
	}
	async function it(e) {
		X(null), H(null);
		try {
			Q(await D(e.id, !e.is_active));
		} catch (e) {
			H(y(e, "Не вдалося змінити"));
		}
	}
	async function at(e) {
		X(null), H(null);
		try {
			let t = j(k(e), { writeOffs: !h }), n = new Set((S ?? []).map((e) => e.name.toLowerCase())), r = await O(null, {
				...t,
				name: R(e.name, n),
				modifiers: t.modifiers.map(({ id: e, ...t }) => t)
			});
			Q(r), J({
				kind: "edit",
				group: r
			});
		} catch (e) {
			H(y(e, "Не вдалося дублювати"));
		}
	}
	async function ot(e) {
		J(null), H(null);
		try {
			await s.deleteModifierGroup(e.id), A((t) => (t ?? []).filter((t) => t.id !== e.id)), Z().catch(() => void 0);
		} catch (e) {
			H(y(e, "Не вдалося видалити"));
		}
	}
	let $ = n(() => [...S ?? []].sort((e, t) => e.name.localeCompare(t.name, "uk")), [S]), st = n(() => {
		let e = {
			unused: 0,
			no_answers: 0,
			off: 0
		};
		for (let t of $) for (let n of x(t)) e[n] += 1;
		return e;
	}, [$]), ct = re(G), lt = $.filter((e) => ce(e, ct) && (K === "all" || x(e).includes(K))), ut = (e, t, n) => {
		let r = K === e;
		return /* @__PURE__ */ F("button", {
			type: "button",
			"aria-pressed": r,
			onClick: () => et(e),
			"data-testid": `modifiers-filter-${e}`,
			className: `inline-flex items-center gap-1.5 min-h-9 px-3 rounded-full text-[14px] whitespace-nowrap ${r ? "bg-sq-blue text-white font-semibold" : "bg-sq-surface ring-1 ring-inset ring-sq-divider text-sq-text font-medium hover:bg-sq-sidebar"}`,
			children: [t, /* @__PURE__ */ P("span", {
				className: `tabular-nums text-[13px] font-normal ${r ? "text-white/80" : "text-sq-muted"}`,
				children: n
			})]
		}, e);
	};
	return /* @__PURE__ */ F("div", {
		className: "animate-fade-up text-sq-text max-w-5xl",
		children: [
			/* @__PURE__ */ P(ne, {
				glyph: d,
				title: "Модифікатори",
				subtitle: /* @__PURE__ */ F(N, { children: [
					"Питання, які каса ставить про ",
					g ? "страву" : "товар",
					", — «Молоко?», «Соус?» — і відповіді з доплатами. Одне питання служить багатьом ",
					g ? "стравам" : "товарам",
					": змініть ціну відповіді тут — і вона зміниться всюди, де його питають."
				] }),
				actions: /* @__PURE__ */ F("button", {
					type: "button",
					className: "pos-btn-primary min-h-11 px-4 rounded-sq text-[15px] gap-1.5",
					onClick: () => J({ kind: "create" }),
					"data-testid": "modifiers-new",
					children: [/* @__PURE__ */ P(u, { size: 20 }), "Новий модифікатор"]
				})
			}),
			/* @__PURE__ */ F("div", {
				className: "space-y-4",
				children: [
					V && /* @__PURE__ */ P("div", {
						className: "rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm",
						role: "alert",
						"data-testid": "modifiers-error",
						children: V
					}),
					U && /* @__PURE__ */ P("div", {
						className: "rounded-sq bg-emerald-50 text-emerald-800 px-4 py-3 text-sm",
						role: "status",
						"data-testid": "modifiers-flash",
						children: U
					}),
					S === null && /* @__PURE__ */ P("p", {
						className: "text-[15px] text-sq-muted",
						children: "Завантаження…"
					}),
					S !== null && $.length === 0 && /* @__PURE__ */ F("div", {
						className: "rounded-card bg-sq-surface shadow-card p-6 sm:p-8 space-y-5",
						"data-testid": "modifiers-empty",
						children: [
							/* @__PURE__ */ F("div", {
								className: "flex items-center gap-3",
								children: [/* @__PURE__ */ P(d, { size: 40 }), /* @__PURE__ */ P("p", {
									className: "text-[19px] font-bold text-sq-heading",
									children: "Як це працює"
								})]
							}),
							/* @__PURE__ */ F("ol", {
								className: "space-y-3 text-[15px] text-sq-text leading-relaxed",
								children: [
									/* @__PURE__ */ F("li", { children: [/* @__PURE__ */ P("span", {
										className: "font-semibold",
										children: "1. Питання й відповіді."
									}), " «Молоко: звичайне, вівсяне +15 ₴, кокосове +20 ₴». Є готові заготовки — молоко, сироп, просмаження, гарнір, соус."] }),
									/* @__PURE__ */ F("li", { children: [
										/* @__PURE__ */ P("span", {
											className: "font-semibold",
											children: "2. Кому його ставити."
										}),
										" Одразу всій категорії — кнопкою «",
										g ? "Страви" : "Товари",
										"…» — або по одній, у",
										" ",
										/* @__PURE__ */ F(o, {
											to: "/admin/products",
											className: "sq-link",
											children: ["картці ", g ? "страви" : "товару"]
										}),
										"."
									] }),
									/* @__PURE__ */ F("li", { children: [/* @__PURE__ */ P("span", {
										className: "font-semibold",
										children: "3. На касі."
									}), " Касир торкається позиції — каса питає, додає доплату до ціни, а відповідь списує свій інгредієнт: «вівсяне» — вівсяне молоко, не звичайне."] })
								]
							}),
							/* @__PURE__ */ F("button", {
								type: "button",
								className: "pos-btn-primary min-h-11 px-5 rounded-sq text-[15px] gap-1.5",
								onClick: () => J({ kind: "create" }),
								"data-testid": "modifiers-first",
								children: [/* @__PURE__ */ P(u, { size: 20 }), "Створити перший модифікатор"]
							})
						]
					}),
					$.length > 0 && /* @__PURE__ */ F(N, { children: [
						/* @__PURE__ */ F("div", {
							className: "flex flex-wrap items-center gap-3",
							children: [/* @__PURE__ */ F("div", {
								className: "relative flex-1 min-w-[14rem] max-w-md",
								children: [/* @__PURE__ */ P(te, {
									size: 18,
									className: "absolute left-3 top-1/2 -translate-y-1/2 text-sq-muted pointer-events-none"
								}), /* @__PURE__ */ P("input", {
									className: "sq-input !pl-9",
									placeholder: "Пошук: питання або відповідь…",
									"aria-label": "Пошук",
									value: G,
									onChange: (e) => de(e.target.value),
									"data-testid": "modifiers-search"
								})]
							}), /* @__PURE__ */ F("div", {
								className: "flex flex-wrap gap-2",
								children: [ut("all", "Усі", $.length), Object.keys(L).filter((e) => st[e] > 0 || K === e).map((e) => ut(e, L[e], st[e]))]
							})]
						}),
						/* @__PURE__ */ P("ul", {
							className: "space-y-3",
							children: lt.map((e) => {
								let t = C(e, z), n = x(e), r = oe(e, 6);
								return /* @__PURE__ */ P("li", {
									className: `rounded-card bg-sq-surface shadow-card p-4 sm:p-5 ${e.is_active ? "" : "opacity-75"}`,
									"data-testid": `group-card-${e.id}`,
									children: /* @__PURE__ */ F("div", {
										className: "flex flex-wrap items-start gap-x-3 gap-y-2",
										children: [/* @__PURE__ */ F("div", {
											className: "min-w-0 flex-1 basis-64",
											children: [
												/* @__PURE__ */ F("div", {
													className: "flex flex-wrap items-baseline gap-x-2.5 gap-y-1",
													children: [
														/* @__PURE__ */ P("h3", {
															className: "text-[17px] font-bold text-sq-heading",
															children: e.name
														}),
														/* @__PURE__ */ P("span", {
															className: "text-[13px] text-sq-muted",
															children: E(e)
														}),
														n.map((e) => /* @__PURE__ */ P("span", {
															className: `h-[22px] px-2 rounded-md text-xs font-medium inline-flex items-center whitespace-nowrap self-center ${e === "off" ? "ring-1 ring-inset ring-sq-divider text-sq-secondary" : "bg-amber-50 text-amber-800"}`,
															"data-testid": `group-problem-${e}`,
															children: ae[e]
														}, e))
													]
												}),
												/* @__PURE__ */ P("p", {
													className: "mt-1 text-[15px] text-sq-secondary leading-snug",
													"data-testid": "group-answers",
													children: r || "Додайте відповіді — без них каса питання не покаже."
												}),
												/* @__PURE__ */ P("button", {
													type: "button",
													className: "mt-1.5 text-left text-[14px] text-sq-blue font-medium hover:underline",
													onClick: () => J({
														kind: "products",
														group: e
													}),
													"data-testid": `group-usage-${e.id}`,
													children: t.length === 0 ? `Додати до ${g ? "страв" : "товарів"}…` : `${b(t.length, _)}: ${T(t.map((e) => e.name), 4)}`
												})
											]
										}), /* @__PURE__ */ F("div", {
											className: "flex items-center gap-1.5 ml-auto",
											children: [
												/* @__PURE__ */ F("button", {
													type: "button",
													className: "sq-btn-quiet",
													onClick: () => J({
														kind: "edit",
														group: e
													}),
													"data-testid": `group-edit-${e.id}`,
													children: [/* @__PURE__ */ P(l, { size: 18 }), "Змінити"]
												}),
												/* @__PURE__ */ F("button", {
													type: "button",
													className: "sq-btn-quiet",
													onClick: () => J({
														kind: "products",
														group: e
													}),
													"data-testid": `group-products-${e.id}`,
													children: [g ? "Страви" : "Товари", "…"]
												}),
												/* @__PURE__ */ F("div", {
													className: "relative",
													ref: Y === e.id ? tt : void 0,
													children: [/* @__PURE__ */ P("button", {
														type: "button",
														className: "w-11 h-11 grid place-items-center rounded-sq text-sq-secondary hover:bg-sq-sidebar",
														"aria-label": `Ще дії: ${e.name}`,
														"aria-expanded": Y === e.id,
														onClick: () => X(Y === e.id ? null : e.id),
														"data-testid": `group-more-${e.id}`,
														children: /* @__PURE__ */ P(f, { size: 20 })
													}), Y === e.id && /* @__PURE__ */ F("div", {
														role: "menu",
														className: "absolute right-0 top-full mt-1 z-20 w-56 rounded-xl bg-white shadow-[0_12px_32px_rgba(0,20,60,.2)] ring-1 ring-sq-divider p-1.5",
														children: [
															!(h && e.modifiers.some((e) => e.component_variant_id != null)) && /* @__PURE__ */ P("button", {
																type: "button",
																role: "menuitem",
																className: "w-full min-h-10 px-3 rounded-lg text-left text-[15px] text-sq-text hover:bg-sq-sidebar",
																onClick: () => void at(e),
																"data-testid": `group-duplicate-${e.id}`,
																children: "Дублювати"
															}),
															/* @__PURE__ */ P("button", {
																type: "button",
																role: "menuitem",
																className: "w-full min-h-10 px-3 rounded-lg text-left text-[15px] text-sq-text hover:bg-sq-sidebar",
																onClick: () => void it(e),
																"data-testid": `group-active-${e.id}`,
																children: e.is_active ? "Вимкнути — каса не питатиме" : "Увімкнути"
															}),
															/* @__PURE__ */ P("button", {
																type: "button",
																role: "menuitem",
																className: "w-full min-h-10 px-3 rounded-lg text-left text-[15px] text-red-600 hover:bg-red-50",
																onClick: () => {
																	X(null), J({
																		kind: "delete",
																		group: e
																	});
																},
																"data-testid": `group-delete-${e.id}`,
																children: "Видалити"
															})
														]
													})]
												})
											]
										})]
									})
								}, e.id);
							})
						}),
						lt.length === 0 && /* @__PURE__ */ F("p", {
							className: "py-8 text-center text-[15px] text-sq-secondary",
							"data-testid": "modifiers-none-found",
							children: [
								"Нічого не знайдено.",
								" ",
								/* @__PURE__ */ P("button", {
									type: "button",
									className: "sq-link",
									onClick: () => {
										de(""), et("all");
									},
									children: "Показати всі"
								})
							]
						})
					] })
				]
			}),
			q?.kind === "create" && /* @__PURE__ */ P(M, {
				group: null,
				options: nt,
				dish: g,
				onSaved: (e) => {
					Q(e), W(null), J({
						kind: "products",
						group: e
					});
				},
				onClose: () => J(null)
			}),
			q?.kind === "edit" && /* @__PURE__ */ P(M, {
				group: q.group,
				options: nt,
				dish: g,
				others: (() => {
					let e = C(q.group, z);
					return {
						count: e.length,
						names: e.map((e) => e.name)
					};
				})(),
				onSaved: (e) => {
					Q(e), J(null);
				},
				onClose: () => J(null)
			}),
			q?.kind === "products" && /* @__PURE__ */ P(I, {
				group: q.group,
				groups: S ?? [],
				products: z,
				flatTags: rt,
				dish: g,
				onSaved: (e, t) => {
					Q(e), J(null), W([
						`«${e.name}»:`,
						t.added > 0 ? `додано до ${b(t.added, _)}` : "",
						t.added > 0 && t.removed > 0 ? "і" : "",
						t.removed > 0 ? `прибрано з ${b(t.removed, _)}` : ""
					].filter(Boolean).join(" ")), Z().catch(() => void 0);
				},
				onClose: () => J(null)
			}),
			q?.kind === "delete" && a(/* @__PURE__ */ P(p, {
				title: `Видалити «${q.group.name}»?`,
				message: (() => {
					let e = (q.group.product_ids ?? []).length;
					return e > 0 ? `Його перестануть питати ${b(e, _)}. Уже пробиті чеки збережуть свої відповіді.` : "Уже пробиті чеки збережуть свої відповіді.";
				})(),
				confirmLabel: "Видалити",
				tone: "danger",
				onConfirm: () => void ot(q.group),
				onCancel: () => J(null)
			}), document.body)
		]
	});
}
export { z as ModifiersPage };
