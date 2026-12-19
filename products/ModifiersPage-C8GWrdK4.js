import { useCallback as e, useEffect as t, useMemo as n, useRef as r, useState as i } from "react";
import { createPortal as a } from "react-dom";
import { Link as o } from "react-router-dom";
import { api as s, useVertical as c } from "@pos/platform";
import { C as l, T as u, _ as d, b as f, c as ee, k as te, t as p } from "./Page-B1f_23x0.js";
import { t as m } from "./ConfirmSheet-ZNySQYJR.js";
import { a as ne, o as h, s as g } from "./formStyles-D6WRE0RY.js";
import { n as _, t as v } from "./menuOnly-BqoABokY.js";
import { S as y, _ as re, c as b, d as x, f as S, g as C, m as ie, n as w, o as T, p as E, s as D, t as ae, u as O, y as k } from "./ingredientOptions-TPpkaEgu.js";
import { a as A, i as j, n as M, o as N, r as P, t as F } from "./ModifierGroupDialog-C4Pne-P8.js";
import { Fragment as I, jsx as L, jsxs as R } from "react/jsx-runtime";
// src/modules/products/components/GroupProductsDialog.tsx
function oe({ group: e, groups: t, products: r, flatTags: a, dish: o, onSaved: s, onClose: c }) {
	let l = n(() => new Set(e.product_ids ?? []), [e]), [u, d] = i(() => new Set(l)), [f, p] = i(""), [m, ne] = i("all"), [v, x] = i(!1), [C, w] = i(null), T = ie(o), E = n(() => r.filter((e) => e.is_active && (e.sellable !== !1 || l.has(e.id))).sort((e, t) => e.name.localeCompare(t.name, "uk")), [r, l]), D = n(() => new Map(t.map((e) => [e.id, e.name])), [t]), ae = n(() => {
		let e = /* @__PURE__ */ new Map();
		for (let t of E) for (let n of t.tag_ids) e.set(n, (e.get(n) ?? 0) + 1);
		return a.filter((t) => e.has(t.id)).map((t) => ({
			tag: t,
			count: e.get(t.id) ?? 0
		}));
	}, [E, a]), O = re(f), k = E.filter((e) => m === "picked" && !u.has(e.id) || typeof m == "number" && !e.tag_ids.includes(m) ? !1 : S(e.name, O)), A = k.filter((e) => u.has(e.id)).length, j = k.length > 0 && A === k.length, M = [...u].filter((e) => !l.has(e)).length, P = [...l].filter((e) => !u.has(e)).length, F = M > 0 || P > 0;
	function oe(e) {
		d((t) => {
			let n = new Set(t);
			return n.has(e) ? n.delete(e) : n.add(e), n;
		});
	}
	function z(e) {
		d((t) => {
			let n = new Set(t);
			for (let t of k) e ? n.add(t.id) : n.delete(t.id);
			return n;
		});
	}
	async function se() {
		if (!v && F) {
			x(!0), w(null);
			try {
				let t = await N(e.id, [...u]);
				s(t.group, {
					added: t.added,
					removed: t.removed
				});
			} catch (e) {
				w(y(e, "Не вдалося зберегти")), x(!1);
			}
		}
	}
	let B = (e, t, n, r) => {
		let i = m === e;
		return /* @__PURE__ */ R("button", {
			type: "button",
			"aria-pressed": i,
			onClick: () => ne(e),
			"data-testid": `group-products-scope-${String(e)}`,
			className: `shrink-0 inline-flex items-center gap-1.5 min-h-9 px-3 rounded-full text-[14px] whitespace-nowrap ${i ? "bg-sq-blue text-white font-semibold" : "bg-sq-surface ring-1 ring-inset ring-sq-divider text-sq-text font-medium hover:bg-sq-sidebar"}`,
			children: [
				r !== void 0 && !i && /* @__PURE__ */ L(_, { color: r }),
				t,
				/* @__PURE__ */ L("span", {
					className: `tabular-nums text-[13px] font-normal ${i ? "text-white/80" : "text-sq-muted"}`,
					children: n
				})
			]
		}, String(e));
	};
	return /* @__PURE__ */ L(g, {
		title: `Хто питає «${e.name}»`,
		description: `Позначте ${o ? "страви" : "товари"}, для яких каса ставитиме це питання. Оберіть мітку — і додайте всю категорію одразу.`,
		size: "lg",
		onClose: c,
		onSubmit: (e) => {
			e.preventDefault(), se();
		},
		testId: "group-products-dialog",
		footer: /* @__PURE__ */ R(I, { children: [
			/* @__PURE__ */ L("span", {
				className: "mr-auto text-[15px] text-sq-secondary",
				"data-testid": "group-products-summary",
				children: F ? [M > 0 ? `додати до ${M}` : "", P > 0 ? `прибрати з ${P}` : ""].filter(Boolean).join(", ") : `Питають: ${b(u.size, T)}`
			}),
			/* @__PURE__ */ L("button", {
				type: "button",
				className: "sq-btn-quiet",
				onClick: c,
				children: "Скасувати"
			}),
			/* @__PURE__ */ L("button", {
				type: "submit",
				className: "pos-btn-primary min-h-11 px-6 rounded-sq text-[15px] disabled:opacity-50",
				disabled: !F || v,
				"data-testid": "group-products-save",
				children: v ? "Збереження…" : "Зберегти"
			})
		] }),
		children: /* @__PURE__ */ R("div", {
			className: "space-y-3 pb-3",
			children: [
				C && /* @__PURE__ */ L("div", {
					className: "rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm",
					role: "alert",
					children: C
				}),
				/* @__PURE__ */ R("div", {
					className: "relative",
					children: [/* @__PURE__ */ L(te, {
						size: 18,
						className: "absolute left-3 top-1/2 -translate-y-1/2 text-sq-muted pointer-events-none"
					}), /* @__PURE__ */ L("input", {
						className: "sq-input !pl-9",
						placeholder: `Назва ${o ? "страви" : "товару"}…`,
						"aria-label": "Пошук",
						value: f,
						onChange: (e) => p(e.target.value),
						"data-testid": "group-products-search"
					})]
				}),
				/* @__PURE__ */ R("div", {
					className: "flex gap-2 overflow-x-auto pb-1 -mx-1 px-1",
					children: [
						B("all", "Усі", E.length),
						B("picked", "Обрані", u.size),
						ae.map(({ tag: e, count: t }) => B(e.id, h(a, e), t, e.color))
					]
				}),
				/* @__PURE__ */ R("div", {
					className: "flex items-center justify-between gap-3 min-h-9",
					children: [/* @__PURE__ */ R("span", {
						className: "text-[13px] text-sq-muted",
						children: [
							"Показано ",
							k.length,
							", з них обрано ",
							A
						]
					}), k.length > 0 && /* @__PURE__ */ L("button", {
						type: "button",
						className: "min-h-9 px-2 rounded-lg text-[15px] font-semibold text-sq-blue hover:bg-sq-sidebar",
						onClick: () => z(!j),
						"data-testid": "group-products-toggle-shown",
						children: j ? "Зняти всі показані" : `Обрати всі показані (${k.length})`
					})]
				}),
				/* @__PURE__ */ R("ul", {
					className: "rounded-xl ring-1 ring-inset ring-sq-divider divide-y divide-sq-divider overflow-hidden",
					children: [k.map((t) => {
						let n = u.has(t.id), r = (t.modifier_group_ids ?? []).filter((t) => t !== e.id).map((e) => D.get(e)).filter((e) => !!e);
						return /* @__PURE__ */ L("li", { children: /* @__PURE__ */ R("button", {
							type: "button",
							role: "checkbox",
							"aria-checked": n,
							onClick: () => oe(t.id),
							"data-testid": `group-products-row-${t.id}`,
							className: `w-full text-left flex items-center gap-3 px-3 min-h-12 py-1.5 ${n ? "bg-sq-blue/[0.06]" : "hover:bg-sq-sidebar"}`,
							children: [/* @__PURE__ */ L("span", {
								className: `w-5 h-5 shrink-0 rounded-md grid place-items-center ${n ? "bg-sq-blue text-white" : "ring-1 ring-inset ring-sq-divider bg-sq-surface"}`,
								"aria-hidden": !0,
								children: n && /* @__PURE__ */ L(ee, { size: 14 })
							}), /* @__PURE__ */ R("span", {
								className: "min-w-0 flex-1",
								children: [/* @__PURE__ */ L("span", {
									className: "block text-[15px] text-sq-text truncate",
									children: t.name
								}), r.length > 0 && /* @__PURE__ */ R("span", {
									className: "block text-[13px] text-sq-muted truncate",
									children: ["уже питає: ", r.join(" · ")]
								})]
							})]
						}) }, t.id);
					}), k.length === 0 && /* @__PURE__ */ L("li", {
						className: "px-3 py-6 text-center text-[15px] text-sq-secondary",
						children: "Нічого не знайдено."
					})]
				})
			]
		})
	});
}
// src/modules/products/pages/ModifiersPage.tsx
var z = {
	unused: "Ніде не питають",
	no_answers: "Без відповідей",
	off: "Вимкнені"
};
function se(e, t) {
	for (let n = 1; n < 100; n += 1) {
		let r = `${e} (копія${n === 1 ? "" : ` ${n}`})`.slice(0, 80);
		if (!t.has(r.toLowerCase())) return r;
	}
	return `${e} (копія)`.slice(0, 80);
}
function B() {
	let ee = c(), h = v(), g = w(ee).askDishFacts, _ = ie(g), [S, N] = i(null), [B, ce] = i([]), [V, le] = i([]), [H, U] = i(null), [W, G] = i(null), [ue, de] = i(""), [K, fe] = i("all"), [q, J] = i(null), [Y, X] = i(null), pe = r(null), me = n(() => ae(B), [B]), he = n(() => ne(V), [V]), Z = e(async () => {
		let [e, t, n] = await Promise.all([
			s.listModifierGroups(),
			s.getProducts(),
			s.getTags().catch(() => [])
		]);
		N(e), ce(t), le(n);
	}, []);
	t(() => {
		Z().catch(() => {
			N([]), U("Не вдалося завантажити");
		});
	}, [Z]), t(() => {
		if (Y == null) return;
		let e = (e) => {
			pe.current?.contains(e.target) || X(null);
		};
		return document.addEventListener("mousedown", e), () => document.removeEventListener("mousedown", e);
	}, [Y]);
	function Q(e) {
		N((t) => {
			let n = t ?? [];
			return n.some((t) => t.id === e.id) ? n.map((t) => t.id === e.id ? e : t) : [...n, e];
		});
	}
	async function ge(e) {
		X(null), U(null);
		try {
			Q(await A(e.id, !e.is_active));
		} catch (e) {
			U(y(e, "Не вдалося змінити"));
		}
	}
	async function _e(e) {
		X(null), U(null);
		try {
			let t = P(M(e), { writeOffs: !h }), n = new Set((S ?? []).map((e) => e.name.toLowerCase())), r = await j(null, {
				...t,
				name: se(e.name, n),
				modifiers: t.modifiers.map(({ id: e, ...t }) => t)
			});
			Q(r), J({
				kind: "edit",
				group: r
			});
		} catch (e) {
			U(y(e, "Не вдалося дублювати"));
		}
	}
	async function ve(e) {
		J(null), U(null);
		try {
			await s.deleteModifierGroup(e.id), N((t) => (t ?? []).filter((t) => t.id !== e.id)), Z().catch(() => void 0);
		} catch (e) {
			U(y(e, "Не вдалося видалити"));
		}
	}
	let $ = n(() => [...S ?? []].sort((e, t) => e.name.localeCompare(t.name, "uk")), [S]), ye = n(() => {
		let e = {
			unused: 0,
			no_answers: 0,
			off: 0
		};
		for (let t of $) for (let n of x(t)) e[n] += 1;
		return e;
	}, [$]), be = re(ue), xe = $.filter((e) => O(e, be) && (K === "all" || x(e).includes(K))), Se = (e, t, n) => {
		let r = K === e;
		return /* @__PURE__ */ R("button", {
			type: "button",
			"aria-pressed": r,
			onClick: () => fe(e),
			"data-testid": `modifiers-filter-${e}`,
			className: `inline-flex items-center gap-1.5 min-h-9 px-3 rounded-full text-[14px] whitespace-nowrap ${r ? "bg-sq-blue text-white font-semibold" : "bg-sq-surface ring-1 ring-inset ring-sq-divider text-sq-text font-medium hover:bg-sq-sidebar"}`,
			children: [t, /* @__PURE__ */ L("span", {
				className: `tabular-nums text-[13px] font-normal ${r ? "text-white/80" : "text-sq-muted"}`,
				children: n
			})]
		}, e);
	};
	return /* @__PURE__ */ R("div", {
		className: "animate-fade-up text-sq-text max-w-5xl",
		children: [
			/* @__PURE__ */ L(p, {
				glyph: d,
				title: "Модифікатори",
				subtitle: /* @__PURE__ */ R(I, { children: [
					"Питання, які каса ставить про ",
					g ? "страву" : "товар",
					", — «Молоко?», «Соус?» — і відповіді з доплатами. Одне питання служить багатьом ",
					g ? "стравам" : "товарам",
					": змініть ціну відповіді тут — і вона зміниться всюди, де його питають."
				] }),
				actions: /* @__PURE__ */ R("button", {
					type: "button",
					className: "pos-btn-primary min-h-11 px-4 rounded-sq text-[15px] gap-1.5",
					onClick: () => J({ kind: "create" }),
					"data-testid": "modifiers-new",
					children: [/* @__PURE__ */ L(u, { size: 20 }), "Новий модифікатор"]
				})
			}),
			/* @__PURE__ */ R("div", {
				className: "space-y-4",
				children: [
					H && /* @__PURE__ */ L("div", {
						className: "rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm",
						role: "alert",
						"data-testid": "modifiers-error",
						children: H
					}),
					W && /* @__PURE__ */ L("div", {
						className: "rounded-sq bg-emerald-50 text-emerald-800 px-4 py-3 text-sm",
						role: "status",
						"data-testid": "modifiers-flash",
						children: W
					}),
					S === null && /* @__PURE__ */ L("p", {
						className: "text-[15px] text-sq-muted",
						children: "Завантаження…"
					}),
					S !== null && $.length === 0 && /* @__PURE__ */ R("div", {
						className: "rounded-card bg-sq-surface shadow-card p-6 sm:p-8 space-y-5",
						"data-testid": "modifiers-empty",
						children: [
							/* @__PURE__ */ R("div", {
								className: "flex items-center gap-3",
								children: [/* @__PURE__ */ L(d, { size: 40 }), /* @__PURE__ */ L("p", {
									className: "text-[19px] font-bold text-sq-heading",
									children: "Як це працює"
								})]
							}),
							/* @__PURE__ */ R("ol", {
								className: "space-y-3 text-[15px] text-sq-text leading-relaxed",
								children: [
									/* @__PURE__ */ R("li", { children: [/* @__PURE__ */ L("span", {
										className: "font-semibold",
										children: "1. Питання й відповіді."
									}), " «Молоко: звичайне, вівсяне +15 ₴, кокосове +20 ₴». Є готові заготовки — молоко, сироп, просмаження, гарнір, соус."] }),
									/* @__PURE__ */ R("li", { children: [
										/* @__PURE__ */ L("span", {
											className: "font-semibold",
											children: "2. Кому його ставити."
										}),
										" Одразу всій категорії — кнопкою «",
										g ? "Страви" : "Товари",
										"…» — або по одній, у",
										" ",
										/* @__PURE__ */ R(o, {
											to: "/admin/products",
											className: "sq-link",
											children: ["картці ", g ? "страви" : "товару"]
										}),
										"."
									] }),
									/* @__PURE__ */ R("li", { children: [/* @__PURE__ */ L("span", {
										className: "font-semibold",
										children: "3. На касі."
									}), " Касир торкається позиції — каса питає, додає доплату до ціни, а відповідь списує свій інгредієнт: «вівсяне» — вівсяне молоко, не звичайне."] })
								]
							}),
							/* @__PURE__ */ R("button", {
								type: "button",
								className: "pos-btn-primary min-h-11 px-5 rounded-sq text-[15px] gap-1.5",
								onClick: () => J({ kind: "create" }),
								"data-testid": "modifiers-first",
								children: [/* @__PURE__ */ L(u, { size: 20 }), "Створити перший модифікатор"]
							})
						]
					}),
					$.length > 0 && /* @__PURE__ */ R(I, { children: [
						/* @__PURE__ */ R("div", {
							className: "flex flex-wrap items-center gap-3",
							children: [/* @__PURE__ */ R("div", {
								className: "relative flex-1 min-w-[14rem] max-w-md",
								children: [/* @__PURE__ */ L(te, {
									size: 18,
									className: "absolute left-3 top-1/2 -translate-y-1/2 text-sq-muted pointer-events-none"
								}), /* @__PURE__ */ L("input", {
									className: "sq-input !pl-9",
									placeholder: "Пошук: питання або відповідь…",
									"aria-label": "Пошук",
									value: ue,
									onChange: (e) => de(e.target.value),
									"data-testid": "modifiers-search"
								})]
							}), /* @__PURE__ */ R("div", {
								className: "flex flex-wrap gap-2",
								children: [Se("all", "Усі", $.length), Object.keys(z).filter((e) => ye[e] > 0 || K === e).map((e) => Se(e, z[e], ye[e]))]
							})]
						}),
						/* @__PURE__ */ L("ul", {
							className: "space-y-3",
							children: xe.map((e) => {
								let t = C(e, B), n = x(e), r = D(e, 6);
								return /* @__PURE__ */ L("li", {
									className: `rounded-card bg-sq-surface shadow-card p-4 sm:p-5 ${e.is_active ? "" : "opacity-75"}`,
									"data-testid": `group-card-${e.id}`,
									children: /* @__PURE__ */ R("div", {
										className: "flex flex-wrap items-start gap-x-3 gap-y-2",
										children: [/* @__PURE__ */ R("div", {
											className: "min-w-0 flex-1 basis-64",
											children: [
												/* @__PURE__ */ R("div", {
													className: "flex flex-wrap items-baseline gap-x-2.5 gap-y-1",
													children: [
														/* @__PURE__ */ L("h3", {
															className: "text-[17px] font-bold text-sq-heading",
															children: e.name
														}),
														/* @__PURE__ */ L("span", {
															className: "text-[13px] text-sq-muted",
															children: k(e)
														}),
														n.map((e) => /* @__PURE__ */ L("span", {
															className: `h-[22px] px-2 rounded-md text-xs font-medium inline-flex items-center whitespace-nowrap self-center ${e === "off" ? "ring-1 ring-inset ring-sq-divider text-sq-secondary" : "bg-amber-50 text-amber-800"}`,
															"data-testid": `group-problem-${e}`,
															children: T[e]
														}, e))
													]
												}),
												/* @__PURE__ */ L("p", {
													className: "mt-1 text-[15px] text-sq-secondary leading-snug",
													"data-testid": "group-answers",
													children: r || "Додайте відповіді — без них каса питання не покаже."
												}),
												/* @__PURE__ */ L("button", {
													type: "button",
													className: "mt-1.5 text-left text-[14px] text-sq-blue font-medium hover:underline",
													onClick: () => J({
														kind: "products",
														group: e
													}),
													"data-testid": `group-usage-${e.id}`,
													children: t.length === 0 ? `Додати до ${g ? "страв" : "товарів"}…` : `${b(t.length, _)}: ${E(t.map((e) => e.name), 4)}`
												})
											]
										}), /* @__PURE__ */ R("div", {
											className: "flex items-center gap-1.5 ml-auto",
											children: [
												/* @__PURE__ */ R("button", {
													type: "button",
													className: "sq-btn-quiet",
													onClick: () => J({
														kind: "edit",
														group: e
													}),
													"data-testid": `group-edit-${e.id}`,
													children: [/* @__PURE__ */ L(l, { size: 18 }), "Змінити"]
												}),
												/* @__PURE__ */ R("button", {
													type: "button",
													className: "sq-btn-quiet",
													onClick: () => J({
														kind: "products",
														group: e
													}),
													"data-testid": `group-products-${e.id}`,
													children: [g ? "Страви" : "Товари", "…"]
												}),
												/* @__PURE__ */ R("div", {
													className: "relative",
													ref: Y === e.id ? pe : void 0,
													children: [/* @__PURE__ */ L("button", {
														type: "button",
														className: "w-11 h-11 grid place-items-center rounded-sq text-sq-secondary hover:bg-sq-sidebar",
														"aria-label": `Ще дії: ${e.name}`,
														"aria-expanded": Y === e.id,
														onClick: () => X(Y === e.id ? null : e.id),
														"data-testid": `group-more-${e.id}`,
														children: /* @__PURE__ */ L(f, { size: 20 })
													}), Y === e.id && /* @__PURE__ */ R("div", {
														role: "menu",
														className: "absolute right-0 top-full mt-1 z-20 w-56 rounded-xl bg-white shadow-[0_12px_32px_rgba(0,20,60,.2)] ring-1 ring-sq-divider p-1.5",
														children: [
															!(h && e.modifiers.some((e) => e.component_variant_id != null)) && /* @__PURE__ */ L("button", {
																type: "button",
																role: "menuitem",
																className: "w-full min-h-10 px-3 rounded-lg text-left text-[15px] text-sq-text hover:bg-sq-sidebar",
																onClick: () => void _e(e),
																"data-testid": `group-duplicate-${e.id}`,
																children: "Дублювати"
															}),
															/* @__PURE__ */ L("button", {
																type: "button",
																role: "menuitem",
																className: "w-full min-h-10 px-3 rounded-lg text-left text-[15px] text-sq-text hover:bg-sq-sidebar",
																onClick: () => void ge(e),
																"data-testid": `group-active-${e.id}`,
																children: e.is_active ? "Вимкнути — каса не питатиме" : "Увімкнути"
															}),
															/* @__PURE__ */ L("button", {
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
						xe.length === 0 && /* @__PURE__ */ R("p", {
							className: "py-8 text-center text-[15px] text-sq-secondary",
							"data-testid": "modifiers-none-found",
							children: [
								"Нічого не знайдено.",
								" ",
								/* @__PURE__ */ L("button", {
									type: "button",
									className: "sq-link",
									onClick: () => {
										de(""), fe("all");
									},
									children: "Показати всі"
								})
							]
						})
					] })
				]
			}),
			q?.kind === "create" && /* @__PURE__ */ L(F, {
				group: null,
				options: me,
				dish: g,
				onSaved: (e) => {
					Q(e), G(null), J({
						kind: "products",
						group: e
					});
				},
				onClose: () => J(null)
			}),
			q?.kind === "edit" && /* @__PURE__ */ L(F, {
				group: q.group,
				options: me,
				dish: g,
				others: (() => {
					let e = C(q.group, B);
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
			q?.kind === "products" && /* @__PURE__ */ L(oe, {
				group: q.group,
				groups: S ?? [],
				products: B,
				flatTags: he,
				dish: g,
				onSaved: (e, t) => {
					Q(e), J(null), G([
						`«${e.name}»:`,
						t.added > 0 ? `додано до ${b(t.added, _)}` : "",
						t.added > 0 && t.removed > 0 ? "і" : "",
						t.removed > 0 ? `прибрано з ${b(t.removed, _)}` : ""
					].filter(Boolean).join(" ")), Z().catch(() => void 0);
				},
				onClose: () => J(null)
			}),
			q?.kind === "delete" && a(/* @__PURE__ */ L(m, {
				title: `Видалити «${q.group.name}»?`,
				message: (() => {
					let e = (q.group.product_ids ?? []).length;
					return e > 0 ? `Його перестануть питати ${b(e, _)}. Уже пробиті чеки збережуть свої відповіді.` : "Уже пробиті чеки збережуть свої відповіді.";
				})(),
				confirmLabel: "Видалити",
				tone: "danger",
				onConfirm: () => void ve(q.group),
				onCancel: () => J(null)
			}), document.body)
		]
	});
}
export { B as ModifiersPage };
