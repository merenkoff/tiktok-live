import { useEffect as e } from "react";
import { jsx as t, jsxs as n } from "react/jsx-runtime";
// src/components/cashier/ConfirmSheet.tsx
function r({ title: r, message: i, confirmLabel: a, tone: o = "primary", onConfirm: s, onCancel: c }) {
	return e(() => {
		let e = (e) => {
			e.key === "Escape" && c();
		};
		return window.addEventListener("keydown", e), () => window.removeEventListener("keydown", e);
	}, [c]), /* @__PURE__ */ n("div", {
		className: "fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4",
		children: [/* @__PURE__ */ t("button", {
			type: "button",
			className: "absolute inset-0 bg-[rgba(28,32,38,.32)]",
			onClick: c,
			"aria-hidden": !0,
			tabIndex: -1
		}), /* @__PURE__ */ n("div", {
			role: "alertdialog",
			"aria-label": r,
			className: "relative w-full sm:max-w-[380px] bg-white rounded-t-card sm:rounded-card shadow-[0_24px_60px_rgba(0,20,60,.28)] px-5 pb-5 pt-2 sm:pt-5 animate-fade-up",
			"data-testid": "confirm-sheet",
			children: [
				/* @__PURE__ */ t("div", {
					"aria-hidden": !0,
					className: "w-10 h-[5px] rounded-full bg-sq-divider mx-auto mb-3 sm:hidden"
				}),
				/* @__PURE__ */ t("h3", {
					className: "text-[19px] font-bold text-sq-heading",
					children: r
				}),
				i && /* @__PURE__ */ t("p", {
					className: "mt-1.5 text-[15px] text-sq-secondary",
					children: i
				}),
				/* @__PURE__ */ n("div", {
					className: "mt-5 flex gap-2.5",
					children: [/* @__PURE__ */ t("button", {
						type: "button",
						autoFocus: !0,
						onClick: c,
						className: "flex-1 min-h-[52px] rounded-xl bg-white ring-1 ring-sq-divider text-[16px] font-semibold text-sq-text hover:bg-sq-sidebar",
						children: "Скасувати"
					}), /* @__PURE__ */ t("button", {
						type: "button",
						onClick: s,
						className: `flex-1 min-h-[52px] rounded-xl text-[17px] font-semibold text-white ${o === "danger" ? "bg-sq-danger hover:brightness-95" : "bg-sq-blue hover:bg-sq-blue-press"}`,
						"data-testid": "confirm-sheet-ok",
						children: a
					})]
				})
			]
		})]
	});
}
export { r as t };
