import { api as e } from "@pos/platform";
// src/lib/plural.ts
function t(e, t, n, r) {
	let i = Math.abs(e), a = i % 100, o = i % 10;
	return a >= 11 && a <= 14 ? r : o === 1 ? t : o >= 2 && o <= 4 ? n : r;
}
// src/modules/products/data/markdownsApi.ts
function n() {
	return e.posRequest("get", "/markdowns");
}
function r(t) {
	return e.posRequest("post", "/markdowns/preview", t);
}
function i(t) {
	return e.posRequest("post", "/markdowns", t);
}
function a(t) {
	return e.posRequest("post", `/markdowns/${t}/end`);
}
function o(e) {
	return e.name.trim() || `Уцінка −${e.percent} %`;
}
var s = [
	{
		value: "1",
		label: "До копійки"
	},
	{
		value: "100",
		label: "До 1 ₴"
	},
	{
		value: "1000",
		label: "До 10 ₴"
	}
];
function c(e) {
	return s.find((t) => Number(t.value) === e)?.label ?? `До ${e / 100} ₴`;
}
function l(e, t) {
	switch (e) {
		case "in_markdown": return `вже в уцінці «${t ?? ""}»`;
		case "derived": return "ціна складається зі складників на касі";
		case "too_cheap": return "після округлення не лишилося б ціни";
	}
}
function u(e) {
	let t = /* @__PURE__ */ new Map();
	for (let n of e) {
		let e = l(n.reason, n.markdown_name);
		t.set(e, (t.get(e) ?? 0) + 1);
	}
	return [...t.entries()].map(([e, t]) => ({
		label: e,
		count: t
	}));
}
function d(e, n) {
	return `варіантів: ${e} у ${n} ${t(n, "товарі", "товарах", "товарах")}`;
}
function f(e) {
	let t = /^(\d{4})-(\d{2})-(\d{2})$/.exec(e);
	return t ? `${t[3]}.${t[2]}.${t[1]}` : e;
}
export { f as a, o as c, t as d, a as i, r as l, d as n, u as o, i as r, n as s, s as t, c as u };
