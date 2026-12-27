import { N as e, T as t, k as n } from "./Page-B1f_23x0.js";
import { i as r } from "./formStyles-D6WRE0RY.js";
import { useCallback as i, useEffect as a, useMemo as o, useRef as s, useState as c } from "react";
import { jsx as l, jsxs as u } from "react/jsx-runtime";
import { uahInputToCents as d } from "@pos/platform";
// src/modules/products/components/modifierInput.ts
function f(e) {
	let t = e.trim(), n = /^[-−–]/.test(t), r = d(t.replace(/^[-−–+]\s*/, ""));
	return n ? -r : r;
}
function p(e, t) {
	return e?.response?.data?.error || t;
}
// src/modules/products/lib/modifierWords.ts
function m(e) {
	if (e === 0) return "";
	let t = Math.abs(e), n = t % 100 == 0 ? String(t / 100) : (t / 100).toFixed(2).replace(".", ",");
	return `${e > 0 ? "+" : "−"}${n} ₴`;
}
function h(e) {
	let t = e.min_select >= 1;
	return e.max_select === 1 ? t ? "обовʼязково · одна відповідь" : "за бажанням · одна відповідь" : t ? e.min_select === e.max_select ? `обовʼязково · рівно ${e.max_select}` : `обовʼязково · від ${e.min_select} до ${e.max_select}` : `за бажанням · до ${e.max_select}`;
}
function g(e) {
	let t = e.min_select >= 1;
	return e.max_select === 1 ? t ? "Каса не пробʼє позицію, доки касир не обере одну відповідь." : "Касир може обрати одну відповідь або не обирати жодної." : t ? e.min_select === e.max_select ? `Касир має обрати рівно ${e.max_select} — без цього каса позицію не пробʼє.` : `Касир має обрати від ${e.min_select} до ${e.max_select} відповідей.` : `Касир може обрати до ${e.max_select} відповідей або жодної.`;
}
function _(e, t = 4) {
	let n = e.modifiers.filter((e) => e.is_active), r = n.slice(0, t).map((e) => [e.name, m(e.price_delta_cents)].filter(Boolean).join(" "));
	return n.length > t && r.push(`ще ${n.length - t}`), r.join(" · ");
}
function v(e, t) {
	let n = e % 10, r = e % 100;
	return n === 1 && r !== 11 ? t[0] : n >= 2 && n <= 4 && (r < 12 || r > 14) ? t[1] : t[2];
}
var y = {
	count: [
		"страва",
		"страви",
		"страв"
	],
	inOne: "страві",
	inMany: "стравах"
}, b = {
	count: [
		"товар",
		"товари",
		"товарів"
	],
	inOne: "товарі",
	inMany: "товарах"
};
function x(e) {
	return e ? y : b;
}
function S(e, t) {
	return `${e} ${v(e, t.count)}`;
}
function C(e, t) {
	return e === 1 ? `в 1 ${t.inOne}` : `у ${e} ${t.inMany}`;
}
function w(e, t = 3) {
	return e.length <= t ? e.join(", ") : `${e.slice(0, t).join(", ")} і ще ${e.length - t}`;
}
function T(e) {
	let t = [];
	return e.is_active || t.push("off"), e.modifiers.some((e) => e.is_active) || t.push("no_answers"), e.product_ids && e.product_ids.length === 0 && t.push("unused"), t;
}
var E = {
	no_answers: "немає відповідей",
	unused: "ніде не питають",
	off: "вимкнено"
};
function D(e) {
	return e.toLowerCase().replace(/[ʼ'`’]/g, "").trim();
}
function O(e) {
	return D(e).split(/\s+/).filter(Boolean);
}
function k(e, t) {
	if (t.length === 0) return !0;
	let n = D(e);
	return t.every((e) => n.includes(e));
}
function A(e, t) {
	return k([e.name, ...e.modifiers.map((e) => e.name)].join(" "), t);
}
function j(e, t, n, r = {}) {
	if (n.length === 0) return [];
	let i = new Set(n), a = t.filter((e) => e.is_active && e.id !== r.productId && e.tag_ids.some((e) => i.has(e)));
	if (a.length === 0) return [];
	let o = /* @__PURE__ */ new Map();
	for (let e of a) for (let t of e.modifier_group_ids ?? []) o.set(t, (o.get(t) ?? 0) + 1);
	let s = new Set(r.exclude ?? []);
	return e.filter((e) => e.is_active && !s.has(e.id) && (o.get(e.id) ?? 0) > 0).map((e) => ({
		group: e,
		asking: o.get(e.id) ?? 0,
		outOf: a.length
	})).sort((e, t) => t.asking - e.asking || e.group.name.localeCompare(t.group.name, "uk"));
}
function M(e, t) {
	let n = new Set(e.product_ids ?? []);
	return t.filter((e) => n.has(e.id)).sort((e, t) => e.name.localeCompare(t.name, "uk"));
}
// src/modules/products/components/IngredientPicker.tsx
var N = 6;
function P({ options: i, value: d, onChange: f, testId: p, placeholder: m = "Що списати: молоко, сироп…", ariaLabel: h = "Що списати зі складу", noteOf: g, onCreate: _, inputRef: v, surface: y = "panel" }) {
	let [b, x] = c(""), [S, C] = c(!1), [w, T] = c(0), E = s(null);
	a(() => () => {
		E.current != null && window.clearTimeout(E.current);
	}, []);
	let D = o(() => d == null ? null : i.find((e) => e.variant_id === d) ?? null, [i, d]), A = o(() => {
		let e = O(b), t = i.filter((t) => k(t.caption, e)), n = b.trim().toLocaleLowerCase("uk");
		if (n === "") return t;
		let r = (e) => e.caption.toLocaleLowerCase("uk").startsWith(n);
		return [...t.filter(r), ...t.filter((e) => !r(e))];
	}, [i, b]), j = A.slice(0, N);
	function M(e) {
		f(e.variant_id), x(""), C(!1);
	}
	function P() {
		let e = b.trim();
		x(""), C(!1), _?.(e);
	}
	return d == null ? /* @__PURE__ */ u("div", {
		"data-testid": p,
		children: [/* @__PURE__ */ u("div", {
			className: "relative",
			children: [/* @__PURE__ */ l(n, {
				size: 18,
				className: "absolute left-3 top-1/2 -translate-y-1/2 text-sq-muted pointer-events-none"
			}), /* @__PURE__ */ l("input", {
				ref: v,
				className: y === "page" ? "sq-input !pl-9" : `${r} !pl-9`,
				placeholder: m,
				value: b,
				role: "combobox",
				"aria-expanded": S,
				"aria-label": h,
				onFocus: () => C(!0),
				onBlur: () => {
					E.current = window.setTimeout(() => C(!1), 150);
				},
				onChange: (e) => {
					x(e.target.value), T(0), C(!0);
				},
				onKeyDown: function(e) {
					e.key === "ArrowDown" ? (e.preventDefault(), T((e) => Math.min(j.length - 1, e + 1))) : e.key === "ArrowUp" ? (e.preventDefault(), T((e) => Math.max(0, e - 1))) : e.key === "Enter" ? (e.preventDefault(), j[w] ? M(j[w]) : _ && b.trim() !== "" && P()) : e.key === "Escape" && S && (e.stopPropagation(), C(!1));
				}
			})]
		}), S && /* @__PURE__ */ u("ul", {
			className: "mt-1 rounded-[10px] bg-sq-surface ring-1 ring-inset ring-sq-divider overflow-hidden",
			role: "listbox",
			children: [
				j.map((e, t) => /* @__PURE__ */ l("li", { children: /* @__PURE__ */ u("button", {
					type: "button",
					role: "option",
					"aria-selected": t === w,
					className: `w-full min-h-10 px-3 flex items-center justify-between gap-3 text-left text-[15px] ${t === w ? "bg-sq-blue/[0.08]" : "hover:bg-sq-sidebar"}`,
					onMouseEnter: () => T(t),
					onClick: () => M(e),
					children: [/* @__PURE__ */ l("span", {
						className: "min-w-0 truncate text-sq-text",
						children: e.caption
					}), /* @__PURE__ */ l("span", {
						className: "shrink-0 text-[13px] text-sq-muted tabular-nums",
						children: g ? g(e) : e.unit
					})]
				}) }, e.variant_id)),
				j.length === 0 && !_ && /* @__PURE__ */ l("li", {
					className: "px-3 py-2.5 text-[15px] text-sq-muted",
					children: "Нічого не знайдено — перевірте назву в «Товарах»"
				}),
				j.length === 0 && _ && b.trim() === "" && /* @__PURE__ */ l("li", {
					className: "px-3 py-2.5 text-[15px] text-sq-muted",
					children: "Почніть набирати назву"
				}),
				A.length > N && /* @__PURE__ */ u("li", {
					className: "px-3 py-2 text-[13px] text-sq-muted",
					children: [
						"Ще ",
						A.length - N,
						" — уточніть назву"
					]
				}),
				_ && b.trim() !== "" && /* @__PURE__ */ l("li", {
					className: "shadow-[0_-1px_0_rgb(var(--sq-divider-rgb))]",
					children: /* @__PURE__ */ u("button", {
						type: "button",
						className: "w-full min-h-10 px-3 flex items-center gap-2 text-left text-[15px] font-semibold text-sq-blue hover:bg-sq-sidebar",
						onClick: P,
						"data-testid": "ingredient-create",
						children: [
							/* @__PURE__ */ l(t, { size: 18 }),
							"Створити інгредієнт «",
							b.trim(),
							"»"
						]
					})
				})
			]
		})]
	}) : /* @__PURE__ */ u("div", {
		className: "flex items-center gap-2 min-h-11",
		"data-testid": p,
		children: [/* @__PURE__ */ l("span", {
			className: "min-w-0 truncate text-[15px] text-sq-text",
			children: D ? D.caption : "Складник, якого вже немає в каталозі"
		}), /* @__PURE__ */ l("button", {
			type: "button",
			className: "shrink-0 w-8 h-8 grid place-items-center rounded-full text-sq-secondary hover:bg-sq-empty",
			"aria-label": "Прибрати списання",
			onClick: () => f(null),
			children: /* @__PURE__ */ l(e, { size: 18 })
		})]
	});
}
// src/modules/products/lib/productCardHref.ts
var F = (e) => `/admin/products/${e}`, I = [];
function L(e) {
	e.preventDefault(), e.returnValue = "";
}
function R(e) {
	let t = I[I.length - 1];
	if (!t || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
	let n = e.target?.closest?.("a[href]");
	if (!n || n.target && n.target !== "_self" || n.hasAttribute("download")) return;
	let r = n.getAttribute("href") ?? "";
	if (r === "") return;
	let i = r.startsWith("#/");
	(!r.startsWith("#") || i) && n.origin === window.location.origin && (e.preventDefault(), e.stopPropagation(), t.attempt.current(i ? r.slice(1) : `${n.pathname}${n.search}${n.hash}`));
}
function z(e) {
	e ? (window.addEventListener("beforeunload", L), document.addEventListener("click", R, !0)) : (window.removeEventListener("beforeunload", L), document.removeEventListener("click", R, !0));
}
function B(e, t) {
	let n = s(t);
	n.current = t;
	let r = s({ attempt: n });
	return a(() => {
		if (!e) return;
		let t = r.current;
		return I.push(t), I.length === 1 && z(!0), () => {
			let e = I.lastIndexOf(t);
			e >= 0 && I.splice(e, 1), I.length === 0 && z(!1);
		};
	}, [e]), i((e) => {
		let t = I.lastIndexOf(r.current), n = t >= 0 ? I[t - 1] : I[I.length - 1];
		return n ? (n.attempt.current(e), !0) : !1;
	}, []);
}
// src/modules/products/components/productFormScope.ts
function V(e) {
	return {
		canComposite: !e.productKinds || e.productKinds.includes("composite"),
		askDishFacts: e.dishFacts !== !1
	};
}
// src/modules/products/components/componentOptions.ts
function H(e, t = {}) {
	let { excludeProductId: n, maxDepth: r = 1 } = t, i = [];
	for (let t of e) if (t.is_active && !(t.kind === "composite" && r <= 1) && (n == null || t.id !== n)) for (let e of t.variants) e.is_active && i.push({
		variant_id: e.id,
		product_id: t.id,
		caption: e.label ? `${t.name} · ${e.label}` : t.name,
		unit: e.unit,
		quantity: e.quantity
	});
	return i.sort((e, t) => e.caption.localeCompare(t.caption, "uk"));
}
// src/modules/products/lib/ingredientOptions.ts
function U(e, t = {}) {
	let n = /* @__PURE__ */ new Set();
	for (let t of e) if (t.sellable === !1) for (let e of t.variants) n.add(e.id);
	let r = H(e, {
		maxDepth: 99,
		...t
	});
	return [...r.filter((e) => n.has(e.variant_id)), ...r.filter((e) => !n.has(e.variant_id))];
}
export { f as C, p as S, O as _, P as a, j as b, S as c, T as d, k as f, M as g, v as h, F as i, m as l, x as m, V as n, E as o, w as p, B as r, _ as s, U as t, A as u, g as v, C as x, h as y };
