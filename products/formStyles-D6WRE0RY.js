import { N as e } from "./Page-B1f_23x0.js";
import { useEffect as t, useId as n, useRef as r } from "react";
import { createPortal as i } from "react-dom";
import { jsx as a, jsxs as o } from "react/jsx-runtime";
// src/modules/products/components/Dialog.tsx
function s({ title: s, description: c, onClose: l, onSubmit: u, footer: d, size: f = "md", children: p, testId: m }) {
	let h = n(), g = r(null), _ = r(null);
	return t(() => {
		let e = (e) => {
			if (e.key !== "Escape") return;
			let t = document.querySelectorAll("[role=\"dialog\"], [role=\"alertdialog\"]");
			t.length > 0 && t[t.length - 1] !== _.current || l();
		};
		return window.addEventListener("keydown", e), () => window.removeEventListener("keydown", e);
	}, [l]), t(() => {
		let e = document.activeElement;
		return (g.current?.querySelector("input:not([type=\"hidden\"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])"))?.focus(), () => {
			e && typeof e.focus == "function" && document.contains(e) && e.focus();
		};
	}, []), i(/* @__PURE__ */ a("div", {
		"data-testid": m,
		className: "fixed inset-0 z-50 bg-[rgba(28,32,38,.32)] grid place-items-end sm:place-items-center sm:p-4",
		onMouseDown: (e) => {
			e.target === e.currentTarget && l();
		},
		children: /* @__PURE__ */ o("form", {
			ref: _,
			role: "dialog",
			"aria-modal": "true",
			"aria-labelledby": h,
			noValidate: !0,
			onSubmit: (e) => {
				e.stopPropagation(), u ? u(e) : e.preventDefault();
			},
			className: `bg-white w-full ${f === "sm" ? "sm:max-w-md" : f === "lg" ? "sm:max-w-3xl" : "sm:max-w-xl"} rounded-t-card sm:rounded-card max-h-[92vh] sm:max-h-[85vh] flex flex-col overflow-hidden animate-fade-up shadow-[0_24px_60px_rgba(0,20,60,.28)]`,
			children: [
				/* @__PURE__ */ a("div", {
					"aria-hidden": !0,
					className: "w-10 h-[5px] rounded-full bg-sq-divider mx-auto mt-2 sm:hidden"
				}),
				/* @__PURE__ */ o("div", {
					className: "px-5 pt-3 sm:pt-[18px] pb-3 flex items-start gap-2.5 shrink-0",
					children: [/* @__PURE__ */ o("div", {
						className: "flex-1 min-w-0",
						children: [/* @__PURE__ */ a("h3", {
							id: h,
							className: "text-[19px] font-bold text-sq-heading truncate",
							children: s
						}), c && /* @__PURE__ */ a("p", {
							className: "text-[15px] text-sq-secondary mt-1 leading-relaxed",
							children: c
						})]
					}), /* @__PURE__ */ a("button", {
						type: "button",
						onClick: l,
						className: "w-9 h-9 grid place-items-center rounded-full text-sq-secondary hover:bg-sq-empty shrink-0",
						"aria-label": "Закрити",
						children: /* @__PURE__ */ a(e, { size: 20 })
					})]
				}),
				/* @__PURE__ */ a("div", {
					ref: g,
					className: "flex-1 overflow-y-auto px-5 py-2",
					children: p
				}),
				d && /* @__PURE__ */ a("div", {
					className: "px-5 py-4 shrink-0 shadow-[0_-1px_0_rgb(var(--sq-divider-rgb))] flex flex-wrap items-center justify-end gap-2",
					children: d
				})
			]
		})
	}), document.body);
}
// src/modules/products/components/tagLabels.ts
function c(e) {
	let t = [];
	for (let n of e) t.push(n), n.children?.length && t.push(...c(n.children));
	return t;
}
function l(e, t) {
	let n = [t.name], r = t;
	for (; r.parent_id != null;) {
		let t = e.find((e) => e.id === r.parent_id);
		if (!t) break;
		n.unshift(t.name), r = t;
	}
	return n.join(" / ");
}
// src/modules/products/components/formStyles.ts
var u = "text-[13px] font-semibold text-sq-secondary", d = "w-4 h-4 shrink-0 accent-[rgb(var(--sq-blue-rgb))]", f = "sq-input !bg-sq-surface", p = "h-[22px] px-2 rounded-md text-xs font-medium inline-flex items-center whitespace-nowrap";
export { c as a, f as i, d as n, l as o, p as r, s, u as t };
