import { useEffect as e, useMemo as t, useRef as n, useState as r } from "react";
import { createPortal as i } from "react-dom";
import { Link as a, useLocation as o, useNavigate as s, useSearchParams as c } from "react-router-dom";
import { DEFAULT_TAG_COLOR as l, TAG_COLORS as u, TAG_COLOR_KEYS as d, api as f, assetUrl as p, displayUnit as m, formatQuantity as h, formatUah as g, formatUahCompact as _, isTagColorKey as v, isWeighed as y, listPrinters as b, printLabel as x, unitPriceLabel as S, useAuthStore as C, usePosShell as w, useVertical as T } from "@pos/platform";
import { A as E, D, E as ee, N as O, S as k, T as te, d as ne, f as A, g as re, j as ie, l as j, m as ae, o as oe, p as se, r as ce, s as le, t as ue, v as de, w as fe, x as pe, y as M } from "./Page-B1f_23x0.js";
import { t as me } from "./ConfirmSheet-ZNySQYJR.js";
import { a as he, i as ge, n as _e, o as ve, r as ye, s as be, t as N } from "./formStyles-D6WRE0RY.js";
import { d as P, l as xe, n as Se, o as Ce, r as F, t as I } from "./markdownsApi-B1Iy2_uQ.js";
import { n as we } from "./saveErrors-CKv8J4xz.js";
import { Fragment as L, jsx as R, jsxs as z } from "react/jsx-runtime";
import { n as Te, r as Ee, t as De } from "./tillHomeOffer-BpzZ76p6.js";
import { n as Oe, t as ke } from "./menuOnly-BqoABokY.js";
// src/hooks/useDragScroll.ts
var Ae = 6;
function je() {
	let t = n(null);
	return e(() => {
		let e = t.current;
		if (!e) return;
		let n = {
			active: !1,
			moved: !1,
			startX: 0,
			startY: 0,
			scrollLeft: 0,
			scrollTop: 0,
			pointerId: -1
		}, r = (t) => {
			t.pointerType === "mouse" && t.button === 0 && (n.active = !0, n.moved = !1, n.startX = t.clientX, n.startY = t.clientY, n.scrollLeft = e.scrollLeft, n.scrollTop = e.scrollTop, n.pointerId = t.pointerId);
		}, i = (t) => {
			if (!n.active || t.pointerId !== n.pointerId) return;
			let r = t.clientX - n.startX, i = t.clientY - n.startY;
			!n.moved && Math.hypot(r, i) > Ae && (n.moved = !0, e.setPointerCapture(t.pointerId)), n.moved && (e.scrollLeft = n.scrollLeft - r, e.scrollTop = n.scrollTop - i);
		}, a = (e) => {
			e.pointerId === n.pointerId && (n.active = !1);
		}, o = (e) => {
			n.moved && (e.stopPropagation(), e.preventDefault(), n.moved = !1);
		};
		return e.addEventListener("pointerdown", r), e.addEventListener("pointermove", i), e.addEventListener("pointerup", a), e.addEventListener("pointercancel", a), e.addEventListener("click", o, !0), () => {
			e.removeEventListener("pointerdown", r), e.removeEventListener("pointermove", i), e.removeEventListener("pointerup", a), e.removeEventListener("pointercancel", a), e.removeEventListener("click", o, !0);
		};
	}, []), t;
}
// src/lib/productThumb.ts
function Me(e) {
	if (!e) return null;
	let t = /^\/pos-uploads\/([^/]+)\.(jpe?g|png|webp|gif)$/i.exec(e);
	return t && !t[1].endsWith(".t") ? `/pos-uploads/${t[1]}.t.webp` : null;
}
function Ne(e, t) {
	return [t ?? Me(e), e].filter((e, t, n) => !!e && n.indexOf(e) === t);
}
// src/lib/lineMoney.ts
function Pe(e, t, n = 1) {
	if (n === 1) return e * t;
	if (!Number.isInteger(n) || n <= 0) throw Error(`price_per must be a positive integer, got ${n}`);
	return Math.floor((2 * e * t + n) / (2 * n));
}
// src/lib/weighed.ts
var Fe = {
	г: "кг",
	мл: "л"
};
function Ie(e) {
	return Number(e) > 1;
}
function Le(e, t = 1) {
	return Ie(t) ? Fe[e] ?? e : e;
}
// src/components/PhotoThumb.tsx
function Re({ imageUrl: e, thumbUrl: t, size: n, className: i = "w-full h-full object-cover", fallback: a = null }) {
	let o = Ne(e, t), [s, c] = r({
		key: "",
		count: 0
	}), l = o.join("|"), u = s.key === l ? s.count : 0, d = u < o.length ? p(o[u]) : null;
	return d ? /* @__PURE__ */ R("img", {
		src: d,
		alt: "",
		width: n,
		height: n,
		loading: "lazy",
		decoding: "async",
		className: i,
		onError: () => c({
			key: l,
			count: u + 1
		})
	}) : /* @__PURE__ */ R(L, { children: a });
}
// src/lib/saleCode.ts
var ze = {
	А: "A",
	В: "B",
	Е: "E",
	К: "K",
	М: "M",
	Н: "H",
	О: "O",
	Р: "P",
	С: "C",
	Т: "T",
	У: "Y",
	Х: "X",
	І: "I"
}, Be = /^[A-Z0-9БГҐДЄЖЗИЇЙЛПФЦЧШЩЬЮЯ]{1,12}$/;
function Ve(e) {
	let t = String(e ?? "").toUpperCase().replace(/[\s\-–—./\\_]+/g, "").replace(/[АВЕКМНОРСТУХІ]/g, (e) => ze[e] ?? e);
	return Be.test(t) ? t : "";
}
var He = 64, B = /^\d{1,3}$/;
function Ue(e) {
	return e.replace(/[–—/]/g, "-");
}
function We(e) {
	return Ue(String(e ?? "").toLowerCase()).split(/\s+/).filter(Boolean).slice(0, 6).map((e) => {
		let t = e.slice(0, He);
		return {
			text: t,
			shortNumber: B.test(t)
		};
	});
}
var Ge = (e) => Ue(e.toLowerCase());
function Ke(e, t, n) {
	let { text: r } = t;
	if (Ge(e.product_name).includes(r) || Ge(e.label).includes(r)) return !0;
	for (let t of n) {
		let n = e.attributes?.[t];
		if (n != null && Ge(String(n)).includes(r)) return !0;
	}
	if (e.sale_code || e.sale_codes && e.sale_codes.length > 0) {
		let t = Ve(r);
		if (t !== "" && (t === e.sale_code || (e.sale_codes ?? []).includes(t))) return !0;
	}
	let i = e.sku ?? "", a = e.barcode ?? "";
	return t.shortNumber ? i.toLowerCase() === r || a === r : Ge(i).includes(r) || Ge(a).includes(r);
}
// src/lib/ean13.ts
var qe = [
	"0001101",
	"0011001",
	"0010011",
	"0111101",
	"0100011",
	"0110001",
	"0101111",
	"0111011",
	"0110111",
	"0001011"
], Je = [
	"0100111",
	"0110011",
	"0011011",
	"0100001",
	"0011101",
	"0111001",
	"0000101",
	"0010001",
	"0001001",
	"0010111"
], V = qe.map((e) => e.replace(/[01]/g, (e) => e === "0" ? "1" : "0")), H = [
	"LLLLLL",
	"LLGLGG",
	"LLGGLG",
	"LLGGGL",
	"LGLLGG",
	"LGGLLG",
	"LGGGLL",
	"LGLGLG",
	"LGLGGL",
	"LGGLGL"
], Ye = "101", U = "01010", Xe = "101", Ze = [
	0,
	2,
	46,
	48,
	92,
	94
];
function Qe(e) {
	return /^\d{13}$/.test(e);
}
function $e(e) {
	let t = 0;
	for (let n = 0; n < e.length; n += 1) {
		let r = e.charCodeAt(n) - 48;
		t += n % 2 == 0 ? r : r * 3;
	}
	return (10 - t % 10) % 10;
}
function W(e) {
	return Qe(e) ? $e(e.slice(0, 12)) === e.charCodeAt(12) - 48 : !1;
}
function G(e) {
	if (!Qe(e)) throw Error(`not an EAN-13: ${e}`);
	let t = [...e].map(Number), n = H[t[0]];
	return `${Ye}${t.slice(1, 7).map((e, t) => n[t] === "L" ? qe[e] : Je[e]).join("")}${U}${t.slice(7).map((e) => V[e]).join("")}${Xe}`;
}
function et(e) {
	let t = G(e), n = [], r = 0;
	for (let e = 0; e < t.length; e++) t[e] === "1" ? r += 1 : (r > 0 && n.push([e - r, r]), r = 0);
	return r > 0 && n.push([t.length - r, r]), n;
}
// src/lib/priceTagLayout.ts
var tt = {
	58: .75,
	80: .5
}, nt = {
	58: 48,
	80: 72
};
function rt(e) {
	return Math.min(e * tt[e], nt[e]);
}
function it(e) {
	return rt(e) / 117;
}
function at(e) {
	return it(e) * 56;
}
function ot(e) {
	return `${Math.round(e * 1e3) / 1e3}mm`;
}
function st(e) {
	return {
		"--tag-w": ot(rt(e)),
		"--tag-barcode-h": ot(at(e))
	};
}
// src/lib/priceLabelLayout.ts
var ct = .35, lt = 16, K = 1.15, ut = 1.12, q = 1.05, J = .5, dt = {
	store: 2.1,
	name: 3.2,
	variant: 2.8,
	price: 6.4,
	old: 3.2,
	sku: 2.1
}, ft = {
	store: 1.7,
	name: 1.9,
	variant: 1.8,
	price: 3.6,
	old: 1.9,
	sku: 1.7
}, pt = {
	landscape: {
		w: 54,
		h: 36
	},
	portrait: {
		w: 37,
		h: 54
	}
}, mt = 1e-6;
function ht(e, t, n) {
	return Math.min(n, Math.max(t, e));
}
function Y(e) {
	return Math.round(e * 1e3) / 1e3;
}
function gt(e) {
	return e >= 76 && e <= 82 ? 4.5 : ht(e * .05, 1.2, 2);
}
function _t(e) {
	return ht(e * .06, 1.2, 2);
}
function vt(e) {
	let t = {};
	for (let n of Object.keys(dt)) t[n] = Y(Math.max(ft[n], dt[n] * e));
	return t;
}
function yt(e, t) {
	let n = {};
	for (let r of Object.keys(e)) n[r] = Y(Math.max(ft[r], e[r] * t));
	return n;
}
function bt(e, t) {
	return Object.keys(e).every((n) => e[n] === t[n]);
}
function xt(e) {
	let { fonts: t } = e;
	return (e.showStore ? t.store * K + J : 0) + e.nameLines * t.name * ut + J + t.variant * K + J + t.price * q + J + e.barcodeMm + (e.skuOwnLine ? J + t.sku * K : 0);
}
var St = ft.sku, Ct = J + St * K, wt = {
	text: K,
	name: ut,
	price: q
};
function Tt(e, t = {}) {
	let n = {
		w: e.widthMm,
		h: e.heightMm
	}, r = e.rotate === 90 || e.rotate === 270, i = r ? {
		w: n.h,
		h: n.w
	} : {
		w: n.w,
		h: n.h
	}, a = gt(n.w), o = _t(n.h), s = r ? {
		x: o,
		y: a
	} : {
		x: a,
		y: o
	}, c = {
		w: i.w - 2 * s.x,
		h: i.h - 2 * s.y
	}, l = i.w >= i.h * .85 ? "landscape" : "portrait", u = pt[l], d = vt(ht(Math.min(c.w / u.w, c.h / u.h), .6, 2)), f = Math.min(c.w / 117, ct), p = lt * f, m = c.h >= (l === "portrait" ? 40 : 30), h = 2, g = ht(c.h * .28, 6, 14), _ = l === "portrait", v = () => xt({
		fonts: d,
		showStore: m,
		nameLines: h,
		skuOwnLine: _,
		barcodeMm: g + p
	});
	for (let e = 0; e < 60 && v() > c.h + mt; e += 1) {
		let e = v() - c.h;
		if (g > 8.000001) g = Math.max(8, g - e);
		else if (m) m = !1;
		else if (g > 6.000001) g = Math.max(6, g - e);
		else if (h === 2) h = 1;
		else {
			let e = yt(d, .94);
			if (bt(e, d)) break;
			d = e;
		}
	}
	let y = !1;
	if (t.attribution) {
		let e = Ct - (c.h - v());
		e > mt && g - e >= 5.999999 && (g -= e), y = c.h - v() >= Ct - mt;
	}
	let b = [];
	return f < .264 && b.push("barcode_small"), v() > c.h + .05 && b.push("cramped"), {
		page: n,
		rotate: e.rotate,
		box: i,
		pad: s,
		orientation: l,
		fonts: d,
		showStore: m,
		nameLines: h,
		skuOwnLine: _,
		barcode: {
			moduleMm: Y(f),
			widthMm: Y(f * 117),
			barMm: Y(g),
			heightMm: Y(g + p),
			barModules: Y(g / f)
		},
		attributionRoom: y,
		warnings: b
	};
}
function Et(e) {
	return (e.rotate === 90 || e.rotate === 270) && e.page.w > e.page.h ? Y(e.page.h - e.page.w) : 0;
}
function Dt(e) {
	let { w: t, h: n } = e.page, r = Et(e);
	switch (e.rotate) {
		case 90: return r === 0 ? `translateX(${t}mm) rotate(90deg)` : `translate(${t}mm, ${Y(-r)}mm) rotate(90deg)`;
		case 180: return `translate(${t}mm, ${n}mm) rotate(180deg)`;
		case 270: return `translateY(${Y(n - r)}mm) rotate(270deg)`;
		default: return;
	}
}
function Ot(e) {
	let t = (e) => `${Math.round(e * 1e3) / 1e3}mm`;
	return `@page { size: ${t(e.page.w)} ${t(e.page.h)}; margin: 0; }`;
}
var kt = {
	" ": .278,
	".": .278,
	",": .278,
	"₴": .62
};
function At(e) {
	let t = 0;
	for (let n of e) t += /\d/.test(n) ? .556 : kt[n] ?? .6;
	return t;
}
function jt(e) {
	return [...e].length * .6;
}
function Mt(e, t, n, r) {
	let i = e.box.w - 2 * e.pad.x, a = i - (e.orientation === "landscape" && r ? Math.min(jt(r) * e.fonts.sku, i / 3) + 1 : 0), o = At(t) * e.fonts.price + (n ? At(n) * e.fonts.old + e.fonts.old * .4 : 0), s = o > a ? Math.max(.6, a / o) : 1;
	return {
		price: Y(e.fonts.price * s),
		old: Y(e.fonts.old * s)
	};
}
// src/lib/priceSheetLayout.ts
var Nt = {
	w: 210,
	h: 297
}, Pt = 1e-9;
function Ft(e, t) {
	return Math.max(1, Math.floor(e / t + Pt));
}
function It(e) {
	return Math.round(e * 1e3) / 1e3;
}
function Lt(e, t) {
	let n = e === "portrait" ? {
		w: Nt.w,
		h: Nt.h
	} : {
		w: Nt.h,
		h: Nt.w
	}, r = {
		w: n.w - 10,
		h: n.h - 10
	}, i = Ft(r.w, t.w), a = Ft(r.h, t.h);
	return {
		orientation: e,
		page: n,
		cell: t,
		cols: i,
		rows: a,
		perSheet: i * a,
		origin: {
			x: It(Math.max(0, 5 + (r.w - i * t.w) / 2)),
			y: It(Math.max(0, 5 + (r.h - a * t.h) / 2))
		}
	};
}
function Rt(e) {
	let t = {
		w: e.widthMm,
		h: e.heightMm
	}, n = Lt("portrait", t), r = Lt("landscape", t);
	return r.perSheet > n.perSheet ? r : n;
}
function zt(e, t) {
	return e > 0 ? Math.ceil(e / t.perSheet) : 0;
}
function Bt(e, t) {
	let n = t % e.cols, r = Math.floor(t / e.cols);
	return {
		col: n,
		row: r,
		x: It(e.origin.x + n * e.cell.w),
		y: It(e.origin.y + r * e.cell.h)
	};
}
function Vt(e) {
	return `@page { size: ${e.page.w}mm ${e.page.h}mm; margin: 0; }`;
}
// src/lib/priceTag.ts
function Ht(e) {
	return e.label.trim();
}
function Ut(e, t = "шт") {
	return t === "шт" ? Math.max(1, Math.floor(e) || 0) : 1;
}
function Wt(e, t) {
	return t.map(({ product: t, variant: n, copies: r }) => ({
		storeName: e,
		productName: t.name.trim(),
		variantLabel: Ht(n),
		priceCents: n.price_cents,
		...Gt(n),
		compareAtCents: n.compare_at_cents != null && n.compare_at_cents > n.price_cents ? n.compare_at_cents : null,
		sku: n.sku?.trim() || null,
		barcode: n.barcode && W(n.barcode.trim()) ? n.barcode.trim() : null,
		copies: r == null ? Ut(n.quantity, n.unit) : Math.max(0, Math.floor(r))
	}));
}
function Gt(e) {
	let t = e.price_per ?? 1;
	return Ie(t) ? {
		priceUnit: Le(e.unit, t),
		perHundred: {
			cents: Pe(100, e.price_cents, t),
			label: `за 100 ${e.unit}`
		}
	} : {};
}
function Kt(e) {
	return e.flatMap((e) => Array.from({ length: e.copies }, () => e));
}
// src/lib/sessionKeys.ts
var qt = "pos_support_tab";
function Jt() {
	try {
		return globalThis.sessionStorage?.getItem(qt) === "1";
	} catch {
		return !1;
	}
}
function Yt() {
	return Jt() ? sessionStorage : localStorage;
}
// src/lib/attribution.ts
var Xt = "the-live.shop", Zt = "pos_auth";
function Qt() {
	try {
		let e = Yt().getItem(Zt);
		return e ? JSON.parse(e)?.store?.attribution === !0 : !1;
	} catch {
		return !1;
	}
}
// src/components/PriceTagsPrintable.tsx
var $t = 5, en = 14, tn = 16;
function nn(e) {
	return (e / 100).toFixed(2).replace(/\.00$/, "");
}
function rn({ code: e, barModules: t = 40, className: n = "price-tag-barcode", style: r }) {
	if (!W(e)) return null;
	let i = [...e], a = t + tn, o = t + en;
	return /* @__PURE__ */ z("svg", {
		className: n,
		style: r,
		viewBox: `0 0 117 ${a}`,
		preserveAspectRatio: "none",
		role: "img",
		"aria-label": e,
		children: [
			/* @__PURE__ */ R("rect", {
				x: 0,
				y: 0,
				width: 117,
				height: a,
				fill: "#fff"
			}),
			/* @__PURE__ */ R("g", {
				shapeRendering: "crispEdges",
				fill: "#000",
				children: et(e).map(([e, n]) => /* @__PURE__ */ R("rect", {
					x: 11 + e,
					y: 0,
					width: n,
					height: Ze.includes(e) ? t + $t : t
				}, e))
			}),
			/* @__PURE__ */ z("g", {
				fill: "#000",
				fontFamily: "'Courier New', monospace",
				fontSize: 9,
				textAnchor: "middle",
				children: [
					/* @__PURE__ */ R("text", {
						x: 5.5,
						y: o,
						children: i[0]
					}),
					i.slice(1, 7).map((e, t) => /* @__PURE__ */ R("text", {
						x: 14 + t * 7 + 3.5,
						y: o,
						children: e
					}, `l${t}`)),
					i.slice(7).map((e, t) => /* @__PURE__ */ R("text", {
						x: 61 + t * 7 + 3.5,
						y: o,
						children: e
					}, `r${t}`))
				]
			})
		]
	});
}
function an({ tags: e, paperWidth: t = 58, media: n }) {
	if (!e || typeof document > "u") return null;
	let r = Qt();
	if (n?.kind === "sheet") return i(/* @__PURE__ */ R("div", {
		className: "price-tag-print-area",
		"data-media": "sheet",
		children: /* @__PURE__ */ R(dn, {
			tags: e,
			spec: n
		})
	}), document.body);
	if (n?.kind === "label") {
		let t = Tt(n, { attribution: r }), a = Kt(e);
		return i(/* @__PURE__ */ z("div", {
			className: "price-tag-print-area",
			"data-media": "label",
			"data-label": `${t.page.w}x${t.page.h}@${t.rotate}`,
			children: [/* @__PURE__ */ R("style", { children: Ot(t) }), a.map((e, n) => /* @__PURE__ */ R(ln, {
				tag: e,
				layout: t,
				last: n === a.length - 1
			}, n))]
		}), document.body);
	}
	return i(/* @__PURE__ */ R("div", {
		className: "price-tag-print-area",
		"data-paper": t,
		style: st(t),
		children: Kt(e).map((e, t) => /* @__PURE__ */ z("div", {
			className: "price-tag",
			children: [
				/* @__PURE__ */ R("p", {
					className: "price-tag-store",
					children: e.storeName
				}),
				/* @__PURE__ */ R("p", {
					className: "price-tag-name",
					children: e.productName
				}),
				e.variantLabel && /* @__PURE__ */ R("p", {
					className: "price-tag-variant",
					children: e.variantLabel
				}),
				e.compareAtCents != null && /* @__PURE__ */ z("p", {
					className: "price-tag-old",
					children: [nn(e.compareAtCents), " ₴"]
				}),
				/* @__PURE__ */ z("p", {
					className: "price-tag-price",
					children: [
						nn(e.priceCents),
						" ₴",
						e.priceUnit ? `/${e.priceUnit}` : ""
					]
				}),
				e.perHundred && /* @__PURE__ */ z("p", {
					className: "price-tag-per",
					children: [
						nn(e.perHundred.cents),
						" ₴ ",
						e.perHundred.label
					]
				}),
				e.barcode ? /* @__PURE__ */ R(rn, { code: e.barcode }) : /* @__PURE__ */ R("p", {
					className: "price-tag-digits",
					children: "без штрихкоду"
				}),
				e.sku && /* @__PURE__ */ R("p", {
					className: "price-tag-sku",
					children: e.sku
				}),
				r && /* @__PURE__ */ R("p", {
					className: "price-tag-attribution",
					children: "the-live.shop"
				})
			]
		}, t))
	}), document.body);
}
var on = "'Helvetica Neue', Arial, sans-serif", sn = "'Courier New', monospace";
function X(e) {
	return `${Math.round(e * 1e3) / 1e3}mm`;
}
var cn = {
	whiteSpace: "nowrap",
	overflow: "hidden",
	textOverflow: "ellipsis"
};
function ln({ tag: e, layout: t, last: n = !0 }) {
	let { fonts: r, barcode: i } = t, a = t.orientation === "landscape", o = `${nn(e.priceCents)} ₴${e.priceUnit ? `/${e.priceUnit}` : ""}`, s = e.compareAtCents == null ? null : `${nn(e.compareAtCents)} ₴`, c = e.perHundred ? [e.variantLabel, `${nn(e.perHundred.cents)} ₴ ${e.perHundred.label}`].filter(Boolean).join(" · ") : e.variantLabel, l = Mt(t, o, s, e.sku), u = X(J), d = wt;
	return /* @__PURE__ */ R("div", {
		className: "price-label",
		style: {
			position: "relative",
			width: X(t.page.w),
			height: X(t.page.h),
			overflow: "hidden",
			boxSizing: "border-box",
			background: "#fff",
			color: "#000",
			breakAfter: n ? "auto" : "page",
			pageBreakAfter: n ? "auto" : "always"
		},
		children: /* @__PURE__ */ z("div", {
			className: "price-label-body",
			"data-orientation": t.orientation,
			style: {
				position: "absolute",
				left: 0,
				top: X(Et(t)),
				width: X(t.box.w),
				height: X(t.box.h),
				padding: `${X(t.pad.y)} ${X(t.pad.x)}`,
				boxSizing: "border-box",
				transform: Dt(t),
				transformOrigin: "0 0",
				display: "flex",
				flexDirection: "column",
				justifyContent: "space-between",
				fontFamily: on,
				fontSize: X(r.sku),
				lineHeight: d.text,
				textAlign: a ? "left" : "center"
			},
			children: [/* @__PURE__ */ z("div", { children: [
				t.showStore && /* @__PURE__ */ R("p", {
					className: "price-label-store",
					style: {
						...cn,
						margin: `0 0 ${u}`,
						fontSize: X(r.store),
						lineHeight: d.text,
						textTransform: "uppercase",
						letterSpacing: "0.3px"
					},
					children: e.storeName
				}),
				/* @__PURE__ */ R("p", {
					className: "price-label-name",
					style: {
						margin: 0,
						fontSize: X(r.name),
						lineHeight: d.name,
						fontWeight: 700,
						display: "-webkit-box",
						WebkitLineClamp: t.nameLines,
						WebkitBoxOrient: "vertical",
						overflow: "hidden",
						maxHeight: X(t.nameLines * r.name * d.name),
						overflowWrap: "anywhere"
					},
					children: e.productName
				}),
				/* @__PURE__ */ R("p", {
					className: "price-label-variant",
					style: {
						...cn,
						margin: `${u} 0 0`,
						fontSize: X(r.variant),
						lineHeight: d.text,
						minHeight: X(r.variant * d.text)
					},
					children: c
				})
			] }), /* @__PURE__ */ z("div", { children: [
				/* @__PURE__ */ z("div", {
					className: "price-label-row",
					style: {
						display: "flex",
						alignItems: "baseline",
						justifyContent: a ? "space-between" : "center",
						gap: X(1),
						margin: `0 0 ${u}`,
						fontSize: X(l.price),
						lineHeight: d.price
					},
					children: [a && /* @__PURE__ */ R("span", {
						className: "price-label-sku",
						style: {
							...cn,
							flex: "1 1 auto",
							minWidth: 0,
							fontFamily: sn,
							fontSize: X(r.sku)
						},
						children: e.sku ?? ""
					}), /* @__PURE__ */ z("span", {
						style: {
							flex: "none",
							whiteSpace: "nowrap"
						},
						children: [s && /* @__PURE__ */ R("span", {
							className: "price-label-old",
							style: {
								fontSize: X(l.old),
								textDecoration: "line-through",
								marginRight: X(l.old * .4)
							},
							children: s
						}), /* @__PURE__ */ R("span", {
							className: "price-label-price",
							style: { fontWeight: 700 },
							children: o
						})]
					})]
				}),
				/* @__PURE__ */ R("div", {
					style: {
						height: X(i.heightMm),
						display: "flex",
						justifyContent: "center",
						alignItems: "center"
					},
					children: e.barcode ? /* @__PURE__ */ R(rn, {
						code: e.barcode,
						barModules: i.barModules,
						className: "price-label-barcode",
						style: {
							display: "block",
							width: X(i.widthMm),
							height: X(i.heightMm)
						}
					}) : /* @__PURE__ */ R("span", {
						style: {
							fontFamily: sn,
							fontSize: X(r.sku)
						},
						children: "без штрихкоду"
					})
				}),
				t.skuOwnLine && /* @__PURE__ */ R("p", {
					className: "price-label-sku",
					style: {
						...cn,
						margin: `${u} 0 0`,
						fontFamily: sn,
						fontSize: X(r.sku),
						lineHeight: d.text,
						minHeight: X(r.sku * d.text)
					},
					children: e.sku ?? ""
				}),
				t.attributionRoom && /* @__PURE__ */ R("p", {
					className: "price-label-attribution",
					style: {
						...cn,
						margin: `${u} 0 0`,
						fontSize: X(St),
						lineHeight: d.text,
						textAlign: "center"
					},
					children: "the-live.shop"
				})
			] })]
		})
	});
}
var un = "1px dashed #888";
function dn({ tags: e, spec: t }) {
	let n = Rt(t), r = Tt(t, { attribution: Qt() }), i = Kt(e), a = [];
	for (let e = 0; e < i.length; e += n.perSheet) a.push(i.slice(e, e + n.perSheet));
	return /* @__PURE__ */ z(L, { children: [/* @__PURE__ */ R("style", { children: Vt(n) }), a.map((e, t) => {
		let i = t === a.length - 1;
		return /* @__PURE__ */ R("div", {
			className: "price-sheet",
			"data-sheet": t + 1,
			style: {
				position: "relative",
				width: X(n.page.w),
				height: X(n.page.h - 1),
				overflow: "hidden",
				background: "#fff",
				breakAfter: i ? "auto" : "page",
				pageBreakAfter: i ? "auto" : "always"
			},
			children: e.map((e, t) => {
				let i = Bt(n, t);
				return /* @__PURE__ */ z("div", {
					className: "price-sheet-cell",
					style: {
						position: "absolute",
						left: X(i.x),
						top: X(i.y),
						width: X(n.cell.w),
						height: X(n.cell.h)
					},
					children: [/* @__PURE__ */ R(ln, {
						tag: e,
						layout: r
					}), /* @__PURE__ */ R("div", {
						className: "price-sheet-cut",
						"aria-hidden": "true",
						style: {
							position: "absolute",
							left: 0,
							top: 0,
							right: 0,
							bottom: 0,
							boxSizing: "border-box",
							pointerEvents: "none",
							borderRight: un,
							borderBottom: un,
							...i.row === 0 ? { borderTop: un } : {},
							...i.col === 0 ? { borderLeft: un } : {}
						}
					})]
				}, t);
			})
		}, t);
	})] });
}
// src/modules/products/components/MarkdownDialog.tsx
var fn = 300;
function pn(e) {
	let t = Number(e.trim());
	return Number.isInteger(t) && t >= 1 && t <= 99 ? t : null;
}
function mn({ products: n, onClose: i, onApplied: a }) {
	let [o, s] = r(""), [c, l] = r("100"), [u, d] = r(""), [f, p] = r(""), [m, h] = r(null), [_, v] = r(null), [y, b] = r(!1), [x, S] = r(null), C = t(() => n.map((e) => e.id), [n]), w = pn(o);
	e(() => {
		if (w == null) {
			h(null), v(null);
			return;
		}
		let e = !1, t = setTimeout(() => {
			xe({
				product_ids: C,
				percent: w,
				rounding: Number(c),
				ends_on: null,
				name: ""
			}).then((t) => {
				e || (h(t), v(null));
			}).catch((t) => {
				e || (h(null), v(we(t, "Не вдалося порахувати уцінку")));
			});
		}, fn);
		return () => {
			e = !0, clearTimeout(t);
		};
	}, [
		w,
		c,
		C
	]);
	async function T(e) {
		if (e.preventDefault(), !y) {
			if (w == null) S("Вкажіть відсоток знижки від 1 до 99");
			else {
				b(!0), S(null);
				try {
					a(await F({
						product_ids: C,
						percent: w,
						rounding: Number(c),
						ends_on: u || null,
						name: f.trim()
					}));
				} catch (e) {
					S(we(e, "Не вдалося уцінити"));
				} finally {
					b(!1);
				}
			}
		}
	}
	let E = m?.items[0] ?? null, D = m ? Ce(m.skipped) : [], ee = !y && w != null && (m?.items.length ?? 0) > 0;
	return /* @__PURE__ */ z(be, {
		title: "Уцінити",
		description: `Обрано товарів: ${n.length}. Знижка рахується від старої ціни, тож повторна уцінка не подвоюється; стара ціна лишиться закресленою на касі й на цінику.`,
		onClose: i,
		onSubmit: (e) => void T(e),
		size: "md",
		testId: "markdown-dialog",
		footer: /* @__PURE__ */ z(L, { children: [/* @__PURE__ */ R("button", {
			type: "button",
			className: "sq-btn-quiet",
			onClick: i,
			disabled: y,
			children: "Скасувати"
		}), /* @__PURE__ */ R("button", {
			type: "submit",
			className: "pos-btn-primary min-h-11 px-5 rounded-sq text-[15px]",
			disabled: !ee,
			"data-testid": "markdown-apply",
			children: y ? "Уцінюємо…" : m && m.items.length > 0 ? `Уцінити ${m.items.length}` : "Уцінити"
		})] }),
		children: [
			/* @__PURE__ */ z("div", {
				className: "grid gap-4 sm:grid-cols-[120px_minmax(0,1fr)]",
				children: [/* @__PURE__ */ z("label", {
					className: "flex flex-col gap-1.5",
					children: [/* @__PURE__ */ R("span", {
						className: N,
						children: "Знижка, %"
					}), /* @__PURE__ */ R("input", {
						className: "sq-input tabular-nums",
						inputMode: "numeric",
						placeholder: "30",
						value: o,
						onChange: (e) => s(e.target.value),
						required: !0,
						autoFocus: !0
					})]
				}), /* @__PURE__ */ z("div", {
					className: "flex flex-col gap-1.5",
					children: [/* @__PURE__ */ R("span", {
						className: N,
						children: "Округлення нової ціни"
					}), /* @__PURE__ */ R(ce, {
						ariaLabel: "Округлення нової ціни",
						value: c,
						options: I,
						onChange: l
					})]
				})]
			}),
			/* @__PURE__ */ z("div", {
				className: "grid gap-4 sm:grid-cols-2 mt-4",
				children: [/* @__PURE__ */ z("div", {
					className: "flex flex-col gap-1.5",
					children: [/* @__PURE__ */ z("label", {
						className: "flex flex-col gap-1.5",
						children: [/* @__PURE__ */ R("span", {
							className: N,
							children: "Діє до"
						}), /* @__PURE__ */ R("input", {
							type: "date",
							className: "sq-input tabular-nums",
							value: u,
							onChange: (e) => d(e.target.value)
						})]
					}), /* @__PURE__ */ R("p", {
						className: "text-[13px] text-sq-muted",
						children: "Порожньо — поки не завершите вручну. З датою ціни повернуться самі наступного дня."
					})]
				}), /* @__PURE__ */ z("label", {
					className: "flex flex-col gap-1.5",
					children: [/* @__PURE__ */ R("span", {
						className: N,
						children: "Назва (необов’язково)"
					}), /* @__PURE__ */ R("input", {
						className: "sq-input",
						placeholder: w == null ? "Літо −30 %" : `Уцінка −${w} %`,
						value: f,
						maxLength: 80,
						onChange: (e) => p(e.target.value)
					})]
				})]
			}),
			/* @__PURE__ */ R("div", {
				className: "mt-5 rounded-xl bg-sq-sidebar px-4 py-3 text-[15px] space-y-1",
				"data-testid": "markdown-preview",
				children: w == null ? /* @__PURE__ */ R("p", {
					className: "text-sq-muted",
					children: "Вкажіть відсоток — покажемо, що зміниться."
				}) : _ ? /* @__PURE__ */ R("p", {
					className: "text-red-700",
					children: _
				}) : m ? /* @__PURE__ */ z(L, { children: [
					/* @__PURE__ */ R("p", {
						className: "text-sq-text",
						children: m.items.length > 0 ? `Уцінимо ${Se(m.items.length, m.products)}` : "Немає що уцінювати серед обраних"
					}),
					E && /* @__PURE__ */ z("p", {
						className: "text-sq-secondary tabular-nums",
						children: [
							"Наприклад, ",
							E.product_name,
							E.label ? ` · ${E.label}` : "",
							": ",
							g(E.compare_at_after),
							" →",
							" ",
							g(E.price_after)
						]
					}),
					D.length > 0 && /* @__PURE__ */ z("p", {
						className: "text-[13px] text-sq-muted",
						children: ["Пропустимо: ", D.map((e) => `${e.label} — ${e.count}`).join("; ")]
					})
				] }) : /* @__PURE__ */ R("p", {
					className: "text-sq-muted",
					children: "Рахуємо…"
				})
			}),
			x && /* @__PURE__ */ R("p", {
				role: "alert",
				className: "mt-3 rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm",
				children: x
			})
		]
	});
}
// src/modules/products/data/productsApi.ts
function hn(e, t) {
	return f.posRequest("post", "/products/till-home", {
		product_ids: e,
		on: t
	});
}
function gn(e) {
	return f.posRequest("post", `/products/${e}/restore`);
}
// src/modules/products/lib/listNarrow.ts
var _n = {
	ranges: [],
	madeFrom: "",
	madeTo: ""
}, vn = /^([^0-9]*)([0-9]+)$/, yn = 2, bn = 6, xn = 20, Sn = 32, Cn = /^\d{4}-\d{2}-\d{2}$/, wn = 2e3, Tn = /[\s,;]+/;
function En(e) {
	let t = vn.exec((e ?? "").trim());
	return t ? {
		prefix: t[1] ?? "",
		digits: t[2] ?? ""
	} : null;
}
function Dn(e, t) {
	let n = e.replace(/^0+(?=\d)/, ""), r = t.replace(/^0+(?=\d)/, "");
	return n.length === r.length ? n < r ? -1 : +(n > r) : n.length < r.length ? -1 : 1;
}
function On(e) {
	let t = /* @__PURE__ */ new Map();
	for (let n of e) if (n.is_active !== !1) for (let e of n.variants) {
		if (e.is_active === !1) continue;
		let n = En(e.sku);
		if (!n) continue;
		let r = (e.sku ?? "").trim(), i = t.get(n.prefix);
		i ? (i.count += 1, Dn(n.digits, i.firstDigits) < 0 && (i.first = r, i.firstDigits = n.digits), Dn(n.digits, i.lastDigits) > 0 && (i.last = r, i.lastDigits = n.digits)) : t.set(n.prefix, {
			first: r,
			last: r,
			firstDigits: n.digits,
			lastDigits: n.digits,
			count: 1
		});
	}
	return [...t.entries()].filter(([, e]) => e.count >= yn).map(([e, t]) => ({
		prefix: e,
		count: t.count,
		first: t.first,
		last: t.last
	})).sort((e, t) => t.count - e.count || e.prefix.localeCompare(t.prefix)).slice(0, bn);
}
function kn(e) {
	return e.ranges.filter((e) => e.from !== "" || e.to !== "");
}
function An(e) {
	let t = (e.exact ?? "").split(Tn).map(jn).filter((e) => e !== "");
	return [...new Set(t)];
}
function jn(e) {
	return (e ?? "").trim().toLowerCase();
}
function Mn(e) {
	return e.some((e) => e.is_active !== !1 && e.variants.some((e) => e.is_active !== !1 && jn(e.sku) !== ""));
}
function Nn(e) {
	return kn(e).length > 0 || An(e).length > 0 || e.madeFrom !== "" || e.madeTo !== "";
}
function Pn(e) {
	if (!e) return "";
	let t = new Date(e);
	if (Number.isNaN(t.getTime())) return "";
	let n = (e) => String(e).padStart(2, "0");
	return `${t.getFullYear()}-${n(t.getMonth() + 1)}-${n(t.getDate())}`;
}
function Fn(e, t) {
	return Pn(new Date(e.getFullYear(), e.getMonth(), e.getDate() - t).toISOString());
}
function In(e, t) {
	if (t.length === 0) return !0;
	let n = En(e);
	return n ? t.some((e) => e.prefix === n.prefix && (e.from === "" || Dn(n.digits, e.from) >= 0) && (e.to === "" || Dn(n.digits, e.to) <= 0)) : !1;
}
function Ln(e, t) {
	if (t.length === 0) return !0;
	let n = jn(e);
	return n !== "" && t.includes(n);
}
function Rn(e, t) {
	return t.madeFrom === "" && t.madeTo === "" || e !== "" && (t.madeFrom === "" || e >= t.madeFrom) && (t.madeTo === "" || e <= t.madeTo);
}
function zn(e, t) {
	let n = kn(t), r = An(t);
	return e.variants.filter((i) => i.is_active !== !1 && In(i.sku, n) && Ln(i.sku, r) && Rn(Pn(i.created_at ?? e.created_at), t));
}
function Bn(e, t) {
	let n = e.ranges.filter((e) => e.prefix !== t.prefix), r = Vn(t.from), i = Vn(t.to);
	return {
		...e,
		ranges: r === "" && i === "" ? n : [...n, {
			prefix: t.prefix,
			from: r,
			to: i
		}]
	};
}
function Vn(e) {
	return e.replace(/\D+/g, "").slice(0, xn);
}
var Hn = "art", Un = "made", Wn = "sku", Gn = /^(\d*)-(\d*):(.*)$/s, Kn = /^(\d{4}-\d{2}-\d{2})?\.\.(\d{4}-\d{2}-\d{2})?$/;
function qn(e) {
	let t = _n;
	for (let n of e.getAll(Hn)) {
		let e = Gn.exec(n);
		if (!e) continue;
		let [, r = "", i = "", a = ""] = e;
		r.length > xn || i.length > xn || a.length > Sn || /\d/.test(a) || (t = Bn(t, {
			prefix: a,
			from: r,
			to: i
		}));
	}
	let n = Kn.exec(e.get(Un) ?? "");
	n && (t = {
		...t,
		madeFrom: n[1] ?? "",
		madeTo: n[2] ?? ""
	});
	let r = e.get(Wn);
	return r !== null && r.trim() !== "" && (t = {
		...t,
		exact: r.slice(0, wn)
	}), t;
}
function Jn(e, t) {
	let n = new URLSearchParams(e);
	n.delete(Hn), n.delete(Un), n.delete(Wn);
	for (let e of kn(t)) n.append(Hn, `${e.from}-${e.to}:${e.prefix}`);
	let r = Cn.test(t.madeFrom) ? t.madeFrom : "", i = Cn.test(t.madeTo) ? t.madeTo : "";
	(r !== "" || i !== "") && n.set(Un, `${r}..${i}`);
	let a = (t.exact ?? "").slice(0, wn);
	return a.trim() !== "" && n.set(Wn, a), n;
}
// src/modules/products/components/ListNarrowPanel.tsx
var Yn = [
	{
		label: "Сьогодні",
		back: 0
	},
	{
		label: "7 днів",
		back: 6
	},
	{
		label: "30 днів",
		back: 29
	}
];
function Xn({ series: e, narrow: t, onChange: n }) {
	let r = [...e, ...t.ranges.filter((t) => !e.some((e) => e.prefix === t.prefix)).map((e) => ({
		prefix: e.prefix,
		count: 0,
		first: "",
		last: ""
	}))], i = /* @__PURE__ */ new Date();
	return /* @__PURE__ */ z("div", {
		className: "rounded-xl bg-sq-sidebar px-3 py-3 space-y-3",
		"data-testid": "list-narrow",
		children: [
			/* @__PURE__ */ z("div", {
				className: "space-y-2",
				children: [
					/* @__PURE__ */ R("p", {
						className: N,
						children: "Точний артикул"
					}),
					/* @__PURE__ */ R("input", {
						type: "search",
						className: "sq-input !bg-sq-surface w-full max-w-md",
						"aria-label": "Точний артикул",
						placeholder: "Напр. 0000164 або 0000164, т00052",
						autoComplete: "off",
						spellCheck: !1,
						value: t.exact ?? "",
						onChange: (e) => n({
							...t,
							exact: e.target.value
						})
					}),
					/* @__PURE__ */ R("p", {
						className: "text-[13px] text-sq-muted leading-snug",
						children: "Лише товари з таким самим артикулом, не з частиною його. Кілька — через кому або пробіл."
					})
				]
			}),
			r.length > 0 && /* @__PURE__ */ z("div", {
				className: "space-y-2",
				children: [/* @__PURE__ */ R("p", {
					className: "text-[13px] font-semibold text-sq-secondary",
					children: "Артикул"
				}), r.map((e) => {
					let r = t.ranges.find((t) => t.prefix === e.prefix), i = e.prefix === "" ? "лише цифри" : `«${e.prefix}…»`;
					return /* @__PURE__ */ z("div", {
						className: "flex flex-wrap items-center gap-2",
						"data-testid": `narrow-series-${e.prefix}`,
						children: [
							/* @__PURE__ */ R("span", {
								className: "w-44 max-w-full text-[14px] leading-snug",
								children: e.count > 0 ? /* @__PURE__ */ z(L, { children: [/* @__PURE__ */ z("span", {
									className: "tabular-nums",
									children: [
										e.first,
										" … ",
										e.last
									]
								}), /* @__PURE__ */ z("span", {
									className: "block text-[13px] text-sq-muted",
									children: [
										e.count,
										" ",
										P(e.count, "артикул", "артикули", "артикулів")
									]
								})] }) : /* @__PURE__ */ z("span", {
									className: "text-sq-muted",
									children: ["Серія ", i]
								})
							}),
							/* @__PURE__ */ z("label", {
								className: "flex items-center gap-1.5 text-[14px] text-sq-secondary",
								children: ["від", /* @__PURE__ */ R("input", {
									className: "sq-input !bg-sq-surface w-28 tabular-nums",
									inputMode: "numeric",
									"aria-label": `Артикул від, серія ${i}`,
									placeholder: "номер",
									value: r?.from ?? "",
									onChange: (i) => n(Bn(t, {
										prefix: e.prefix,
										from: Vn(i.target.value),
										to: r?.to ?? ""
									}))
								})]
							}),
							/* @__PURE__ */ z("label", {
								className: "flex items-center gap-1.5 text-[14px] text-sq-secondary",
								children: ["до", /* @__PURE__ */ R("input", {
									className: "sq-input !bg-sq-surface w-28 tabular-nums",
									inputMode: "numeric",
									"aria-label": `Артикул до, серія ${i}`,
									placeholder: "останній",
									value: r?.to ?? "",
									onChange: (i) => n(Bn(t, {
										prefix: e.prefix,
										from: r?.from ?? "",
										to: Vn(i.target.value)
									}))
								})]
							})
						]
					}, e.prefix);
				})]
			}),
			/* @__PURE__ */ z("div", {
				className: "space-y-2",
				children: [
					/* @__PURE__ */ R("p", {
						className: N,
						children: "Коли завели в програму"
					}),
					/* @__PURE__ */ z("div", {
						className: "flex flex-wrap items-center gap-2",
						children: [
							/* @__PURE__ */ z("label", {
								className: "flex items-center gap-1.5 text-[14px] text-sq-secondary",
								children: ["від", /* @__PURE__ */ R("input", {
									type: "date",
									className: "sq-input !bg-sq-surface w-44",
									"aria-label": "Заведено від",
									value: t.madeFrom,
									onChange: (e) => n({
										...t,
										madeFrom: e.target.value
									})
								})]
							}),
							/* @__PURE__ */ z("label", {
								className: "flex items-center gap-1.5 text-[14px] text-sq-secondary",
								children: ["до", /* @__PURE__ */ R("input", {
									type: "date",
									className: "sq-input !bg-sq-surface w-44",
									"aria-label": "Заведено до",
									value: t.madeTo,
									onChange: (e) => n({
										...t,
										madeTo: e.target.value
									})
								})]
							}),
							Yn.map((e) => /* @__PURE__ */ R("button", {
								type: "button",
								className: "sq-btn-quiet",
								onClick: () => n({
									...t,
									madeFrom: Fn(i, e.back),
									madeTo: ""
								}),
								children: e.label
							}, e.label))
						]
					}),
					/* @__PURE__ */ R("p", {
						className: "text-[13px] text-sq-muted leading-snug",
						children: "Рахується і нова картка, і розмір чи колір, доданий у стару."
					})
				]
			})
		]
	});
}
// src/lib/priceTagMedia.ts
var Zn = [
	0,
	90,
	180,
	270
], Qn = {
	min: 20,
	max: 110
}, $n = {
	min: 15,
	max: 200
}, er = [
	{
		widthMm: 40,
		heightMm: 25
	},
	{
		widthMm: 43,
		heightMm: 25
	},
	{
		widthMm: 40,
		heightMm: 30
	},
	{
		widthMm: 58,
		heightMm: 30
	},
	{
		widthMm: 58,
		heightMm: 40
	},
	{
		widthMm: 58,
		heightMm: 60
	},
	{
		widthMm: 70,
		heightMm: 40
	}
], tr = {
	widthMm: 58,
	heightMm: 40,
	rotate: 0
}, nr = {
	kind: "roll",
	paper: 58,
	label: tr
}, rr = "pos.priceTagPaperWidth", ir = "pos.priceTagMedia";
function ar(e, t, n) {
	if (e == null || e === "") return n;
	let r = typeof e == "number" ? e : Number(e);
	if (!Number.isFinite(r)) return n;
	let i = Math.round(r * 2) / 2;
	return Math.min(t.max, Math.max(t.min, i));
}
function Z(e) {
	return String(e).replace(".", ",");
}
function or(e) {
	let t = e && typeof e == "object" ? e : {}, n = Number(t.rotate);
	return {
		widthMm: ar(t.widthMm, Qn, tr.widthMm),
		heightMm: ar(t.heightMm, $n, tr.heightMm),
		rotate: Zn.includes(n) ? n : 0
	};
}
function sr(e, t) {
	let n = t === "80" ? 80 : 58;
	if (!e) return {
		...nr,
		paper: n
	};
	try {
		let t = JSON.parse(e);
		return {
			kind: t.kind === "label" ? "label" : "roll",
			paper: t.paper === 80 || t.paper === "80" ? 80 : t.paper === 58 ? 58 : n,
			label: or(t.label)
		};
	} catch {
		return {
			...nr,
			paper: n
		};
	}
}
function cr(e) {
	return e.kind === "label" ? {
		kind: "label",
		...or(e.label)
	} : {
		kind: "roll",
		paper: e.paper
	};
}
function lr(e) {
	return {
		kind: "sheet",
		...or(e.label)
	};
}
function ur() {
	try {
		return sr(localStorage.getItem(ir), localStorage.getItem(rr));
	} catch {
		return nr;
	}
}
function dr(e) {
	try {
		localStorage.setItem(ir, JSON.stringify(e)), localStorage.setItem(rr, String(e.paper));
	} catch {}
}
var fr = {
	printer: null,
	headDots: 576,
	gapMm: 2,
	cutterMm: 13,
	offsetMm: 0,
	fullHeight: !1
}, pr = {
	min: 0,
	max: 20
}, mr = {
	min: 0,
	max: 40
}, hr = {
	min: -40,
	max: 40
}, gr = {
	min: 0,
	max: 100
}, _r = "pos.priceLabelPrinter";
function vr(e, t, n) {
	if (e == null || e === "") return n;
	let r = typeof e == "number" ? e : Number(String(e).replace(",", "."));
	return Number.isFinite(r) ? Math.min(t.max, Math.max(t.min, Math.round(r * 10) / 10)) : n;
}
function yr(e) {
	let t = e && typeof e == "object" ? e : {}, n = fr;
	return {
		printer: typeof t.printer == "string" && t.printer.trim() !== "" ? t.printer : null,
		headDots: Number(t.headDots) === 384 ? 384 : 576,
		gapMm: vr(t.gapMm, pr, n.gapMm),
		cutterMm: vr(t.cutterMm, mr, n.cutterMm),
		offsetMm: vr(t.offsetMm, hr, n.offsetMm),
		fullHeight: t.fullHeight === !0
	};
}
function br() {
	try {
		let e = localStorage.getItem(_r);
		return e ? yr(JSON.parse(e)) : fr;
	} catch {
		return fr;
	}
}
function xr(e) {
	try {
		localStorage.setItem(_r, JSON.stringify(e));
	} catch {}
}
function Sr(e) {
	return Math.round(e * 8);
}
function Cr(e, t) {
	let n = t.cutterMm - t.gapMm / 2, r = Math.max(0, Math.round(n * 100) / 100), i = Math.max(0, -n), a = (e.heightMm + t.gapMm) * 8;
	if (t.fullHeight && r > 0 && r < e.heightMm) return {
		ok: !0,
		frame: {
			spec: {
				widthMm: e.widthMm,
				heightMm: e.heightMm,
				rotate: e.rotate
			},
			topStripMm: r,
			stripRows: Sr(r),
			leadRows: 0,
			contentRows: Sr(e.heightMm),
			pitchDots: a,
			ahead: !0
		}
	};
	let o = Math.round((e.heightMm - r) * 100) / 100;
	return o < $n.min ? {
		ok: !1,
		reason: "too_short",
		topStripMm: r,
		leftMm: o
	} : {
		ok: !0,
		frame: {
			spec: {
				widthMm: e.widthMm,
				heightMm: o,
				rotate: e.rotate
			},
			topStripMm: r,
			stripRows: Sr(r),
			leadRows: Sr(i),
			contentRows: Sr(o),
			pitchDots: a,
			ahead: !1
		}
	};
}
function wr(e, t) {
	return Math.round((t + 1) * e.pitchDots) - Math.round(t * e.pitchDots);
}
function Tr(e, t) {
	return Math.max(0, wr(e, t) - e.leadRows - e.contentRows);
}
function Er(e, t) {
	return Math.round((t.headDots - e * 8) / 2 + t.offsetMm * 8);
}
function Dr(e, t, n, r, i) {
	let a = r === 90 || r === 270, o = a ? n : t, s = a ? t : n, c = i.leadRows ?? 0, l = i.threshold ?? 170, u = Math.ceil(i.headDots / 8), d = c + s, f = new Uint8Array(u * d);
	for (let a = 0; a < s; a += 1) for (let s = 0; s < o; s += 1) {
		let o = s + i.leftDots;
		if (o < 0 || o >= i.headDots) continue;
		let d, p;
		switch (r) {
			case 90:
				d = a, p = n - 1 - s;
				break;
			case 180:
				d = t - 1 - s, p = n - 1 - a;
				break;
			case 270:
				d = t - 1 - a, p = s;
				break;
			default: d = s, p = a;
		}
		let m = (p * t + d) * 4, h = e[m + 3] / 255;
		(.299 * e[m] + .587 * e[m + 1] + .114 * e[m + 2]) * h + 255 * (1 - h) < l && (f[(c + a) * u + (o >> 3)] |= 128 >> (o & 7));
	}
	return {
		widthDots: u * 8,
		rows: d,
		data: f
	};
}
function Or(e, t, n, r, i) {
	if (!e.ahead) {
		if (!n) throw Error("a plain label job needs its picture");
		return {
			rows: n.rows,
			data: n.data,
			feedRows: Tr(e, t)
		};
	}
	let a = Math.ceil(i / 8), o = Math.min(e.stripRows, e.contentRows), s = Math.max(wr(e, t), e.contentRows), c = new Uint8Array(s * a);
	return n && c.set(n.data.subarray(o * a, e.contentRows * a), 0), r && c.set(r.data.subarray(0, o * a), (s - o) * a), {
		rows: s,
		data: c,
		feedRows: 0
	};
}
function kr(e, t) {
	let n = Math.max(1, Math.min(3, Math.floor(t / 117)));
	return {
		moduleDots: n,
		widthDots: 117 * n,
		bars: et(e).map(([e, t]) => ({
			x: (11 + e) * n,
			w: t * n,
			guard: Ze.includes(e)
		})),
		tooSmall: n < 2
	};
}
function Ar(e) {
	let t = "", n = 32768;
	for (let r = 0; r < e.length; r += n) t += String.fromCharCode(...e.subarray(r, r + n));
	return btoa(t);
}
async function jr(e, t = {}, n) {
	return window.__TAURI_INTERNALS__.invoke(e, t, n);
}
// src/lib/triggerPrint.ts
var Mr = typeof navigator < "u" && /mac/i.test(navigator.platform || navigator.userAgent);
function Nr() {
	Mr ? jr("print_webview").catch(() => window.print()) : window.print();
}
// src/lib/labelPaint.ts
var Pr = "'Helvetica Neue', Arial, sans-serif", Fr = "'Courier New', monospace", Ir = "…", Lr = 16, Rr = 9 / Lr, zr = 14 / Lr, Br = 5 / Lr;
function Vr(e) {
	return (e / 100).toFixed(2).replace(/\.00$/, "");
}
function Hr(e, t, n) {
	if (e === "" || n(e) <= t) return e;
	let r = [...e], i = 0, a = r.length;
	for (; i < a;) {
		let e = Math.ceil((i + a) / 2);
		n(r.slice(0, e).join("").trimEnd() + Ir) <= t ? i = e : a = e - 1;
	}
	return i === 0 ? "" : r.slice(0, i).join("").trimEnd() + Ir;
}
function Ur(e, t, n, r) {
	let i = e.trim().split(/\s+/).filter(Boolean), a = [], o = "", s = 0;
	for (; s < i.length;) {
		let e = i[s], c = o ? `${o} ${e}` : e;
		if (r(c) <= t) {
			o = c, s += 1;
			continue;
		}
		if (o) {
			if (a.push(o), o = "", a.length === n) break;
			continue;
		}
		let l = [...e], u = 1;
		for (; u < l.length && r(l.slice(0, u + 1).join("")) <= t;) u += 1;
		if (a.push(l.slice(0, u).join("")), i[s] = l.slice(u).join(""), i[s] === "" && (s += 1), a.length === n) break;
	}
	o && a.length < n && (a.push(o), o = "");
	let c = [o, ...i.slice(s)].filter(Boolean).join(" ");
	if (c && a.length > 0) {
		let e = a.length - 1;
		a[e] = Hr(`${a[e]} ${c}`, t, r);
	}
	return a;
}
function Q(e, t, n, r = !1) {
	e.font = `${r ? "700 " : ""}${t}px ${n}`;
}
function Wr(e, t, n, r) {
	let i = e.measureText("0"), a = i.fontBoundingBoxAscent || r * .9;
	return t + (n - (a + (i.fontBoundingBoxDescent || r * .21))) / 2 + a;
}
function Gr(e, t, n) {
	let r = (e) => e * 8, i = Sr(n.box.w), a = Sr(n.box.h);
	e.width = i, e.height = a;
	let o = e.getContext("2d");
	if (!o) throw Error("canvas 2d context is not available");
	o.fillStyle = "#fff", o.fillRect(0, 0, i, a), o.fillStyle = "#000", o.textBaseline = "alphabetic";
	let { fonts: s, barcode: c } = n, l = wt, u = n.orientation === "landscape", d = r(n.pad.x), f = r(n.pad.y), p = i - 2 * d, m = r(J), h = (e) => o.measureText(e).width, g = u ? d : i / 2, _ = u ? "left" : "center";
	function v(e, t, n, r) {
		o.textAlign = _, o.fillText(e, g, Wr(o, t, r, n));
	}
	let y = `${Vr(t.priceCents)} ₴${t.priceUnit ? `/${t.priceUnit}` : ""}`, b = t.compareAtCents == null ? null : `${Vr(t.compareAtCents)} ₴`, x = Mt(n, y, b, t.sku), S = r(x.price), C = r(x.old), w = r(s.sku), T = r(St), E = S * l.price, D = r(c.heightMm), ee = E + m + D + (n.skuOwnLine ? m + w * l.text : 0) + (n.attributionRoom ? m + T * l.text : 0), O = a - f - ee;
	o.save(), o.beginPath(), o.rect(0, 0, i, Math.max(0, O)), o.clip();
	let k = f;
	if (n.showStore) {
		let e = r(s.store);
		Q(o, e, Pr), v(Hr(t.storeName.toUpperCase(), p, h), k, e, e * l.text), k += e * l.text + m;
	}
	{
		let e = r(s.name);
		Q(o, e, Pr, !0);
		for (let r of Ur(t.productName, p, n.nameLines, h)) v(r, k, e, e * l.name), k += e * l.name;
	}
	{
		let e = t.perHundred ? [t.variantLabel, `${Vr(t.perHundred.cents)} ₴ ${t.perHundred.label}`].filter(Boolean).join(" · ") : t.variantLabel, n = r(s.variant);
		k += m, Q(o, n, Pr), e && v(Hr(e, p, h), k, n, n * l.text);
	}
	o.restore(), Q(o, S, Pr, !0);
	let te = h(y), ne = Wr(o, O, E, S), A = 0;
	b && (Q(o, C, Pr), A = h(b) + C * .4);
	let re = A + te, ie = u ? i - d - re : (i - re) / 2;
	if (b) {
		Q(o, C, Pr), o.textAlign = "left", o.fillText(b, ie, ne);
		let e = Math.max(1, Math.round(C * .08));
		o.fillRect(Math.round(ie), Math.round(ne - C * .32), Math.round(A - C * .4), e);
	}
	Q(o, S, Pr, !0), o.textAlign = "left", o.fillText(y, ie + A, ne), u && t.sku && (Q(o, w, Fr), o.textAlign = "left", o.fillText(Hr(t.sku, Math.max(0, p - re - r(1)), h), d, ne)), O += E + m;
	let j = !1;
	if (t.barcode) {
		let e = kr(t.barcode, Math.floor(p));
		j = e.tooSmall;
		let n = Math.round((i - e.widthDots) / 2), a = Math.round(O), s = Math.max(1, Math.round(r(c.barMm))), l = Math.max(0, D - s), u = s + Math.round(l * Br);
		for (let t of e.bars) o.fillRect(n + t.x, a, t.w, t.guard ? u : s);
		let d = e.moduleDots, f = Math.min(l * Rr, d * 11);
		if (f >= 6) {
			let e = [...t.barcode], r = a + s + l * zr;
			Q(o, f, Fr), o.textAlign = "center", o.fillText(e[0], n + 5.5 * d, r), e.slice(1, 7).forEach((e, t) => {
				o.fillText(e, n + (14 + t * 7 + 3.5) * d, r);
			}), e.slice(7).forEach((e, t) => {
				o.fillText(e, n + (61 + t * 7 + 3.5) * d, r);
			});
		}
	} else Q(o, w, Fr), o.textAlign = "center", o.fillText("без штрихкоду", i / 2, Wr(o, O + (D - w * l.text) / 2, w * l.text, w));
	return O += D, n.skuOwnLine && (O += m, Q(o, w, Fr), t.sku && v(Hr(t.sku, p, h), O, w, w * l.text), O += w * l.text), n.attributionRoom && (O += m, Q(o, T, Pr), o.textAlign = "center", o.fillText(Xt, i / 2, Wr(o, O, T * l.text, T))), { barcodeTooSmall: j };
}
function Kr(e, t, n, r) {
	let i = document.createElement("canvas");
	return Gr(i, e, t), Dr(i.getContext("2d").getImageData(0, 0, i.width, i.height).data, i.width, i.height, t.rotate, {
		headDots: r.headDots,
		leftDots: r.leftDots,
		leadRows: n.leadRows
	});
}
// src/modules/products/lib/labelPrint.ts
function qr(e, t, n = {}) {
	let r = Cr(e, t);
	if (!r.ok) return r;
	let i = Tt(r.frame.spec, n), a = Math.floor((i.box.w - 2 * i.pad.x) * 8), o = [];
	return kr("2900000000018", a).tooSmall && o.push("barcode_small"), i.warnings.includes("cramped") && o.push("cramped"), {
		ok: !0,
		plan: {
			frame: r.frame,
			layout: i,
			leftDots: Er(e.widthMm, t),
			headDots: t.headDots,
			warnings: o
		}
	};
}
function Jr(e, t) {
	return Kr(e, t.layout, t.frame, {
		headDots: t.headDots,
		leftDots: t.leftDots
	});
}
function Yr(e) {
	return Math.round(600 + e.pitchDots / 8 / 60 * 1e3);
}
var Xr = (e) => new Promise((t) => setTimeout(t, e));
async function Zr(e, t, n, r = {}) {
	let i = Kt(t), a = r.pause ?? Xr, { frame: o } = n, s = /* @__PURE__ */ new Map(), c = (e) => {
		if (!e) return null;
		let t = s.get(e);
		return t || (t = Jr(e, n), s.set(e, t)), t;
	}, l = /* @__PURE__ */ new Map(), u = (e) => {
		let t = l.get(e);
		return t === void 0 && (t = Ar(e), l.set(e, t)), t;
	}, d = +!!o.ahead, f = i.length === 0 ? 0 : i.length + d, p = 0;
	for (let t = 0; t < f && !r.shouldStop?.(); t += 1) {
		let s = Or(o, t, c(i[t - d]), c(i[t - d + 1]), n.headDots);
		await x(e, {
			width_dots: Math.ceil(n.headDots / 8) * 8,
			rows: s.rows,
			data: u(s.data),
			feed_rows: s.feedRows,
			cut: !0
		}), t >= d && (p += 1, r.onProgress?.(p, i.length)), t < f - 1 && await a(Yr(o));
	}
	return p;
}
function Qr(e, t) {
	let n = Math.min(gr.max, Math.max(gr.min, t));
	return x(e.printer, {
		width_dots: Math.ceil(e.headDots / 8) * 8,
		rows: 0,
		data: "",
		feed_rows: Sr(n),
		cut: !0
	});
}
// src/modules/products/components/LabelPrinterSettings.tsx
var $r = [{
	value: "576",
	label: "80 мм"
}, {
	value: "384",
	label: "58 мм"
}], ei = 96 / 25.4, ti = {
	w: 230,
	h: 210
};
function ni(e) {
	let t = Number(e.replace(",", ".").trim());
	return e.trim() !== "" && Number.isFinite(t) ? t : null;
}
function ri({ label: t, hint: i, value: a, range: o, onChange: s }) {
	let [c, l] = r(Z(a)), u = n(a);
	return e(() => {
		u.current !== a && (u.current = a, l(Z(a)));
	}, [a]), /* @__PURE__ */ z("label", {
		className: "block",
		children: [
			/* @__PURE__ */ R("span", {
				className: "block text-[13px] text-sq-secondary mb-1",
				children: t
			}),
			/* @__PURE__ */ R("input", {
				type: "text",
				inputMode: "decimal",
				value: c,
				"aria-label": t,
				className: "sq-input w-24 text-right tabular-nums",
				onChange: (e) => {
					l(e.target.value);
					let t = ni(e.target.value);
					t != null && t >= o.min && t <= o.max && (u.current = Math.round(t * 10) / 10, s(t));
				},
				onBlur: () => l(Z(a))
			}),
			i && /* @__PURE__ */ R("span", {
				className: "block text-[12px] text-sq-muted mt-1 leading-snug max-w-[13rem]",
				children: i
			})
		]
	});
}
function ii({ label: t, plan: i, sample: a }) {
	let o = n(null), [s, c] = r(!1), l = Math.min(1, ti.w / (t.widthMm * ei), ti.h / (t.heightMm * ei)), u = i.ok ? i.plan : null;
	e(() => {
		let e = o.current;
		if (e && u) try {
			let n = Jr(a, u), r = Math.round(t.widthMm * 8);
			e.width = r, e.height = n.rows;
			let i = e.getContext("2d");
			if (!i) throw Error("no canvas");
			let o = i.createImageData(r, n.rows), s = n.widthDots / 8;
			for (let e = 0; e < n.rows; e += 1) for (let t = 0; t < r; t += 1) {
				let i = t + u.leftDots, a = i >= 0 && i < u.headDots, c = a && n.data[e * s + (i >> 3)] & 128 >> (i & 7) ? 0 : a ? 255 : 214, l = (e * r + t) * 4;
				o.data[l] = c, o.data[l + 1] = c, o.data[l + 2] = c, o.data[l + 3] = 255;
			}
			i.putImageData(o, 0, 0), c(!1);
		} catch {
			c(!0);
		}
	}, [
		u,
		a,
		t.widthMm
	]);
	let d = t.widthMm * ei * l, f = t.heightMm * ei * l, p = u && !u.frame.ahead ? u.frame.topStripMm * ei * l : 0;
	return /* @__PURE__ */ z("figure", {
		className: "shrink-0 flex flex-col items-center",
		"aria-label": "Попередній вигляд наліпки",
		children: [
			/* @__PURE__ */ R("figcaption", {
				className: "text-[12px] text-sq-muted mb-1.5",
				children: "↑ цей край виходить із принтера першим"
			}),
			/* @__PURE__ */ R("div", {
				"data-testid": "label-dots-preview",
				className: "ring-1 ring-sq-divider rounded-[3px] overflow-hidden bg-white shadow-[0_1px_4px_rgba(0,0,0,.08)] flex flex-col",
				style: {
					width: d,
					height: f
				},
				children: u && /* @__PURE__ */ z(L, { children: [/* @__PURE__ */ R("div", {
					className: "shrink-0 grid place-items-center text-[10px] leading-none text-sq-muted bg-sq-sidebar",
					style: { height: p },
					children: p >= 14 && "сюди голівка не дістає"
				}), /* @__PURE__ */ R("canvas", {
					ref: o,
					className: "block",
					style: {
						width: d,
						height: f - p,
						imageRendering: "pixelated"
					}
				})] })
			}),
			/* @__PURE__ */ z("p", {
				className: "text-[12px] text-sq-muted mt-1.5 tabular-nums",
				children: [
					Z(t.widthMm),
					" × ",
					Z(t.heightMm),
					" мм",
					u && (u.frame.ahead ? ", друк — на всю висоту" : `, друк — нижні ${Z(u.frame.spec.heightMm)} мм`)
				]
			}),
			s && /* @__PURE__ */ R("p", {
				className: "text-[12px] text-amber-700 mt-1",
				children: "Не вдалося намалювати наліпку"
			})
		]
	});
}
function ai({ value: e, onChange: t, printers: n, plan: i, busy: a, onFeedAndCut: o }) {
	let [s, c] = r(0), l = (n) => t(yr({
		...e,
		...n
	})), u = (n ?? []).map((e) => e.name), d = e.printer && !u.includes(e.printer) ? [e.printer, ...u] : u;
	return /* @__PURE__ */ z("div", {
		className: "space-y-3.5",
		children: [/* @__PURE__ */ z("label", {
			className: "block",
			children: [
				/* @__PURE__ */ R("span", {
					className: "block text-[13px] font-semibold text-sq-secondary mb-1.5",
					children: "Як друкувати наліпки"
				}),
				/* @__PURE__ */ z("select", {
					className: "sq-input max-w-sm",
					"aria-label": "Як друкувати наліпки",
					value: e.printer ?? "",
					onChange: (e) => l({ printer: e.target.value || null }),
					children: [/* @__PURE__ */ R("option", {
						value: "",
						children: "Через вікно друку"
					}), d.map((e) => /* @__PURE__ */ z("option", {
						value: e,
						children: ["Одразу на принтер: ", e]
					}, e))]
				}),
				n === null && /* @__PURE__ */ R("span", {
					className: "block text-[12px] text-sq-muted mt-1",
					children: "Шукаю принтери…"
				}),
				n !== null && n.length === 0 && /* @__PURE__ */ R("span", {
					className: "block text-[12px] text-sq-muted mt-1",
					children: "Система не показала жодного принтера."
				})
			]
		}), e.printer && /* @__PURE__ */ z(L, { children: [
			/* @__PURE__ */ R("p", {
				className: "text-[13px] text-sq-secondary leading-snug",
				children: "Чековий принтер із рулоном наліпок: без вікна друку, кожна наліпка — окреме завдання, після кожної — відріз. Датчика проміжку такий принтер не має, тож стрічку він відміряє сам: наліпка плюс проміжок."
			}),
			/* @__PURE__ */ z("div", {
				className: "flex flex-wrap items-start gap-x-4 gap-y-3",
				children: [
					/* @__PURE__ */ z("div", { children: [/* @__PURE__ */ R("p", {
						className: "text-[13px] text-sq-secondary mb-1",
						children: "Принтер"
					}), /* @__PURE__ */ R(ce, {
						ariaLabel: "Ширина принтера",
						value: String(e.headDots),
						options: $r,
						onChange: (e) => l({ headDots: e === "384" ? 384 : 576 })
					})] }),
					/* @__PURE__ */ R(ri, {
						label: "Проміжок між наліпками, мм",
						hint: "Зріз щоразу з'їжджає на наступну наліпку — зменште; на щойно надруковану — збільште.",
						value: e.gapMm,
						range: pr,
						onChange: (e) => l({ gapMm: e })
					}),
					/* @__PURE__ */ R(ri, {
						label: "Від голівки до ножа, мм",
						hint: "Низ цінника не вміщається на наліпку — збільште; унизу порожньо — зменште.",
						value: e.cutterMm,
						range: mr,
						onChange: (e) => l({ cutterMm: e })
					}),
					/* @__PURE__ */ R(ri, {
						label: "Зсув по ширині, мм",
						hint: "Плюс — правіше, мінус — лівіше.",
						value: e.offsetMm,
						range: hr,
						onChange: (e) => l({ offsetMm: e })
					})
				]
			}),
			i && !i.ok && /* @__PURE__ */ z("p", {
				className: "rounded-xl bg-amber-50 text-amber-800 px-4 py-2.5 text-sm",
				role: "alert",
				children: [
					"Наліпка закоротка для такого друку: верхні ",
					Z(i.topStripMm),
					" мм голівка не дістає, для цінника лишається ",
					Z(Math.max(0, i.leftMm)),
					" мм. Увімкніть «На всю висоту наліпки» нижче або візьміть вищу наліпку."
				]
			}),
			i?.ok && !i.plan.frame.ahead && i.plan.frame.topStripMm > 0 && /* @__PURE__ */ z("p", {
				className: "text-[13px] text-sq-secondary leading-snug",
				children: [
					"Верхні ",
					Z(i.plan.frame.topStripMm),
					" мм кожної наліпки лишаються порожні: ніж стоїть далі за голівку, і коли він ріже проміжок, голівка вже на наступній наліпці. Цінник розкладено на решту висоти."
				]
			}),
			/* @__PURE__ */ z("label", {
				className: "flex items-start gap-2.5 cursor-pointer",
				children: [/* @__PURE__ */ R("input", {
					type: "checkbox",
					className: "mt-1 w-4 h-4 shrink-0 accent-[rgb(var(--sq-blue-rgb))]",
					checked: e.fullHeight,
					onChange: (e) => l({ fullHeight: e.target.checked })
				}), /* @__PURE__ */ z("span", { children: [/* @__PURE__ */ R("span", {
					className: "block text-[15px] text-sq-text",
					children: "На всю висоту наліпки"
				}), /* @__PURE__ */ R("span", {
					className: "block text-[13px] text-sq-secondary leading-snug",
					children: "Верх наступної наліпки принтер друкує ще до відрізу попередньої, тож смуга під ножем не пропадає. Натомість перша наліпка кожного запуску виходить порожня: її верх голівку вже проминув."
				})] })]
			}),
			/* @__PURE__ */ z("div", {
				className: "rounded-xl bg-sq-sidebar px-4 py-3 space-y-2.5",
				children: [
					/* @__PURE__ */ R("p", {
						className: "text-[13px] font-semibold text-sq-secondary",
						children: "Виставити рулон"
					}),
					/* @__PURE__ */ z("div", {
						className: "flex flex-wrap items-end gap-2",
						children: [/* @__PURE__ */ R(ri, {
							label: "Подати, мм",
							value: s,
							range: gr,
							onChange: (e) => c(Math.round(e * 10) / 10)
						}), /* @__PURE__ */ R("button", {
							type: "button",
							className: "sq-btn-quiet !min-h-11",
							disabled: a,
							onClick: () => o(s),
							children: "Подати й відрізати"
						})]
					}),
					/* @__PURE__ */ z("ol", {
						className: "text-[13px] text-sq-secondary leading-snug list-decimal pl-5 space-y-1",
						children: [
							/* @__PURE__ */ R("li", { children: "«Подати й відрізати» з 0 мм — зріз покаже, де ніж. Виміряйте від зрізу до середини найближчого проміжку, впишіть і натисніть ще раз: зріз стане в проміжок." }),
							/* @__PURE__ */ R("li", { children: "«Пробний друк» — одна наліпка. Якщо цінник сидить не там, поправте цифри вище." }),
							/* @__PURE__ */ R("li", { children: "Надрукуйте п'ять підряд. Якщо зріз потроху сповзає — змініть проміжок на стільки, на скільки він сповзає за одну наліпку." })
						]
					})
				]
			})
		] })]
	});
}
// src/modules/products/components/LabelSettings.tsx
var oi = "inline-flex items-center min-h-9 px-3 rounded-[10px] text-[15px] tabular-nums transition-colors bg-sq-blue/[0.08] ring-2 ring-inset ring-sq-blue text-sq-blue font-semibold", si = "inline-flex items-center min-h-9 px-3 rounded-[10px] text-[15px] tabular-nums transition-colors bg-sq-surface ring-1 ring-inset ring-sq-divider text-sq-text font-medium hover:bg-sq-sidebar", ci = Zn.map((e) => ({
	value: String(e),
	label: `${e}°`
})), li = 96 / 25.4, ui = {
	w: 230,
	h: 210
}, di = {
	barcode_small: "Штрихкод на наліпці такої ширини виходить дрібнішим за стандарт — сканер може його не прочитати. Візьміть ширшу наліпку або спробуйте поворот на 90°.",
	cramped: "Не все вміщається на наліпку цього розміру — низ цінника може обрізатися."
};
function fi(e) {
	let t = Number(e.replace(",", ".").trim());
	return e.trim() !== "" && Number.isFinite(t) ? t : null;
}
function pi({ value: e, onChange: t, sample: n, direct: i = null }) {
	let [a, o] = r(Z(e.widthMm)), [s, c] = r(Z(e.heightMm)), l = Tt(e, { attribution: Qt() }), u = Math.min(1, ui.w / (l.page.w * li), ui.h / (l.page.h * li)), d = i ? i.ok ? i.plan.warnings : [] : l.warnings;
	function f(n) {
		let r = or({
			...e,
			...n
		});
		return t(r), r;
	}
	function p(e, t) {
		let n = f({
			widthMm: e,
			heightMm: t
		});
		o(Z(n.widthMm)), c(Z(n.heightMm));
	}
	function m(e, t) {
		(e === "widthMm" ? o : c)(t);
		let n = fi(t), r = e === "widthMm" ? Qn : $n;
		n != null && n >= r.min && n <= r.max && f({ [e]: n });
	}
	function h() {
		let t = f({
			widthMm: fi(a) ?? e.widthMm,
			heightMm: fi(s) ?? e.heightMm
		});
		o(Z(t.widthMm)), c(Z(t.heightMm));
	}
	function g() {
		p(e.heightMm, e.widthMm);
	}
	return /* @__PURE__ */ z("div", {
		className: "flex flex-wrap gap-x-6 gap-y-4",
		children: [
			/* @__PURE__ */ z("div", {
				className: "flex-1 min-w-[260px] space-y-3.5",
				children: [
					/* @__PURE__ */ z("div", { children: [/* @__PURE__ */ R("p", {
						className: "text-[13px] font-semibold text-sq-secondary mb-1.5",
						children: "Розмір наліпки, мм"
					}), /* @__PURE__ */ R("div", {
						className: "flex flex-wrap gap-1.5",
						role: "group",
						"aria-label": "Готові розміри",
						children: er.map((t) => {
							let n = t.widthMm === e.widthMm && t.heightMm === e.heightMm;
							return /* @__PURE__ */ z("button", {
								type: "button",
								"aria-pressed": n,
								className: n ? oi : si,
								onClick: () => p(t.widthMm, t.heightMm),
								children: [
									t.widthMm,
									"×",
									t.heightMm
								]
							}, `${t.widthMm}x${t.heightMm}`);
						})
					})] }),
					/* @__PURE__ */ z("div", {
						className: "flex flex-wrap items-end gap-2",
						children: [
							/* @__PURE__ */ z("label", {
								className: "block",
								children: [/* @__PURE__ */ R("span", {
									className: "block text-[13px] text-sq-secondary mb-1",
									children: "Ширина — поперек стрічки"
								}), /* @__PURE__ */ R("input", {
									type: "text",
									inputMode: "decimal",
									value: a,
									onChange: (e) => m("widthMm", e.target.value),
									onBlur: h,
									"aria-label": "Ширина наліпки, мм",
									className: "sq-input w-24 text-right tabular-nums"
								})]
							}),
							/* @__PURE__ */ R("button", {
								type: "button",
								onClick: g,
								className: "sq-btn-quiet !min-h-11 !px-3",
								"aria-label": "Поміняти ширину й висоту",
								title: "Поміняти ширину й висоту",
								children: "⇄"
							}),
							/* @__PURE__ */ z("label", {
								className: "block",
								children: [/* @__PURE__ */ R("span", {
									className: "block text-[13px] text-sq-secondary mb-1",
									children: "Висота — вздовж стрічки"
								}), /* @__PURE__ */ R("input", {
									type: "text",
									inputMode: "decimal",
									value: s,
									onChange: (e) => m("heightMm", e.target.value),
									onBlur: h,
									"aria-label": "Висота наліпки, мм",
									className: "sq-input w-24 text-right tabular-nums"
								})]
							})
						]
					}),
					/* @__PURE__ */ z("div", { children: [
						/* @__PURE__ */ R("p", {
							className: "text-[13px] font-semibold text-sq-secondary mb-1.5",
							children: "Поворот тексту"
						}),
						/* @__PURE__ */ R(ce, {
							ariaLabel: "Поворот тексту",
							value: String(e.rotate),
							options: ci,
							onChange: (e) => f({ rotate: Number(e) })
						}),
						/* @__PURE__ */ R("p", {
							className: "text-[13px] text-sq-muted mt-1.5 leading-snug",
							children: "90° — коли наліпки йдуть через принтер вузьким боком уперед, а цінник має читатися вшир."
						})
					] })
				]
			}),
			i ? /* @__PURE__ */ R(ii, {
				label: e,
				plan: i,
				sample: n
			}) : /* @__PURE__ */ z("figure", {
				className: "shrink-0 flex flex-col items-center",
				"aria-label": "Попередній вигляд наліпки",
				children: [
					/* @__PURE__ */ R("figcaption", {
						className: "text-[12px] text-sq-muted mb-1.5",
						children: "↑ цей край виходить із принтера першим"
					}),
					/* @__PURE__ */ R("div", {
						"data-testid": "label-preview",
						className: "ring-1 ring-sq-divider rounded-[3px] overflow-hidden bg-white shadow-[0_1px_4px_rgba(0,0,0,.08)]",
						style: {
							width: l.page.w * li * u,
							height: l.page.h * li * u
						},
						children: /* @__PURE__ */ R("div", {
							style: {
								transform: `scale(${u})`,
								transformOrigin: "0 0"
							},
							children: /* @__PURE__ */ R(ln, {
								tag: n,
								layout: l
							})
						})
					}),
					/* @__PURE__ */ z("p", {
						className: "text-[12px] text-sq-muted mt-1.5 tabular-nums",
						children: [
							Z(l.page.w),
							" × ",
							Z(l.page.h),
							" мм"
						]
					})
				]
			}),
			d.length > 0 && /* @__PURE__ */ R("div", {
				className: "w-full space-y-1.5",
				children: d.map((e) => /* @__PURE__ */ R("p", {
					className: "rounded-xl bg-amber-50 text-amber-800 px-4 py-2.5 text-sm",
					children: di[e]
				}, e))
			})
		]
	});
}
// src/modules/products/components/PriceTagsDialog.tsx
var mi = [{
	value: "roll",
	label: "Чекова стрічка"
}, {
	value: "label",
	label: "Наліпки"
}], hi = [{
	value: "58",
	label: "58 мм"
}, {
	value: "80",
	label: "80 мм"
}], gi = {
	storeName: "Магазин",
	productName: "Назва товару",
	variantLabel: "Колір · розмір",
	priceCents: 45e3,
	compareAtCents: null,
	sku: "АРТ-001",
	barcode: "2900000000018",
	copies: 1
};
function _i({ products: a, storeName: o, received: s, onClose: c, onBarcodeGenerated: l }) {
	let [u, d] = r(ur), [p, m] = r(!1), [h, _] = r(() => a.flatMap((e) => e.variants.filter((e) => s ? s.byVariant.has(e.id) : e.is_active).map((t) => ({
		key: `${e.id}-${t.id}`,
		productName: e.name,
		variantId: t.id,
		label: Ht(t),
		unit: t.unit,
		priceCents: t.price_cents,
		compareAtCents: t.compare_at_cents ?? null,
		pricePer: t.price_per ?? 1,
		sku: t.sku,
		barcode: t.barcode,
		copies: Ut(s ? s.byVariant.get(t.id) ?? 0 : t.quantity, t.unit)
	})))), [v, y] = r(null), [x, C] = r(null), T = w() === "cashier", [E, k] = r(br), [te, ne] = r(null), [A, re] = r(null), [ie, j] = r(null), ae = n(!1);
	e(() => {
		if (!T) return;
		let e = !0;
		return b().then((t) => e && ne(t)).catch(() => e && ne([])), () => {
			e = !1;
		};
	}, [T]), e(() => () => {
		ae.current = !0;
	}, []), e(() => {
		if (!v) return;
		let e = () => y(null);
		window.addEventListener("afterprint", e);
		let t = requestAnimationFrame(Nr);
		return () => {
			window.removeEventListener("afterprint", e), cancelAnimationFrame(t);
		};
	}, [v]);
	let oe = t(() => h.reduce((e, t) => e + t.copies, 0), [h]), se = t(() => h.filter((e) => !W(e.barcode ?? "")).length, [h]), le = t(() => h.filter((e) => Qe(e.barcode ?? "") && !W(e.barcode)).length, [h]);
	function ue(e, t) {
		_((n) => n.map((n) => n.key === e ? {
			...n,
			copies: Math.max(0, Math.floor(t) || 0)
		} : n));
	}
	function de(e) {
		d(e), dr(e);
	}
	async function fe(e) {
		C(e.key);
		try {
			let t = await f.generateInternalBarcode();
			await f.updateVariant(e.variantId, { barcode: t }), _((n) => n.map((n) => n.key === e.key ? {
				...n,
				barcode: t
			} : n)), l();
		} catch {} finally {
			C(null);
		}
	}
	function pe(e, t) {
		return Wt(o, e.map((e) => ({
			product: { name: e.productName },
			variant: {
				id: e.variantId,
				label: e.label,
				unit: e.unit,
				price_cents: e.priceCents,
				compare_at_cents: e.compareAtCents,
				price_per: e.pricePer,
				sku: e.sku,
				barcode: e.barcode,
				quantity: 0
			},
			copies: t ?? e.copies
		})));
	}
	let M = T && u.kind === "label" ? E.printer : null, me = t(() => Qt(), []), he = t(() => M ? qr(u.label, E, { attribution: me }) : null, [
		M,
		u.label,
		E,
		me
	]);
	function ge(e) {
		k(e), xr(e), j(null);
	}
	async function _e(e) {
		if (!M || !he?.ok || A) return;
		let t = e.reduce((e, t) => e + t.copies, 0);
		if (t === 0) return;
		ae.current = !1, j(null), re({
			sent: 0,
			total: t
		});
		let n = 0;
		try {
			n = await Zr(M, e, he.plan, {
				onProgress: (e) => {
					n = e, re({
						sent: e,
						total: t
					});
				},
				shouldStop: () => ae.current
			}), j(n < t ? {
				tone: "ok",
				text: `Зупинено: на принтер пішло ${n} з ${t}.`
			} : {
				tone: "ok",
				text: `На принтер пішло наліпок: ${n}.`
			});
		} catch (e) {
			let r = typeof e == "string" ? e : e instanceof Error ? e.message : "";
			j({
				tone: "error",
				text: `Принтер не прийняв наліпку${r ? `: ${r}` : ""}. Надіслано ${n} з ${t}.`
			});
		} finally {
			re(null);
		}
	}
	async function ve(e) {
		if (E.printer && !A) {
			j(null);
			try {
				await Qr({
					...E,
					printer: E.printer
				}, e);
			} catch (e) {
				let t = typeof e == "string" ? e : e instanceof Error ? e.message : "";
				j({
					tone: "error",
					text: `Принтер не відповів${t ? `: ${t}` : ""}.`
				});
			}
		}
	}
	function ye() {
		M ? _e(pe(h)) : y({
			tags: pe(h),
			sheet: !1
		});
	}
	function be() {
		y({
			tags: pe(h),
			sheet: !0
		});
	}
	let N = h.find((e) => e.copies > 0) ?? h[0];
	function P() {
		N && (M ? _e(pe([N], 1)) : y({
			tags: pe([N], 1),
			sheet: !1
		}));
	}
	let xe = t(() => N ? pe([N], 1)[0] : gi, [N, o]), Se = M != null && !he?.ok, Ce = u.kind === "label", F = Rt(u.label), I = zt(oe, F);
	return /* @__PURE__ */ z(L, { children: [/* @__PURE__ */ R(an, {
		tags: v?.tags ?? null,
		media: v?.sheet ? lr(u) : cr(u)
	}), i(/* @__PURE__ */ R("div", {
		"data-testid": "price-tags-overlay",
		className: "fixed inset-0 z-50 bg-[rgba(28,32,38,.32)] grid place-items-center p-4",
		children: /* @__PURE__ */ z("div", {
			role: "dialog",
			"aria-label": "Друк цінників",
			className: "bg-white rounded-card w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden animate-fade-up shadow-[0_24px_60px_rgba(0,20,60,.28)]",
			children: [
				/* @__PURE__ */ z("div", {
					className: "px-5 pt-[18px] pb-3.5 flex items-start gap-2.5",
					children: [
						/* @__PURE__ */ R(D, {
							size: 24,
							className: "shrink-0 mt-0.5"
						}),
						/* @__PURE__ */ z("div", {
							className: "flex-1 min-w-0",
							children: [/* @__PURE__ */ R("h3", {
								className: "text-[19px] font-bold text-sq-heading",
								children: "Друк цінників"
							}), /* @__PURE__ */ z("p", {
								className: "text-[15px] text-sq-secondary mt-1 leading-relaxed",
								children: [
									s ? `Кількість — за приходом ${s.docNumber}: по одному цінику на кожну отриману одиницю; змініть, якщо треба інакше.` : "Кількість — за залишком на складі; змініть, якщо треба інакше.",
									" ",
									M ? "Кожен цінник — окрема наліпка: принтер друкує їх по одній і відрізає після кожної." : Ce ? "Кожен цінник — окрема наліпка; «Друк на А4» розкладе їх по аркушах, щоб розрізати." : "Кожен цінник друкується окремою сторінкою, тож принтер ріже їх так само, як чеки."
								]
							})]
						}),
						/* @__PURE__ */ R("button", {
							type: "button",
							onClick: c,
							className: "w-9 h-9 grid place-items-center rounded-full text-sq-secondary hover:bg-sq-empty shrink-0",
							"aria-label": "Закрити",
							children: /* @__PURE__ */ R(O, { size: 20 })
						})
					]
				}),
				/* @__PURE__ */ z("div", {
					className: "flex flex-wrap items-center gap-3 px-5 pb-3.5 shadow-[0_1px_0_rgb(var(--sq-divider-rgb))]",
					children: [
						/* @__PURE__ */ R(ce, {
							ariaLabel: "На чому друкувати",
							value: u.kind,
							options: mi,
							onChange: (e) => {
								de({
									...u,
									kind: e
								}), m(e === "label");
							}
						}),
						Ce ? /* @__PURE__ */ z("span", {
							className: "inline-flex items-center gap-2",
							children: [
								/* @__PURE__ */ z("span", {
									className: "text-[15px] text-sq-secondary tabular-nums",
									children: [
										"Наліпка ",
										Z(u.label.widthMm),
										" × ",
										Z(u.label.heightMm),
										" мм",
										u.label.rotate !== 0 && `, поворот ${u.label.rotate}°`
									]
								}),
								/* @__PURE__ */ R("button", {
									type: "button",
									className: "text-[15px] font-semibold text-sq-blue hover:underline underline-offset-2",
									"aria-expanded": p,
									onClick: () => m((e) => !e),
									children: p ? "Готово" : "Змінити"
								}),
								/* @__PURE__ */ R("span", {
									className: "text-[13px] text-sq-muted tabular-nums",
									children: M ? `· одразу на «${M}»` : `· на А4: ${F.perSheet} на аркуші`
								})
							]
						}) : /* @__PURE__ */ z(L, { children: [/* @__PURE__ */ R(ce, {
							ariaLabel: "Стрічка",
							value: String(u.paper),
							options: hi,
							onChange: (e) => de({
								...u,
								paper: e === "80" ? 80 : 58
							})
						}), /* @__PURE__ */ z("span", {
							className: "text-[15px] text-sq-secondary tabular-nums",
							children: [
								"Ширина цінника: ",
								rt(u.paper),
								" мм"
							]
						})] }),
						/* @__PURE__ */ z("span", {
							className: "text-[15px] text-sq-secondary tabular-nums ml-auto",
							children: ["Усього цінників: ", oe]
						})
					]
				}),
				/* @__PURE__ */ z("div", {
					className: "flex-1 min-h-0 overflow-y-auto",
					children: [
						Ce && p && /* @__PURE__ */ z("div", {
							className: "px-5 py-4 shadow-[0_1px_0_rgb(var(--sq-divider-rgb))]",
							children: [
								/* @__PURE__ */ R(pi, {
									value: u.label,
									onChange: (e) => de({
										...u,
										label: e
									}),
									sample: xe,
									direct: he
								}),
								T && /* @__PURE__ */ R("div", {
									className: "mt-4 pt-4 shadow-[0_-1px_0_rgb(var(--sq-divider-rgb))]",
									children: /* @__PURE__ */ R(ai, {
										value: E,
										onChange: ge,
										printers: te,
										plan: he,
										busy: A != null,
										onFeedAndCut: (e) => void ve(e)
									})
								}),
								!M && /* @__PURE__ */ z("p", {
									className: "text-[13px] text-sq-secondary leading-snug mt-3.5",
									children: [
										"У вікні друку оберіть принтер наліпок і папір ",
										Z(u.label.widthMm),
										" ×",
										" ",
										Z(u.label.heightMm),
										" мм (якщо такого немає — додайте його в налаштуваннях принтера), поля — «Немає», масштаб — 100 %. Спершу — «Пробний друк»: одна наліпка покаже, чи збігся розмір і куди дивиться текст."
									]
								}),
								/* @__PURE__ */ z("p", {
									className: "text-[13px] text-sq-secondary leading-snug mt-2",
									children: [
										"«Друк на А4» кладе наліпки впритул по аркушу, скільки влізе: ",
										F.cols,
										" × ",
										F.rows,
										" =",
										" ",
										F.perSheet,
										" на аркуш, аркуш — ",
										F.orientation === "portrait" ? "книжковий" : "альбомний",
										" ",
										"(так вміщається більше). Решта піде на наступні аркуші. У вікні друку — звичайний принтер, папір А4, поля — «Немає», масштаб — 100 %; розрізати по пунктирних лініях."
									]
								})
							]
						}),
						ie && /* @__PURE__ */ R("p", {
							role: ie.tone === "error" ? "alert" : "status",
							className: `mx-5 mt-3.5 rounded-xl px-4 py-3 text-sm ${ie.tone === "error" ? "bg-red-50 text-red-700" : "bg-sq-sidebar text-sq-text"}`,
							children: ie.text
						}),
						se > 0 && /* @__PURE__ */ z("p", {
							className: "mx-5 mt-3.5 rounded-xl bg-amber-50 text-amber-800 px-4 py-3 text-sm",
							children: [
								"Без придатного штрихкоду: ",
								se,
								le > 0 && ` (з них ${le} — з хибною контрольною цифрою)`,
								". Такі цінники надрукуються без коду — згенеруйте внутрішній, щоб касир міг сканувати."
							]
						}),
						/* @__PURE__ */ R("div", {
							className: "px-5 py-2",
							children: /* @__PURE__ */ z("table", {
								className: "sq-table",
								children: [/* @__PURE__ */ R("thead", { children: /* @__PURE__ */ z("tr", { children: [
									/* @__PURE__ */ R("th", { children: "Товар" }),
									/* @__PURE__ */ R("th", {
										className: "!text-right",
										children: "Ціна"
									}),
									/* @__PURE__ */ R("th", { children: "Штрихкод" }),
									/* @__PURE__ */ R("th", {
										className: "!text-right !pr-0",
										children: "Цінників"
									})
								] }) }), /* @__PURE__ */ R("tbody", { children: h.map((e) => /* @__PURE__ */ z("tr", { children: [
									/* @__PURE__ */ z("td", { children: [/* @__PURE__ */ R("p", {
										className: "text-sq-text",
										children: e.productName
									}), e.label && /* @__PURE__ */ R("p", {
										className: "text-[13px] text-sq-muted",
										children: e.label
									})] }),
									/* @__PURE__ */ z("td", {
										className: "text-right tabular-nums whitespace-nowrap",
										children: [/* @__PURE__ */ R("p", { children: S(e.priceCents, e.unit, e.pricePer) }), e.compareAtCents != null && e.compareAtCents > e.priceCents && /* @__PURE__ */ z("p", {
											className: "text-[13px] text-sq-muted",
											children: ["було ", g(e.compareAtCents)]
										})]
									}),
									/* @__PURE__ */ R("td", { children: W(e.barcode ?? "") ? /* @__PURE__ */ R("span", {
										className: "text-[13px] text-sq-secondary tabular-nums",
										children: e.barcode
									}) : /* @__PURE__ */ z("div", {
										className: "flex flex-col items-start gap-1",
										children: [Qe(e.barcode ?? "") && /* @__PURE__ */ R("span", {
											className: "text-[13px] text-amber-700 tabular-nums line-through",
											children: e.barcode
										}), /* @__PURE__ */ R("button", {
											type: "button",
											disabled: x === e.key,
											onClick: () => void fe(e),
											className: "sq-btn-quiet !min-h-9 !px-3 !text-[13px]",
											children: "Згенерувати"
										})]
									}) }),
									/* @__PURE__ */ R("td", {
										className: "!pr-0",
										children: /* @__PURE__ */ R("div", {
											className: "w-20 ml-auto",
											children: /* @__PURE__ */ R("input", {
												type: "number",
												min: 0,
												value: e.copies,
												onChange: (t) => ue(e.key, Number(t.target.value)),
												"aria-label": `Цінників: ${e.productName}${e.label ? ` · ${e.label}` : ""}`,
												className: "sq-input text-right tabular-nums"
											})
										})
									})
								] }, e.key)) })]
							})
						})
					]
				}),
				/* @__PURE__ */ z("div", {
					className: "flex flex-wrap justify-end gap-2 px-5 py-4 shadow-[0_-1px_0_rgb(var(--sq-divider-rgb))]",
					children: [
						Ce && /* @__PURE__ */ R("button", {
							type: "button",
							className: "sq-btn-quiet mr-auto",
							disabled: !N || A != null || Se,
							onClick: P,
							children: "Пробний друк"
						}),
						/* @__PURE__ */ R("button", {
							type: "button",
							className: "sq-btn-quiet",
							onClick: c,
							children: "Закрити"
						}),
						Ce && /* @__PURE__ */ z("button", {
							type: "button",
							className: "sq-btn-quiet",
							disabled: oe === 0,
							onClick: be,
							title: `На аркуші А4 вміщається ${F.perSheet} (${F.cols} × ${F.rows})`,
							children: ["Друк на А4", I > 0 && ` · ${I} арк.`]
						}),
						A ? /* @__PURE__ */ z("button", {
							type: "button",
							className: "pos-btn-primary min-h-11 px-5 rounded-sq text-[15px] gap-2",
							onClick: () => {
								ae.current = !0;
							},
							children: [
								"Зупинити · ",
								A.sent,
								" з ",
								A.total
							]
						}) : /* @__PURE__ */ z("button", {
							type: "button",
							className: "pos-btn-primary min-h-11 px-5 rounded-sq text-[15px] gap-2",
							disabled: oe === 0 || Se,
							onClick: ye,
							children: [
								/* @__PURE__ */ R(ee, { size: 20 }),
								"Друкувати ",
								oe
							]
						})
					]
				})
			]
		})
	}), document.body)] });
}
// src/modules/products/components/RowThumb.tsx
function vi({ imageUrl: e, thumbUrl: t }) {
	return /* @__PURE__ */ R("div", {
		className: "w-10 h-10 rounded-lg bg-sq-empty overflow-hidden grid place-items-center",
		children: /* @__PURE__ */ R(Re, {
			imageUrl: e,
			thumbUrl: t,
			size: 40,
			fallback: /* @__PURE__ */ R(k, {
				size: 20,
				className: "text-sq-muted"
			})
		})
	});
}
// src/modules/products/components/VariantsTable.tsx
function yi({ variants: e, derived: t }) {
	let n = je(), r = !ke(), i = r;
	return /* @__PURE__ */ R("div", {
		ref: n,
		className: "mt-2 overflow-x-auto select-none",
		children: /* @__PURE__ */ z("table", {
			className: "sq-table",
			children: [/* @__PURE__ */ R("thead", { children: /* @__PURE__ */ z("tr", { children: [
				/* @__PURE__ */ R("th", { children: i ? "Варіант" : "Розмір" }),
				/* @__PURE__ */ R("th", {
					className: i ? "!text-right" : "!text-right !pr-0",
					children: "Ціна"
				}),
				r && /* @__PURE__ */ R("th", {
					className: "!text-right",
					children: t ? "Можна зібрати" : "Залишок"
				}),
				i && /* @__PURE__ */ R("th", { children: "Артикул" }),
				i && /* @__PURE__ */ R("th", {
					className: "!pr-0",
					children: "Штрихкод"
				})
			] }) }), /* @__PURE__ */ R("tbody", { children: e.map((e) => /* @__PURE__ */ z("tr", { children: [
				/* @__PURE__ */ R("td", { children: e.label || "—" }),
				/* @__PURE__ */ R("td", {
					className: `text-right tabular-nums whitespace-nowrap ${i ? "" : "!pr-0"}`,
					children: S(e.price_cents, e.unit, e.price_per)
				}),
				r && /* @__PURE__ */ R("td", {
					className: "text-right tabular-nums whitespace-nowrap",
					children: y(e.price_per) ? h(Math.max(0, e.quantity), e.unit, e.price_per) : /* @__PURE__ */ z(L, { children: [e.quantity, e.unit ? /* @__PURE__ */ z("span", {
						className: "text-[13px] text-sq-muted",
						children: [" ", e.unit]
					}) : null] })
				}),
				i && /* @__PURE__ */ R("td", {
					className: "text-[13px] text-sq-secondary tabular-nums",
					children: e.sku || "—"
				}),
				i && /* @__PURE__ */ R("td", {
					className: "!pr-0 text-[13px] text-sq-secondary tabular-nums",
					children: e.barcode || "—"
				})
			] }, e.id)) })]
		})
	});
}
// src/modules/products/lib/productSummary.ts
function bi(e) {
	return `${e} ${P(e, "варіант", "варіанти", "варіантів")}`;
}
function xi(e) {
	if (e.length === 0) return null;
	let t = e[0], n = e.every((e) => y(e.price_per) && e.unit === t.unit) ? `/${m(t.unit ?? "", t.price_per)}` : "";
	return Si(e) + n;
}
function Si(e) {
	let t = 1e400, n = -1e400;
	for (let r of e) r.price_cents < t && (t = r.price_cents), r.price_cents > n && (n = r.price_cents);
	return t === n ? _(t) : `${_(t).replace(/\s₴$/, "")}–${_(n)}`;
}
function Ci(e, t) {
	if (t.length === 0 || t.every((e) => e.quantity == null)) return null;
	if (e.kind === "composite" && e.stock_mode === "derived") {
		let e = Math.max(...t.map((e) => e.quantity ?? 0));
		return t.length === 1 ? `Можна зібрати: ${e}` : `Можна зібрати: до ${e}`;
	}
	let n = t.reduce((e, t) => e + (t.quantity ?? 0), 0), r = new Set(t.map((e) => e.unit)), i = t[0];
	return r.size === 1 && t.every((e) => y(e.price_per)) ? h(Math.max(0, n), i.unit, i.price_per) : r.size === 1 ? `${n} ${i.unit}` : String(n);
}
function wi(e) {
	return e.is_active === !1 ? e.variants : e.variants.filter((e) => e.is_active);
}
function Ti(e) {
	let t = wi(e);
	return t.length === 0 ? "Без варіантів" : [
		bi(t.length),
		xi(t),
		Ci(e, t)
	].filter((e) => !!e).join(" · ");
}
// src/modules/products/lib/menuGaps.ts
var Ei = {
	photo: "Без фото",
	description: "Без опису",
	composition: "Без складу страви"
};
function Di(e) {
	return e.filter((e) => e.sellable !== !1);
}
function Oi(e) {
	if (e.menu_hidden || e.sellable === !1) return [];
	let t = [];
	return e.image_url || t.push("photo"), e.description?.trim() || t.push("description"), e.composition?.trim() || t.push("composition"), t;
}
function ki(e, t) {
	return Oi(e).includes(t);
}
function Ai(e, t) {
	let n = /* @__PURE__ */ new Set();
	for (let e of t) for (let t of e.tag_ids ?? []) n.add(t);
	let r = (e) => e.flatMap((e) => {
		let t = r(e.children ?? []);
		return !n.has(e.id) && t.length === 0 ? [] : [{
			...e,
			children: t
		}];
	});
	return r(e);
}
// src/modules/products/components/ProductRow.tsx
function ji({ product: e, flatTags: t, selected: n, onToggleSelect: r, expanded: i, onToggleExpand: o, onArchive: s, onRestore: c, restoring: l = !1, cardState: u, registerLabel: d = null }) {
	let f = e.is_active === !1, p = wi(e), m = e.kind === "composite" && e.stock_mode === "derived", h = `variants-${e.id}`, g = ke(), _ = g && !f ? Oi(e) : [];
	return /* @__PURE__ */ z("article", {
		role: "listitem",
		className: "sq-row",
		children: [/* @__PURE__ */ z("div", {
			className: "grid grid-cols-[auto_40px_minmax(0,1fr)_auto_auto] items-center gap-3 min-h-14 py-2.5",
			children: [
				f ? /* @__PURE__ */ R("span", {
					"aria-hidden": "true",
					className: "w-5"
				}) : /* @__PURE__ */ R("input", {
					type: "checkbox",
					"aria-label": `Обрати «${e.name}»`,
					className: _e,
					checked: n,
					onChange: r
				}),
				/* @__PURE__ */ R(vi, { imageUrl: e.image_url ?? null }),
				/* @__PURE__ */ z("div", {
					className: "min-w-0",
					children: [
						/* @__PURE__ */ z("div", {
							className: "flex flex-wrap items-center gap-x-2 gap-y-1",
							children: [
								f ? /* @__PURE__ */ R("span", {
									className: "text-[15px] font-semibold text-sq-secondary truncate",
									children: e.name
								}) : /* @__PURE__ */ R(a, {
									to: `/admin/products/${e.id}`,
									state: u,
									className: "text-[15px] font-semibold text-sq-text hover:text-sq-blue truncate",
									children: e.name
								}),
								f && /* @__PURE__ */ R("span", {
									className: "h-[22px] px-2 rounded-md text-xs font-medium inline-flex items-center whitespace-nowrap ring-1 ring-inset ring-sq-divider text-sq-secondary",
									children: "В архіві"
								}),
								e.needs_review && /* @__PURE__ */ R("span", {
									className: "h-[22px] px-2 rounded-md text-xs font-medium inline-flex items-center whitespace-nowrap bg-amber-50 text-amber-800",
									children: g ? "Нова — заповніть" : "Потребує перевірки"
								}),
								!g && e.kind === "composite" && /* @__PURE__ */ R("span", {
									className: "h-[22px] px-2 rounded-md text-xs font-medium inline-flex items-center whitespace-nowrap bg-sq-blue/10 text-sq-blue-press",
									children: m ? "Складений · при продажу" : "Складений · збираємо"
								}),
								d && /* @__PURE__ */ R("span", {
									className: "h-[22px] px-2 rounded-md text-xs font-medium inline-flex items-center whitespace-nowrap bg-violet-50 text-violet-800",
									"data-testid": "product-register-chip",
									children: d
								}),
								g && e.menu_hidden && /* @__PURE__ */ R("span", {
									className: "h-[22px] px-2 rounded-md text-xs font-medium inline-flex items-center whitespace-nowrap ring-1 ring-inset ring-sq-divider text-sq-secondary",
									children: "Не в QR-меню"
								}),
								_.map((e) => /* @__PURE__ */ R("span", {
									className: `${ye} bg-amber-50 text-amber-800`,
									"data-testid": `missing-${e}`,
									children: Ei[e]
								}, e)),
								!g && e.sellable === !1 && /* @__PURE__ */ R("span", {
									className: "h-[22px] px-2 rounded-md text-xs font-medium inline-flex items-center whitespace-nowrap ring-1 ring-inset ring-sq-divider text-sq-secondary",
									children: "Не на касі"
								}),
								(e.modifier_group_ids?.length ?? 0) > 0 && /* @__PURE__ */ z("span", {
									className: "h-[22px] px-2 rounded-md text-xs font-medium inline-flex items-center whitespace-nowrap bg-sq-blue/10 text-sq-blue-press",
									children: ["Модифікатори · ", e.modifier_group_ids?.length]
								}),
								(e.tag_ids ?? []).map((e) => {
									let n = t.find((t) => t.id === e);
									return /* @__PURE__ */ z("span", {
										className: `${ye} gap-1.5 ring-1 ring-inset ring-sq-divider text-sq-secondary`,
										children: [/* @__PURE__ */ R(Oe, { color: n?.color }), n?.name ?? e]
									}, e);
								})
							]
						}),
						e.online_name && e.online_name !== e.name && /* @__PURE__ */ z("p", {
							className: "text-[13px] text-sq-muted truncate mt-0.5",
							"data-testid": "product-online-name",
							children: ["На сайті: ", e.online_name]
						}),
						/* @__PURE__ */ R("p", {
							className: "text-[13px] text-sq-secondary tabular-nums mt-0.5",
							children: Ti(e)
						})
					]
				}),
				/* @__PURE__ */ R("button", {
					type: "button",
					"aria-expanded": i,
					"aria-controls": h,
					"aria-label": `Варіанти «${e.name}»`,
					onClick: o,
					className: "w-9 h-9 grid place-items-center rounded-lg text-sq-secondary hover:bg-sq-sidebar hover:text-sq-text",
					children: /* @__PURE__ */ R(j, {
						size: 20,
						className: `transition-transform ${i ? "rotate-180" : ""}`
					})
				}),
				f ? /* @__PURE__ */ R("button", {
					type: "button",
					onClick: c,
					disabled: l,
					"aria-label": `Повернути «${e.name}» з архіву`,
					className: "min-h-9 px-2.5 rounded-lg text-[15px] font-semibold text-sq-blue hover:bg-sq-blue/10 disabled:opacity-50",
					children: l ? "…" : "Повернути"
				}) : /* @__PURE__ */ R("button", {
					type: "button",
					onClick: s,
					className: "min-h-9 px-2.5 rounded-lg text-[15px] font-semibold text-sq-secondary hover:text-red-600 hover:bg-red-50",
					children: "Архів"
				})
			]
		}), i && /* @__PURE__ */ R("div", {
			id: h,
			className: "pl-[76px] pb-3",
			children: p.length === 0 ? /* @__PURE__ */ R("p", {
				className: "text-[13px] text-sq-muted",
				children: f ? "Варіантів немає." : "Активних варіантів немає."
			}) : /* @__PURE__ */ R(yi, {
				variants: p,
				derived: m
			})
		})]
	});
}
// src/modules/products/components/TagColorSwatches.tsx
function Mi({ value: e, onChange: t, size: n = "md" }) {
	let r = v(e) ? e : l, i = n === "sm" ? "w-5 h-5" : "w-7 h-7";
	return /* @__PURE__ */ R("div", {
		className: "flex flex-wrap gap-2",
		role: "listbox",
		"aria-label": "Колір мітки",
		children: d.map((e) => {
			let n = r === e;
			return /* @__PURE__ */ R("button", {
				type: "button",
				role: "option",
				"aria-selected": n,
				title: e,
				onClick: () => t(e),
				className: `${i} rounded-full shrink-0 transition-shadow ${n ? "ring-2 ring-sq-blue ring-offset-2" : "ring-1 ring-inset ring-black/10"}`,
				style: { backgroundColor: u[e] }
			}, e);
		})
	});
}
function $({ active: e, onClick: t, icon: n, label: r, count: i, testId: a }) {
	return /* @__PURE__ */ z("button", {
		type: "button",
		"data-testid": a,
		onClick: t,
		className: `w-full flex items-center gap-2.5 min-h-[38px] px-2.5 rounded-lg text-left text-[15px] text-sq-text transition-colors ${e ? "bg-sq-selected font-semibold" : "font-medium hover:bg-sq-selected/50"}`,
		children: [
			/* @__PURE__ */ R("span", {
				className: "w-5 h-5 grid place-items-center shrink-0",
				children: n
			}),
			/* @__PURE__ */ R("span", {
				className: "flex-1 min-w-0 truncate",
				children: r
			}),
			i ? /* @__PURE__ */ R("span", {
				className: "text-[13px] font-normal text-sq-muted tabular-nums",
				children: i
			}) : null
		]
	});
}
function Ni({ tag: e, depth: t, filterTag: n, savingTagId: i, onFilter: a, onColor: o, onCatalogBar: s, onStation: c, showStation: l, onCreateChild: u }) {
	let [d, f] = r(!1), [p, m] = r(""), h = e.children ?? [];
	async function g(t) {
		t.preventDefault();
		let n = p.trim();
		n && (await u(e.id, n), m(""), f(!1));
	}
	return /* @__PURE__ */ z("div", {
		className: "space-y-0.5",
		children: [/* @__PURE__ */ R(Pi, {
			tag: e,
			nested: t > 1,
			active: n === e.id,
			saving: i === e.id,
			canAddChild: t < 3,
			onFilter: () => a(e.id),
			onColor: (t) => o(e, t),
			onCatalogBar: (t) => s(e, t),
			onStation: l ? (t) => c(e, t) : void 0,
			onAddChild: () => f((e) => !e)
		}), (d || h.length > 0) && /* @__PURE__ */ z("div", {
			className: "pl-4 space-y-0.5",
			children: [h.map((e) => /* @__PURE__ */ R(Ni, {
				tag: e,
				depth: t + 1,
				filterTag: n,
				savingTagId: i,
				onFilter: a,
				onColor: o,
				onCatalogBar: s,
				onStation: c,
				showStation: l,
				onCreateChild: u
			}, e.id)), d && /* @__PURE__ */ z("form", {
				onSubmit: (e) => void g(e),
				className: "flex gap-1.5 py-1 pr-1",
				children: [/* @__PURE__ */ R("input", {
					autoFocus: !0,
					className: "sq-input !bg-sq-surface",
					placeholder: `Підгрупа в «${e.name}»`,
					value: p,
					onChange: (e) => m(e.target.value),
					required: !0
				}), /* @__PURE__ */ R("button", {
					type: "submit",
					className: "pos-btn-primary min-h-11 px-3.5 rounded-sq text-[15px] shrink-0",
					children: "OK"
				})]
			})]
		})]
	});
}
function Pi({ tag: e, nested: t, active: n, saving: r, canAddChild: i, onFilter: a, onColor: o, onCatalogBar: s, onStation: c, onAddChild: l }) {
	return /* @__PURE__ */ z("div", {
		className: r ? "opacity-60" : "",
		children: [/* @__PURE__ */ z("div", {
			className: `flex items-center rounded-lg transition-colors ${n ? "bg-sq-selected" : "hover:bg-sq-selected/50"}`,
			children: [/* @__PURE__ */ z("button", {
				type: "button",
				onClick: a,
				className: `flex-1 min-w-0 flex items-center gap-2.5 min-h-[38px] pl-2.5 pr-1 text-left text-[15px] ${n ? "font-semibold" : "font-medium"} ${t && !n ? "text-sq-secondary" : "text-sq-text"}`,
				children: [
					/* @__PURE__ */ R("span", {
						className: "w-5 h-5 grid place-items-center shrink-0",
						children: /* @__PURE__ */ R(Oe, {
							color: e.color,
							size: "md"
						})
					}),
					/* @__PURE__ */ R("span", {
						className: "truncate",
						children: e.name
					}),
					e.show_in_catalog_bar && /* @__PURE__ */ R("span", {
						className: "text-xs font-normal text-sq-muted shrink-0",
						children: "рядок"
					})
				]
			}), i && /* @__PURE__ */ R("button", {
				type: "button",
				onClick: l,
				title: "Додати підгрупу",
				"aria-label": "Додати підгрупу",
				className: "shrink-0 w-8 h-8 mr-1 grid place-items-center rounded-md text-sq-muted hover:text-sq-blue hover:bg-sq-surface/70",
				children: /* @__PURE__ */ R(te, { size: 16 })
			})]
		}), n && /* @__PURE__ */ z("div", {
			className: "pl-[42px] pr-2 pt-2 pb-3 space-y-2.5",
			children: [
				/* @__PURE__ */ R(Mi, {
					value: e.color,
					onChange: o,
					size: "sm"
				}),
				/* @__PURE__ */ z("label", {
					className: "flex items-center gap-2 text-[13px] text-sq-secondary cursor-pointer",
					children: [/* @__PURE__ */ R("input", {
						type: "checkbox",
						className: "w-4 h-4 shrink-0 accent-[rgb(var(--sq-blue-rgb))]",
						checked: e.show_in_catalog_bar,
						disabled: r,
						onChange: (e) => s(e.target.checked)
					}), "У рядку категорій"]
				}),
				c && /* @__PURE__ */ z("div", {
					className: "flex flex-wrap items-center gap-2 text-[13px] text-sq-secondary",
					"data-testid": `tag-station-${e.id}`,
					children: [/* @__PURE__ */ R("span", { children: "Станція:" }), /* @__PURE__ */ R("div", {
						className: "inline-flex gap-0.5 p-[2px] rounded-lg bg-sq-empty",
						children: Fi.map(([t, n]) => {
							let i = (e.station ?? null) === t;
							return /* @__PURE__ */ R("button", {
								type: "button",
								disabled: r,
								"aria-pressed": i,
								onClick: () => {
									i || c(t);
								},
								className: `h-7 px-2.5 rounded-md text-[13px] transition-colors ${i ? "bg-sq-surface shadow-[0_1px_3px_rgba(0,0,0,.12)] font-semibold text-sq-text" : "font-medium text-sq-secondary hover:text-sq-text"}`,
								children: n
							}, n);
						})
					})]
				})
			]
		})]
	});
}
var Fi = [
	[null, "—"],
	["kitchen", "Кухня"],
	["bar", "Бар"]
], Ii = ["color", "size"];
function Li(e, t) {
	let n = We(t);
	if (n.length === 0) return !0;
	let r = e.variants.filter((e) => e.is_active !== !1);
	return n.every((t) => Ke({
		product_name: e.name,
		label: "",
		sku: null,
		barcode: null
	}, t, []) || e.online_name && Ke({
		product_name: e.online_name,
		label: "",
		sku: null,
		barcode: null
	}, t, []) ? !0 : r.some((e) => Ke({
		product_name: "",
		label: e.label ?? "",
		sku: e.sku ?? null,
		barcode: e.barcode ?? null,
		sale_code: e.sale_code ?? null,
		sale_codes: e.sale_codes ?? null,
		attributes: e.attributes ?? null
	}, t, Ii)));
}
// src/modules/products/lib/listParams.ts
var Ri = "q", zi = "tag", Bi = "review", Vi = "no-photo", Hi = "no-description", Ui = "no-composition", Wi = "archived", Gi = "home", Ki = "label:new", qi = "label:hit", Ji = "label:recommended";
function Yi(e) {
	let t = e.get(Ri) ?? "", n = e.get(zi), r = "all";
	return n === Bi ? r = "needs_review" : n === Vi ? r = "no_photo" : n === Hi ? r = "no_description" : n === Ui ? r = "no_composition" : n === Wi ? r = "archived" : n === Gi ? r = "till_home" : n === Ki ? r = "label_new" : n === qi ? r = "label_hit" : n === Ji ? r = "label_recommended" : n && /^\d+$/.test(n) && (r = Number(n)), {
		q: t,
		tag: r
	};
}
function Xi(e, t) {
	let n = new URLSearchParams(e);
	return t.q !== void 0 && (t.q === "" ? n.delete(Ri) : n.set(Ri, t.q)), t.tag !== void 0 && (t.tag === "all" ? n.delete(zi) : n.set(zi, Zi(t.tag))), n;
}
function Zi(e) {
	return e === "needs_review" ? Bi : e === "no_photo" ? Vi : e === "no_description" ? Hi : e === "no_composition" ? Ui : e === "archived" ? Wi : e === "till_home" ? Gi : e === "label_new" ? Ki : e === "label_hit" ? qi : e === "label_recommended" ? Ji : String(e);
}
// src/modules/products/pages/ProductsPage.tsx
function Qi(e, t) {
	return (e.menu_labels ?? []).includes(t);
}
function $i(e) {
	return e.sellable !== !1 && !e.online_hidden;
}
function ea() {
	let [n, u] = r([]), [d, p] = r([]), [m, h] = r(null), [g, _] = r(/* @__PURE__ */ new Set()), [v, y] = r(/* @__PURE__ */ new Set()), [b, x] = r(!1), [S, w] = r(!1), [D, O] = r(null), [k, j] = r(null), [ce, ye] = r(!1), [be, xe] = r(null), Ce = C((e) => e.auth?.store.name ?? ""), [F, I] = c(), we = s(), Oe = o(), [Ae, je] = r(""), [Me, Ne] = r(l), [Pe, Fe] = r(!1), [Ie, Le] = r(""), [Re, ze] = r(""), [Be, Ve] = r(!1), He = C((e) => e.auth?.store.fiscal), B = ke(), Ue = t(() => B ? [] : Ee(He), [He, B]), [We, Ge] = r(null), [Ke, qe] = r(!1), Je = T(), { q: V, tag: H } = t(() => Yi(F), [F]), Ye = (e) => I((t) => Xi(t, { q: e }), { replace: !0 }), U = (e) => I((t) => Xi(t, { tag: e }), { replace: !0 }), Xe = t(() => qn(F), [F]), Ze = (e) => I((t) => Jn(t, e), { replace: !0 }), Qe = { list: Oe.search }, $e = t(() => he(d), [d]);
	async function W() {
		let [e, t] = await Promise.all([f.getProducts(), f.getTags()]);
		u(e), p(t);
	}
	e(() => {
		W().catch(() => h("Не вдалося завантажити"));
	}, []), e(() => {
		let e = F.get("edit");
		if (!e) return;
		let t = Number(e);
		Number.isInteger(t) && t > 0 ? we(`/admin/products/${t}`, { replace: !0 }) : I((e) => {
			let t = new URLSearchParams(e);
			return t.delete("edit"), t;
		}, { replace: !0 });
	}, [
		F,
		we,
		I
	]);
	let G = t(() => B ? Di(n) : n, [B, n]), et = t(() => B ? Ai(d, G) : d, [
		B,
		d,
		G
	]), tt = Je.dishFacts !== !1, nt = C((e) => Object.prototype.hasOwnProperty.call(e.auth?.store.module_remotes ?? {}, "online-store")), rt = nt && !tt, it = (e, t) => Qi(e, t) && (!rt || $i(e)), at = H === "archived", ot = t(() => B ? [] : On(G), [B, G]), st = t(() => !B && Mn(G), [B, G]), ct = !B && !at && Nn(Xe), lt = !B && !at && (st || ct), K = G.filter((e) => at ? !e.is_active && Li(e, V) : !e.is_active || !Li(e, V) || ct && zn(e, Xe).length === 0 ? !1 : H === "needs_review" ? !!e.needs_review : H === "no_photo" ? B ? ki(e, "photo") : !e.image_url : H === "no_description" ? ki(e, "description") : H === "no_composition" ? ki(e, "composition") : H === "label_new" ? it(e, "new") : H === "label_hit" ? it(e, "hit") : H === "label_recommended" ? it(e, "recommended") : H === "till_home" ? e.till_home === !0 : H === "all" || e.tag_ids?.includes(H)), ut = ct ? K.reduce((e, t) => e + zn(t, Xe).length, 0) : 0, q = G.filter((e) => e.is_active), J = q.filter((e) => e.needs_review).length, dt = q.filter((e) => B ? ki(e, "photo") : !e.image_url).length, ft = q.filter((e) => ki(e, "description")).length, pt = q.filter((e) => ki(e, "composition")).length, mt = G.filter((e) => !e.is_active).length, ht = q.filter((e) => it(e, "new")).length, Y = q.filter((e) => it(e, "hit")).length, gt = q.filter((e) => it(e, "recommended")).length, _t = !B && De(Je.id), vt = q.filter((e) => e.till_home === !0).length, yt = tt || nt, bt = rt;
	async function xt(e) {
		e.preventDefault();
		try {
			await f.createTag({
				name: Ae,
				parent_id: null,
				color: Me,
				show_in_catalog_bar: Pe
			}), je(""), Ne(l), Fe(!1), await W();
		} catch {
			h("Не вдалося створити групу");
		}
	}
	async function St(e, t) {
		h(null);
		try {
			await f.createTag({
				name: t,
				parent_id: e,
				color: l
			}), await W();
		} catch {
			h("Не вдалося створити підгрупу (макс. 3 рівні)");
		}
	}
	async function Ct(e, t) {
		Ge(e.id), h(null);
		try {
			await f.updateTag(e.id, t), await W();
		} catch {
			h("Не вдалося оновити мітку");
		} finally {
			Ge(null);
		}
	}
	async function wt() {
		if (Ie !== "" && g.size !== 0) try {
			await f.assignTag(Number(Ie), [...g]), _(/* @__PURE__ */ new Set()), await W();
		} catch {
			h("Не вдалося призначити мітку");
		}
	}
	async function Tt(e) {
		if (g.size !== 0) {
			ye(!0), h(null);
			try {
				let { changed: t } = await hn([...g], e);
				_(/* @__PURE__ */ new Set());
				let n = `${t} ${P(t, "товар", "товари", "товарів")}`;
				O(e ? `На головний екран каси — ${n}` : `З головного екрана каси прибрано ${n}`), await W();
			} catch {
				h(e ? "Не вдалося додати на головний екран каси" : "Не вдалося прибрати з головного екрана каси");
			} finally {
				ye(!1);
			}
		}
	}
	async function Et() {
		if (Re === "" || g.size === 0) return;
		Ve(!0), h(null);
		let e = Ue.find((e) => e.registerNo === Re)?.label ?? `Каса ${Re}`, { done: t, failed: n } = await Te([...g], Re, (e, t) => f.updateProduct(e, { fiscal_register: t }));
		Ve(!1), _(/* @__PURE__ */ new Set()), ze(""), t > 0 && O(`${e} — для ${t} ${P(t, "товару", "товарів", "товарів")}`), n > 0 && h(`Не вдалося змінити касу ${n} ${P(n, "товару", "товарам", "товарам")}`), await W();
	}
	async function Dt(e) {
		j(null), h(null);
		try {
			await f.archiveProduct(e.id), _((t) => {
				let n = new Set(t);
				return n.delete(e.id), n;
			}), await W();
		} catch {
			h(`Не вдалося архівувати «${e.name}»`);
		}
	}
	async function Ot(e) {
		xe(e.id), h(null);
		try {
			await gn(e.id), O(`«${e.name}» повернуто з архіву`), await W();
		} catch {
			h(`Не вдалося повернути «${e.name}» з архіву`);
		} finally {
			xe(null);
		}
	}
	function kt(e, t) {
		e((e) => {
			let n = new Set(e);
			return n.has(t) ? n.delete(t) : n.add(t), n;
		});
	}
	return /* @__PURE__ */ z("div", {
		className: "animate-fade-up text-sq-text",
		children: [
			/* @__PURE__ */ R(ue, {
				glyph: pe,
				title: B ? "Меню" : "Товари",
				subtitle: B ? "Страви, ціни, порції й те, що бачить гість." : "Мітки, варіанти та залишки.",
				actions: /* @__PURE__ */ z(L, { children: [
					!B && /* @__PURE__ */ z(a, {
						to: "/admin/products/markdowns",
						className: "sq-btn-quiet",
						children: [/* @__PURE__ */ R(fe, { size: 20 }), "Уцінки"]
					}),
					!B && /* @__PURE__ */ z(a, {
						to: "/admin/products/history",
						className: "sq-btn-quiet",
						children: [/* @__PURE__ */ R(ne, { size: 20 }), "Історія змін"]
					}),
					/* @__PURE__ */ z(a, {
						to: "/admin/products/new",
						state: Qe,
						className: "pos-btn-primary min-h-11 px-4 rounded-sq text-[15px] gap-1.5",
						children: [/* @__PURE__ */ R(te, { size: 20 }), "Додати товар"]
					})
				] })
			}),
			D && /* @__PURE__ */ z("div", {
				className: "mb-5 rounded-sq bg-amber-50 text-amber-800 px-4 py-3 text-sm flex flex-wrap items-center gap-x-3 gap-y-1",
				role: "status",
				children: [
					/* @__PURE__ */ R("span", { children: D }),
					/* @__PURE__ */ R(a, {
						to: "/admin/products/markdowns",
						className: "font-semibold",
						children: "Переглянути уцінки"
					}),
					/* @__PURE__ */ R("button", {
						type: "button",
						className: "ml-auto font-semibold",
						onClick: () => O(null),
						"aria-label": "Сховати",
						children: "×"
					})
				]
			}),
			m && /* @__PURE__ */ R("div", {
				className: "mb-5 rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm",
				role: "alert",
				children: m
			}),
			/* @__PURE__ */ z("div", {
				className: "grid lg:grid-cols-[260px_1fr] gap-6 items-start",
				children: [/* @__PURE__ */ z("aside", {
					"aria-label": "Мітки",
					className: "rounded-card bg-sq-sidebar p-2 lg:sticky lg:top-6 lg:max-h-[calc(100vh-3rem)] lg:overflow-y-auto",
					children: [
						/* @__PURE__ */ R("p", {
							className: "px-2.5 pt-2 pb-1 text-xs font-semibold text-sq-muted",
							children: "Мітки"
						}),
						/* @__PURE__ */ z("div", {
							className: "space-y-0.5",
							children: [
								/* @__PURE__ */ R($, {
									active: H === "all",
									onClick: () => U("all"),
									icon: /* @__PURE__ */ R(de, {
										size: 20,
										className: "text-sq-secondary"
									}),
									label: "Усі товари"
								}),
								/* @__PURE__ */ R($, {
									active: H === "needs_review",
									onClick: () => U("needs_review"),
									icon: /* @__PURE__ */ R(re, {
										size: 20,
										className: "text-sq-secondary"
									}),
									label: B ? "Нові — заповніть" : "З приходу — перевірте",
									count: J
								}),
								/* @__PURE__ */ R($, {
									active: H === "no_photo",
									onClick: () => U("no_photo"),
									icon: /* @__PURE__ */ R(le, {
										size: 20,
										className: "text-sq-secondary"
									}),
									label: "Без фото",
									count: dt
								}),
								(B || tt) && /* @__PURE__ */ z(L, { children: [/* @__PURE__ */ R($, {
									active: H === "no_description",
									onClick: () => U("no_description"),
									icon: /* @__PURE__ */ R(A, {
										size: 20,
										className: "text-sq-secondary"
									}),
									label: "Без опису",
									count: ft,
									testId: "filter-no-description"
								}), /* @__PURE__ */ R($, {
									active: H === "no_composition",
									onClick: () => U("no_composition"),
									icon: /* @__PURE__ */ R(ne, {
										size: 20,
										className: "text-sq-secondary"
									}),
									label: "Без складу для гостя",
									count: pt,
									testId: "filter-no-composition"
								})] }),
								yt && /* @__PURE__ */ z(L, { children: [
									/* @__PURE__ */ R($, {
										active: H === "label_new",
										onClick: () => U("label_new"),
										icon: /* @__PURE__ */ R(E, {
											size: 20,
											className: "text-sq-secondary"
										}),
										label: "Новинки",
										count: ht,
										testId: "filter-label-new"
									}),
									/* @__PURE__ */ R($, {
										active: H === "label_hit",
										onClick: () => U("label_hit"),
										icon: /* @__PURE__ */ R(ie, {
											size: 20,
											className: "text-sq-secondary"
										}),
										label: "Хіти",
										count: Y,
										testId: "filter-label-hit"
									}),
									bt && /* @__PURE__ */ R($, {
										active: H === "label_recommended",
										onClick: () => U("label_recommended"),
										icon: /* @__PURE__ */ R(se, {
											size: 20,
											className: "text-sq-secondary"
										}),
										label: "Рекомендуємо",
										count: gt,
										testId: "filter-label-recommended"
									})
								] }),
								_t && /* @__PURE__ */ R($, {
									active: H === "till_home",
									onClick: () => U("till_home"),
									icon: /* @__PURE__ */ R(ae, {
										size: 20,
										className: "text-sq-secondary"
									}),
									label: "На головній каси",
									count: vt,
									testId: "filter-till-home"
								}),
								/* @__PURE__ */ R($, {
									active: at,
									onClick: () => U("archived"),
									icon: /* @__PURE__ */ R(oe, {
										size: 20,
										className: "text-sq-secondary"
									}),
									label: "Архів",
									count: mt
								}),
								et.map((e) => /* @__PURE__ */ R(Ni, {
									tag: e,
									depth: 1,
									filterTag: H,
									savingTagId: We,
									onFilter: U,
									onColor: (e, t) => void Ct(e, { color: t }),
									onCatalogBar: (e, t) => void Ct(e, { show_in_catalog_bar: t }),
									onStation: (e, t) => void Ct(e, { station: t }),
									showStation: Je.id === "cafe",
									onCreateChild: St
								}, e.id))
							]
						}),
						/* @__PURE__ */ z("form", {
							onSubmit: xt,
							className: "mt-3 mx-1 pt-4 pb-1 border-t border-sq-divider space-y-3",
							children: [
								/* @__PURE__ */ z("label", {
									className: "flex flex-col gap-1.5",
									children: [/* @__PURE__ */ R("span", {
										className: N,
										children: "Нова коренева група"
									}), /* @__PURE__ */ R("input", {
										className: ge,
										placeholder: "Назва",
										value: Ae,
										onChange: (e) => je(e.target.value),
										required: !0
									})]
								}),
								/* @__PURE__ */ z("div", {
									className: "space-y-2",
									children: [/* @__PURE__ */ R("p", {
										className: "text-[13px] font-medium text-sq-secondary",
										children: "Колір плитки"
									}), /* @__PURE__ */ R(Mi, {
										value: Me,
										onChange: Ne,
										size: "sm"
									})]
								}),
								/* @__PURE__ */ z("label", {
									className: "flex items-start gap-2.5 text-[15px] text-sq-text cursor-pointer",
									children: [/* @__PURE__ */ R("input", {
										type: "checkbox",
										className: `${_e} mt-1`,
										checked: Pe,
										onChange: (e) => Fe(e.target.checked)
									}), /* @__PURE__ */ z("span", { children: ["Показувати в рядку категорій", /* @__PURE__ */ R("span", {
										className: "block text-[13px] text-sq-muted",
										children: "Рядок категорій на касі"
									})] })]
								}),
								/* @__PURE__ */ R("button", {
									type: "submit",
									className: "pos-btn-primary w-full min-h-11 rounded-sq text-[15px]",
									children: "Додати групу"
								})
							]
						})
					]
				}), /* @__PURE__ */ z("div", {
					className: "space-y-4 min-w-0",
					children: [
						/* @__PURE__ */ z("div", {
							className: "flex items-center gap-2",
							children: [/* @__PURE__ */ R("input", {
								type: "search",
								className: "sq-input min-w-0 flex-1",
								"aria-label": "Пошук товарів",
								placeholder: B ? "Пошук: назва страви" : "Пошук: назва, колір, розмір, артикул, штрихкод",
								value: V,
								onChange: (e) => Ye(e.target.value)
							}), lt && /* @__PURE__ */ z("button", {
								type: "button",
								className: "sq-btn-quiet shrink-0",
								"aria-expanded": Ke || ct,
								onClick: () => qe((e) => !e),
								"data-testid": "narrow-toggle",
								children: [/* @__PURE__ */ R(M, { size: 20 }), "Відбір"]
							})]
						}),
						lt && (Ke || ct) && /* @__PURE__ */ R(Xn, {
							series: ot,
							narrow: Xe,
							onChange: Ze
						}),
						ct && /* @__PURE__ */ z("p", {
							className: "flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-[14px] text-sq-secondary",
							"data-testid": "narrow-summary",
							children: [/* @__PURE__ */ z("span", { children: [
								"За відбором: ",
								K.length,
								" ",
								P(K.length, "товар", "товари", "товарів"),
								",",
								" ",
								ut,
								" ",
								P(ut, "варіант", "варіанти", "варіантів"),
								". Цінники надрукуються лише для цих варіантів."
							] }), /* @__PURE__ */ R("button", {
								type: "button",
								className: "font-semibold text-sq-blue",
								onClick: () => {
									Ze(_n), qe(!1);
								},
								children: "Скинути відбір"
							})]
						}),
						K.length > 0 && !at && /* @__PURE__ */ z("div", {
							className: "flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-[13px]",
							children: [g.size < K.length && /* @__PURE__ */ z("button", {
								type: "button",
								className: "font-semibold text-sq-blue",
								onClick: () => _(new Set(K.map((e) => e.id))),
								children: [
									"Обрати всі показані (",
									K.length,
									")"
								]
							}), g.size > 0 && /* @__PURE__ */ R("button", {
								type: "button",
								className: "font-semibold text-sq-secondary",
								onClick: () => _(/* @__PURE__ */ new Set()),
								children: "Зняти вибір"
							})]
						}),
						g.size > 0 && /* @__PURE__ */ z("div", {
							className: "flex flex-wrap items-center gap-2 rounded-xl bg-sq-sidebar px-3 py-2.5",
							children: [
								/* @__PURE__ */ z("span", {
									className: "text-[15px] text-sq-secondary tabular-nums mr-1",
									children: ["Обрано: ", g.size]
								}),
								/* @__PURE__ */ R("div", {
									className: "w-56 max-w-full",
									children: /* @__PURE__ */ z("select", {
										className: "sq-input !bg-sq-surface",
										"aria-label": "Мітка для обраних",
										value: Ie,
										onChange: (e) => Le(e.target.value === "" ? "" : Number(e.target.value)),
										children: [/* @__PURE__ */ R("option", {
											value: "",
											children: "Мітка…"
										}), $e.map((e) => /* @__PURE__ */ R("option", {
											value: e.id,
											children: ve($e, e)
										}, e.id))]
									})
								}),
								/* @__PURE__ */ R("button", {
									type: "button",
									onClick: () => void wt(),
									className: "pos-btn-primary min-h-11 px-4 rounded-sq text-[15px]",
									children: "Додати мітку"
								}),
								Ue.length > 1 && /* @__PURE__ */ z(L, { children: [/* @__PURE__ */ R("div", {
									className: "w-56 max-w-full",
									children: /* @__PURE__ */ z("select", {
										className: "sq-input !bg-sq-surface",
										"aria-label": "Каса для обраних",
										value: Re,
										onChange: (e) => ze(e.target.value === "" ? "" : Number(e.target.value)),
										"data-testid": "bulk-register",
										children: [/* @__PURE__ */ R("option", {
											value: "",
											children: "Каса…"
										}), Ue.map((e) => /* @__PURE__ */ R("option", {
											value: e.registerNo,
											children: e.label
										}, e.registerNo))]
									})
								}), /* @__PURE__ */ R("button", {
									type: "button",
									onClick: () => void Et(),
									disabled: Re === "" || Be,
									className: "pos-btn-primary min-h-11 px-4 rounded-sq text-[15px] disabled:opacity-50",
									"data-testid": "bulk-register-apply",
									children: Be ? "Змінюю…" : "Змінити касу"
								})] }),
								_t && /* @__PURE__ */ z(L, { children: [/* @__PURE__ */ z("button", {
									type: "button",
									onClick: () => void Tt(!0),
									disabled: ce,
									className: "sq-btn-quiet",
									"data-testid": "bulk-till-home-on",
									children: [/* @__PURE__ */ R(ae, { size: 20 }), "На головну"]
								}), /* @__PURE__ */ R("button", {
									type: "button",
									onClick: () => void Tt(!1),
									disabled: ce,
									className: "sq-btn-quiet",
									"data-testid": "bulk-till-home-off",
									children: "Прибрати з головної"
								})] }),
								!B && /* @__PURE__ */ z(L, { children: [/* @__PURE__ */ z("button", {
									type: "button",
									onClick: () => x(!0),
									className: "sq-btn-quiet",
									children: [/* @__PURE__ */ R(ee, { size: 20 }), "Друк цінників"]
								}), /* @__PURE__ */ z("button", {
									type: "button",
									onClick: () => w(!0),
									className: "sq-btn-quiet",
									children: [/* @__PURE__ */ R(fe, { size: 20 }), "Уцінити"]
								})] })
							]
						}),
						S && /* @__PURE__ */ R(mn, {
							products: n.filter((e) => g.has(e.id)),
							onClose: () => w(!1),
							onApplied: (e) => {
								w(!1), _(/* @__PURE__ */ new Set()), O(`Уцінено ${Se(e.applied, e.markdown.products)}`), W();
							}
						}),
						b && /* @__PURE__ */ R(_i, {
							products: n.filter((e) => g.has(e.id)).map((e) => ct ? {
								...e,
								variants: zn(e, Xe)
							} : e),
							storeName: Ce,
							onClose: () => x(!1),
							onBarcodeGenerated: () => void W()
						}),
						H === "till_home" && /* @__PURE__ */ z("p", {
							className: "text-[14px] text-sq-secondary px-1 leading-snug",
							"data-testid": "till-home-hint",
							children: ["Ці товари касир бачить одразу, коли відкриває касу, — під папками, без пошуку.", vt === 0 && " Поки нічого не позначено, на головній — 24 товари, що продаються найчастіше. Позначте товари галочками в списку й натисніть «На головну»."]
						}),
						V.trim() !== "" && K.length === 0 && /* @__PURE__ */ z("p", {
							className: "text-[15px] text-sq-muted px-1",
							children: [
								"Нічого не знайдено за «",
								V.trim(),
								"»"
							]
						}),
						K.length > 0 ? /* @__PURE__ */ R("div", {
							role: "list",
							"aria-label": "Товари",
							className: "rounded-card bg-sq-surface shadow-card px-4",
							children: K.map((e) => /* @__PURE__ */ R(ji, {
								product: e,
								flatTags: $e,
								selected: g.has(e.id),
								onToggleSelect: () => kt(_, e.id),
								expanded: v.has(e.id),
								onToggleExpand: () => kt(y, e.id),
								onArchive: () => j(e),
								onRestore: () => void Ot(e),
								restoring: be === e.id,
								cardState: Qe,
								registerLabel: (e.fiscal_register ?? 1) > 1 ? Ue.find((t) => t.registerNo === e.fiscal_register)?.label ?? null : null
							}, e.id))
						}) : /* @__PURE__ */ z("div", {
							className: "py-12 flex flex-col items-center gap-3 text-center",
							children: [/* @__PURE__ */ R(pe, { size: 48 }), /* @__PURE__ */ R("p", {
								className: "text-[15px] text-sq-secondary",
								children: at && V.trim() === "" ? "В архіві нічого немає." : H === "no_photo" && V.trim() === "" ? "У всіх товарів є фото." : (H === "no_description" || H === "no_composition") && V.trim() === "" ? "Тут порожньо — у всіх страв усе заповнено." : "Немає товарів у цьому фільтрі."
							})]
						})
					]
				})]
			}),
			k && i(/* @__PURE__ */ R(me, {
				title: `Архівувати «${k.name}»?`,
				message: "Зникне з каси, історія продажів збережеться.",
				confirmLabel: "Архівувати",
				tone: "danger",
				onConfirm: () => void Dt(k),
				onCancel: () => j(null)
			}), document.body)
		]
	});
}
export { ea as ProductsPage };
