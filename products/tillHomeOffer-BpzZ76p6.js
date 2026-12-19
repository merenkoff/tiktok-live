// src/modules/products/lib/registerChoices.ts
function e(e) {
	let t = e?.enabled ? e.registers ?? [] : [];
	if (t.length === 0) return [];
	let n = e?.requisites?.organization.name?.trim();
	return [{
		registerNo: 1,
		label: n ? `Каса 1 · ${n}` : "Каса 1"
	}, ...[...t].sort((e, t) => e.register_no - t.register_no).map((e) => {
		let t = e.label?.trim() || e.requisites?.organization.name?.trim();
		return {
			registerNo: e.register_no,
			label: t ? `Каса ${e.register_no} · ${t}` : `Каса ${e.register_no}`
		};
	})];
}
async function t(e, t, n) {
	let r = 0, i = 0;
	for (let a of e) try {
		await n(a, t), r += 1;
	} catch {
		i += 1;
	}
	return {
		done: r,
		failed: i
	};
}
// src/modules/products/lib/tillHomeOffer.ts
function n(e) {
	return e === "clothing";
}
export { t as n, e as r, n as t };
