import { jsx as e } from "react/jsx-runtime";
import { resolveTagColorHex as t, useAuthStore as n } from "@pos/platform";
// src/modules/products/components/TagDot.tsx
function r({ color: n, size: r = "sm" }) {
	return /* @__PURE__ */ e("span", {
		"aria-hidden": !0,
		className: `${r === "md" ? "w-2.5 h-2.5" : "w-2 h-2"} rounded-full shrink-0`,
		style: { backgroundColor: t(n) }
	});
}
// src/modules/products/lib/menuOnly.ts
function i() {
	return n((e) => e.auth?.staff.role === "marketer");
}
export { r as n, i as t };
