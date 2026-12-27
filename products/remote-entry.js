import { lazy as e } from "react";
// src/modules/lazyWithRetry.ts
async function t(e, { retries: t = 2, backoffMs: n = 400 } = {}) {
	let r;
	for (let i = 0; i <= t; i += 1) try {
		return await e();
	} catch (e) {
		if (r = e, i === t) break;
		await new Promise((e) => setTimeout(e, n * 2 ** i));
	}
	throw r;
}
function n(n, r) {
	return e(() => t(n, r));
}
// src/modules/products/manifest.ts
var r = n(() => import("./ProductsPage-kGEKe3rf.js").then((e) => ({ default: e.ProductsPage }))), i = n(() => import("./ProductPage-Bh5IdHBM.js").then((e) => ({ default: e.ProductPage }))), a = n(() => import("./ModifiersPage-CfAxJsK6.js").then((e) => ({ default: e.ModifiersPage }))), o = n(() => import("./TechCardsPage--I_H64el.js").then((e) => ({ default: e.TechCardsPage }))), s = n(() => import("./MarkdownsPage-BHgxjFiZ.js").then((e) => ({ default: e.MarkdownsPage }))), c = n(() => import("./MenuChangesPage-OwSYpPPf.js").then((e) => ({ default: e.MenuChangesPage }))), l = ["owner", "marketer"], u = {
	id: "products",
	title: "Товари",
	defaultEnabled: !0,
	shells: ["web", "cashier"],
	ownerOnly: !0,
	routes: [
		{
			path: "products",
			mount: "admin",
			element: r,
			desktop: !0,
			roles: l
		},
		{
			path: "products/new",
			mount: "admin",
			element: i,
			desktop: !0,
			roles: l
		},
		{
			path: "products/markdowns",
			mount: "admin",
			element: s,
			desktop: !0
		},
		{
			path: "products/history",
			mount: "admin",
			element: c,
			desktop: !0
		},
		{
			path: "products/:id",
			mount: "admin",
			element: i,
			desktop: !0,
			roles: l
		},
		{
			path: "modifiers",
			mount: "admin",
			element: a,
			desktop: !0,
			roles: l
		},
		{
			path: "tech-cards",
			mount: "admin",
			element: o,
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
			roles: l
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
			roles: l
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
	version: "2.12.1"
};
export { u as manifest };
