import { lazy as e } from "react";
// src/platform/version.ts
var t = "2.12.0";
// src/modules/lazyWithRetry.ts
async function n(e, { retries: t = 2, backoffMs: n = 400 } = {}) {
	let r;
	for (let i = 0; i <= t; i += 1) try {
		return await e();
	} catch (e) {
		if (r = e, i === t) break;
		await new Promise((e) => setTimeout(e, n * 2 ** i));
	}
	throw r;
}
function r(t, r) {
	return e(() => n(t, r));
}
// src/modules/products/manifest.ts
var i = r(() => import("./ProductsPage-BKLcCrMj.js").then((e) => ({ default: e.ProductsPage }))), a = r(() => import("./ProductPage-lRjS_npo.js").then((e) => ({ default: e.ProductPage }))), o = r(() => import("./ModifiersPage-C8GWrdK4.js").then((e) => ({ default: e.ModifiersPage }))), s = r(() => import("./TechCardsPage-DCYBPBQ3.js").then((e) => ({ default: e.TechCardsPage }))), c = r(() => import("./MarkdownsPage-Dmx-WvMW.js").then((e) => ({ default: e.MarkdownsPage }))), l = r(() => import("./MenuChangesPage-BGlkhyTf.js").then((e) => ({ default: e.MenuChangesPage }))), u = ["owner", "marketer"], d = {
	id: "products",
	title: "Товари",
	defaultEnabled: !0,
	shells: ["web", "cashier"],
	ownerOnly: !0,
	routes: [
		{
			path: "products",
			mount: "admin",
			element: i,
			desktop: !0,
			roles: u
		},
		{
			path: "products/new",
			mount: "admin",
			element: a,
			desktop: !0,
			roles: u
		},
		{
			path: "products/markdowns",
			mount: "admin",
			element: c,
			desktop: !0
		},
		{
			path: "products/history",
			mount: "admin",
			element: l,
			desktop: !0
		},
		{
			path: "products/:id",
			mount: "admin",
			element: a,
			desktop: !0,
			roles: u
		},
		{
			path: "modifiers",
			mount: "admin",
			element: o,
			desktop: !0,
			roles: u
		},
		{
			path: "tech-cards",
			mount: "admin",
			element: s,
			desktop: !0
		}
	],
	nav: [
		{
			to: "/admin/products",
			label: "Товари",
			roleLabels: { marketer: "Меню" },
			location: "admin-sidebar",
			order: 20,
			roles: u
		},
		{
			to: "/admin/tech-cards",
			label: "Техкарти",
			location: "admin-sidebar",
			order: 21
		},
		{
			to: "/admin/modifiers",
			label: "Модифікатори",
			location: "admin-sidebar",
			order: 22,
			roles: u
		},
		{
			to: "/admin/products",
			label: "Товари",
			icon: "Package",
			location: "cashier-primary",
			order: 35,
			visible: (e) => (e.shell === "web" || e.shell === "cashier") && e.role === "owner" && e.variant === "rail"
		}
	],
	version: t
};
export { d as manifest };
