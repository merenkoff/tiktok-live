// src/modules/products/lib/saveErrors.ts
function e(e, t) {
	return (typeof e == "object" && e && "response" in e ? e.response?.status : void 0) === 409 ? "Такий артикул або штрихкод уже є в цьому магазині — змініть його або згенеруйте новий" : t;
}
function t(t, n) {
	let r = typeof t == "object" && t && "response" in t ? t.response : void 0;
	return r?.status === 409 && typeof r.data?.error == "string" && r.data.error ? r.data.error : e(t, n);
}
function n(e, t) {
	let n = typeof e == "object" && e && "response" in e ? e.response : void 0;
	return (n?.status === 400 || n?.status === 404 || n?.status === 409) && typeof n.data?.error == "string" && n.data.error ? n.data.error : t;
}
export { n, e as r, t };
