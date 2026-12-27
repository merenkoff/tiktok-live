import { useEffect as e, useMemo as t, useRef as n, useState as r } from "react";
import { createPortal as i } from "react-dom";
import { Link as a, useLocation as o, useNavigate as s, useSearchParams as c } from "react-router-dom";
import { DEFAULT_TAG_COLOR as l, TAG_COLORS as u, TAG_COLOR_KEYS as d, api as f, assetUrl as p, displayUnit as m, formatQuantity as h, formatUah as g, formatUahCompact as _, isTagColorKey as v, isWeighed as y, listPrinters as b, printLabel as x, unitPriceLabel as S, useAuthStore as C, usePosShell as w, useVertical as ee } from "@pos/platform";
import { A as T, D as E, E as te, N as D, S as O, T as ne, d as re, f as ie, g as k, j as ae, l as A, m as oe, o as se, p as ce, r as le, s as ue, t as de, v as et, w as tt, x as nt, y as j } from "./Page-B1f_23x0.js";
import { t as rt } from "./ConfirmSheet-ZNySQYJR.js";
import { a as it, i as at, n as ot, o as st, r as ct, s as lt, t as M } from "./formStyles-D6WRE0RY.js";
import { d as N, l as ut, n as dt, o as en, r as tn, t as nn } from "./markdownsApi-B1Iy2_uQ.js";
import { n as rn } from "./saveErrors-CKv8J4xz.js";
import { Fragment as P, jsx as F, jsxs as I } from "react/jsx-runtime";
import { n as an, r as on, t as sn } from "./tillHomeOffer-BpzZ76p6.js";
import { n as cn, t as ln } from "./menuOnly-BqoABokY.js";
// src/hooks/useDragScroll.ts
var un = 6;
function dn() {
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
			!n.moved && Math.hypot(r, i) > un && (n.moved = !0, e.setPointerCapture(t.pointerId)), n.moved && (e.scrollLeft = n.scrollLeft - r, e.scrollTop = n.scrollTop - i);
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
function er(e) {
	if (!e) return null;
	let t = /^\/pos-uploads\/([^/]+)\.(jpe?g|png|webp|gif)$/i.exec(e);
	return t && !t[1].endsWith(".t") ? `/pos-uploads/${t[1]}.t.webp` : null;
}
// src/lib/lineMoney.ts
function tr(e, t, n = 1) {
	if (n === 1) return e * t;
	if (!Number.isInteger(n) || n <= 0) throw Error(`price_per must be a positive integer, got ${n}`);
	return Math.floor((2 * e * t + n) / (2 * n));
}
// src/lib/weighed.ts
var nr = {
	г: "кг",
	мл: "л"
};
function rr(e) {
	return Number(e) > 1;
}
function ir(e, t = 1) {
	return rr(t) ? nr[e] ?? e : e;
}
// src/components/PhotoThumb.tsx
function ar({ imageUrl: e, thumbUrl: t, size: n, className: i = "w-full h-full object-cover", fallback: a = null }) {
	let o = function(e, t) {
		return [t ?? er(e), e].filter((e, t, n) => !!e && n.indexOf(e) === t);
	}(e, t), [s, c] = r({
		key: "",
		count: 0
	}), l = o.join("|"), u = s.key === l ? s.count : 0, d = u < o.length ? p(o[u]) : null;
	return d ? /* @__PURE__ */ F("img", {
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
	}) : /* @__PURE__ */ F(P, { children: a });
}
// src/lib/saleCode.ts
var or = {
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
}, sr = /^[A-Z0-9БГҐДЄЖЗИЇЙЛПФЦЧШЩЬЮЯ]{1,12}$/, cr = 64, lr = /^\d{1,3}$/;
function ur(e) {
	return e.replace(/[–—/]/g, "-");
}
var L = (e) => ur(e.toLowerCase());
function dr(e, t, n) {
	let { text: r } = t;
	if (L(e.product_name).includes(r) || L(e.label).includes(r)) return !0;
	for (let t of n) {
		let n = e.attributes?.[t];
		if (n != null && L(String(n)).includes(r)) return !0;
	}
	if (e.sale_code || e.sale_codes && e.sale_codes.length > 0) {
		let t = function(e) {
			let t = String(e ?? "").toUpperCase().replace(/[\s\-–—./\\_]+/g, "").replace(/[АВЕКМНОРСТУХІ]/g, (e) => or[e] ?? e);
			return sr.test(t) ? t : "";
		}(r);
		if (t !== "" && (t === e.sale_code || (e.sale_codes ?? []).includes(t))) return !0;
	}
	let i = e.sku ?? "", a = e.barcode ?? "";
	return t.shortNumber ? i.toLowerCase() === r || a === r : L(i).includes(r) || L(a).includes(r);
}
// src/lib/ean13.ts
var ei = [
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
], ti = [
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
], ni = ei.map((e) => e.replace(/[01]/g, (e) => e === "0" ? "1" : "0")), ri = [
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
], ii = "101", R = "01010", z = "101", ai = [
	0,
	2,
	46,
	48,
	92,
	94
];
function B(e) {
	return /^\d{13}$/.test(e);
}
function V(e) {
	let t = 0;
	for (let n = 0; n < e.length; n += 1) {
		let r = e.charCodeAt(n) - 48;
		t += n % 2 == 0 ? r : r * 3;
	}
	return (10 - t % 10) % 10;
}
function oi(e) {
	return B(e) ? V(e.slice(0, 12)) === e.charCodeAt(12) - 48 : !1;
}
function si(e) {
	if (!B(e)) throw Error(`not an EAN-13: ${e}`);
	let t = [...e].map(Number), n = ri[t[0]];
	return `${ii}${t.slice(1, 7).map((e, t) => n[t] === "L" ? ei[e] : ti[e]).join("")}${R}${t.slice(7).map((e) => ni[e]).join("")}${z}`;
}
function ci(e) {
	let t = si(e), n = [], r = 0;
	for (let e = 0; e < t.length; e++) t[e] === "1" ? r += 1 : (r > 0 && n.push([e - r, r]), r = 0);
	return r > 0 && n.push([t.length - r, r]), n;
}
// src/lib/priceTagLayout.ts
var H = {
	58: .75,
	80: .5
}, U = {
	58: 48,
	80: 72
};
function li(e) {
	return Math.min(e * H[e], U[e]);
}
function ui(e) {
	return `${Math.round(e * 1e3) / 1e3}mm`;
}
// src/lib/priceLabelLayout.ts
var di = .35, ea = 16, W = 1.15, ta = 1.12, na = 1.05, G = .5, K = {
	store: 2.1,
	name: 3.2,
	variant: 2.8,
	price: 6.4,
	old: 3.2,
	sku: 2.1
}, ra = {
	store: 1.7,
	name: 1.9,
	variant: 1.8,
	price: 3.6,
	old: 1.9,
	sku: 1.7
}, q = {
	landscape: {
		w: 54,
		h: 36
	},
	portrait: {
		w: 37,
		h: 54
	}
}, ia = 1e-6;
function J(e, t, n) {
	return Math.min(n, Math.max(t, e));
}
function Y(e) {
	return Math.round(e * 1e3) / 1e3;
}
function aa(e) {
	let t = {};
	for (let n of Object.keys(K)) t[n] = Y(Math.max(ra[n], K[n] * e));
	return t;
}
function oa(e, t) {
	let n = {};
	for (let r of Object.keys(e)) n[r] = Y(Math.max(ra[r], e[r] * t));
	return n;
}
function sa(e, t) {
	return Object.keys(e).every((n) => e[n] === t[n]);
}
function ca(e) {
	let { fonts: t } = e;
	return (e.showStore ? t.store * W + G : 0) + e.nameLines * t.name * ta + G + t.variant * W + G + t.price * na + G + e.barcodeMm + (e.skuOwnLine ? G + t.sku * W : 0);
}
var la = ra.sku, ua = G + la * W, da = {
	text: W,
	name: ta,
	price: na
};
function eo(e, t = {}) {
	var n;
	let r = {
		w: e.widthMm,
		h: e.heightMm
	}, i = e.rotate === 90 || e.rotate === 270, a = i ? {
		w: r.h,
		h: r.w
	} : {
		w: r.w,
		h: r.h
	}, o = (n = r.w) >= 76 && n <= 82 ? 4.5 : J(n * .05, 1.2, 2), s = function(e) {
		return J(e * .06, 1.2, 2);
	}(r.h), c = i ? {
		x: s,
		y: o
	} : {
		x: o,
		y: s
	}, l = {
		w: a.w - 2 * c.x,
		h: a.h - 2 * c.y
	}, u = a.w >= a.h * .85 ? "landscape" : "portrait", d = q[u], f = aa(J(Math.min(l.w / d.w, l.h / d.h), .6, 2)), p = Math.min(l.w / 117, di), m = ea * p, h = l.h >= (u === "portrait" ? 40 : 30), g = 2, _ = J(l.h * .28, 6, 14), v = u === "portrait", y = () => ca({
		fonts: f,
		showStore: h,
		nameLines: g,
		skuOwnLine: v,
		barcodeMm: _ + m
	});
	for (let e = 0; e < 60 && y() > l.h + ia; e += 1) {
		let e = y() - l.h;
		if (_ > 8.000001) _ = Math.max(8, _ - e);
		else if (h) h = !1;
		else if (_ > 6.000001) _ = Math.max(6, _ - e);
		else if (g === 2) g = 1;
		else {
			let e = oa(f, .94);
			if (sa(e, f)) break;
			f = e;
		}
	}
	let b = !1;
	if (t.attribution) {
		let e = ua - (l.h - y());
		e > ia && _ - e >= 5.999999 && (_ -= e), b = l.h - y() >= ua - ia;
	}
	let x = [];
	return p < .264 && x.push("barcode_small"), y() > l.h + .05 && x.push("cramped"), {
		page: r,
		rotate: e.rotate,
		box: a,
		pad: c,
		orientation: u,
		fonts: f,
		showStore: h,
		nameLines: g,
		skuOwnLine: v,
		barcode: {
			moduleMm: Y(p),
			widthMm: Y(p * 117),
			barMm: Y(_),
			heightMm: Y(_ + m),
			barModules: Y(_ / p)
		},
		attributionRoom: b,
		warnings: x
	};
}
function to(e) {
	return (e.rotate === 90 || e.rotate === 270) && e.page.w > e.page.h ? Y(e.page.h - e.page.w) : 0;
}
function no(e) {
	let { w: t, h: n } = e.page, r = to(e);
	switch (e.rotate) {
		case 90: return r === 0 ? `translateX(${t}mm) rotate(90deg)` : `translate(${t}mm, ${Y(-r)}mm) rotate(90deg)`;
		case 180: return `translate(${t}mm, ${n}mm) rotate(180deg)`;
		case 270: return `translateY(${Y(n - r)}mm) rotate(270deg)`;
	}
}
var ro = {
	" ": .278,
	".": .278,
	",": .278,
	"₴": .62
};
function io(e) {
	let t = 0;
	for (let n of e) t += /\d/.test(n) ? .556 : ro[n] ?? .6;
	return t;
}
function ao(e, t, n, r) {
	let i = e.box.w - 2 * e.pad.x, a = i - (e.orientation === "landscape" && r ? Math.min(function(e) {
		return [...e].length * .6;
	}(r) * e.fonts.sku, i / 3) + 1 : 0), o = io(t) * e.fonts.price + (n ? io(n) * e.fonts.old + e.fonts.old * .4 : 0), s = o > a ? Math.max(.6, a / o) : 1;
	return {
		price: Y(e.fonts.price * s),
		old: Y(e.fonts.old * s)
	};
}
// src/lib/priceSheetLayout.ts
var oo = {
	w: 210,
	h: 297
}, so = 1e-9;
function co(e, t) {
	return Math.max(1, Math.floor(e / t + so));
}
function lo(e) {
	return Math.round(e * 1e3) / 1e3;
}
function uo(e, t) {
	let n = e === "portrait" ? {
		w: oo.w,
		h: oo.h
	} : {
		w: oo.h,
		h: oo.w
	}, r = {
		w: n.w - 10,
		h: n.h - 10
	}, i = co(r.w, t.w), a = co(r.h, t.h);
	return {
		orientation: e,
		page: n,
		cell: t,
		cols: i,
		rows: a,
		perSheet: i * a,
		origin: {
			x: lo(Math.max(0, 5 + (r.w - i * t.w) / 2)),
			y: lo(Math.max(0, 5 + (r.h - a * t.h) / 2))
		}
	};
}
function es(e) {
	let t = {
		w: e.widthMm,
		h: e.heightMm
	}, n = uo("portrait", t), r = uo("landscape", t);
	return r.perSheet > n.perSheet ? r : n;
}
// src/lib/priceTag.ts
function ts(e) {
	return e.label.trim();
}
function ns(e, t = "шт") {
	return t === "шт" ? Math.max(1, Math.floor(e) || 0) : 1;
}
function rs(e, t) {
	return t.map(({ product: t, variant: n, copies: r }) => ({
		storeName: e,
		productName: t.name.trim(),
		variantLabel: ts(n),
		priceCents: n.price_cents,
		...function(e) {
			let t = e.price_per ?? 1;
			return rr(t) ? {
				priceUnit: ir(e.unit, t),
				perHundred: {
					cents: tr(100, e.price_cents, t),
					label: `за 100 ${e.unit}`
				}
			} : {};
		}(n),
		compareAtCents: n.compare_at_cents != null && n.compare_at_cents > n.price_cents ? n.compare_at_cents : null,
		sku: n.sku?.trim() || null,
		barcode: n.barcode && oi(n.barcode.trim()) ? n.barcode.trim() : null,
		copies: r == null ? ns(n.quantity, n.unit) : Math.max(0, Math.floor(r))
	}));
}
function is(e) {
	return e.flatMap((e) => Array.from({ length: e.copies }, () => e));
}
// src/lib/sessionKeys.ts
var as = "pos_support_tab";
function os() {
	return function() {
		try {
			return globalThis.sessionStorage?.getItem(as) === "1";
		} catch {
			return !1;
		}
	}() ? sessionStorage : localStorage;
}
// src/lib/attribution.ts
var ss = "the-live.shop", cs = "pos_auth";
function ls() {
	try {
		let e = os().getItem(cs);
		return e ? JSON.parse(e)?.store?.attribution === !0 : !1;
	} catch {
		return !1;
	}
}
// src/components/PriceTagsPrintable.tsx
var us = 5, ds = 14, ec = 16;
function tc(e) {
	return (e / 100).toFixed(2).replace(/\.00$/, "");
}
function nc({ code: e, barModules: t = 40, className: n = "price-tag-barcode", style: r }) {
	if (!oi(e)) return null;
	let i = [...e], a = t + ec, o = t + ds;
	return /* @__PURE__ */ I("svg", {
		className: n,
		style: r,
		viewBox: `0 0 117 ${a}`,
		preserveAspectRatio: "none",
		role: "img",
		"aria-label": e,
		children: [
			/* @__PURE__ */ F("rect", {
				x: 0,
				y: 0,
				width: 117,
				height: a,
				fill: "#fff"
			}),
			/* @__PURE__ */ F("g", {
				shapeRendering: "crispEdges",
				fill: "#000",
				children: ci(e).map(([e, n]) => /* @__PURE__ */ F("rect", {
					x: 11 + e,
					y: 0,
					width: n,
					height: ai.includes(e) ? t + us : t
				}, e))
			}),
			/* @__PURE__ */ I("g", {
				fill: "#000",
				fontFamily: "'Courier New', monospace",
				fontSize: 9,
				textAnchor: "middle",
				children: [
					/* @__PURE__ */ F("text", {
						x: 5.5,
						y: o,
						children: i[0]
					}),
					i.slice(1, 7).map((e, t) => /* @__PURE__ */ F("text", {
						x: 14 + t * 7 + 3.5,
						y: o,
						children: e
					}, `l${t}`)),
					i.slice(7).map((e, t) => /* @__PURE__ */ F("text", {
						x: 61 + t * 7 + 3.5,
						y: o,
						children: e
					}, `r${t}`))
				]
			})
		]
	});
}
function rc({ tags: e, paperWidth: t = 58, media: n }) {
	if (!e || typeof document > "u") return null;
	let r = ls();
	if (n?.kind === "sheet") return i(/* @__PURE__ */ F("div", {
		className: "price-tag-print-area",
		"data-media": "sheet",
		children: /* @__PURE__ */ F(lc, {
			tags: e,
			spec: n
		})
	}), document.body);
	if (n?.kind === "label") {
		let t = eo(n, { attribution: r }), a = is(e);
		return i(/* @__PURE__ */ I("div", {
			className: "price-tag-print-area",
			"data-media": "label",
			"data-label": `${t.page.w}x${t.page.h}@${t.rotate}`,
			children: [/* @__PURE__ */ F("style", { children: function(e) {
				let t = (e) => `${Math.round(e * 1e3) / 1e3}mm`;
				return `@page { size: ${t(e.page.w)} ${t(e.page.h)}; margin: 0; }`;
			}(t) }), a.map((e, n) => /* @__PURE__ */ F(sc, {
				tag: e,
				layout: t,
				last: n === a.length - 1
			}, n))]
		}), document.body);
	}
	return i(/* @__PURE__ */ F("div", {
		className: "price-tag-print-area",
		"data-paper": t,
		style: {
			"--tag-w": ui(li(t)),
			"--tag-barcode-h": ui(function(e) {
				return function(e) {
					return li(e) / 117;
				}(e) * 56;
			}(t))
		},
		children: is(e).map((e, t) => /* @__PURE__ */ I("div", {
			className: "price-tag",
			children: [
				/* @__PURE__ */ F("p", {
					className: "price-tag-store",
					children: e.storeName
				}),
				/* @__PURE__ */ F("p", {
					className: "price-tag-name",
					children: e.productName
				}),
				e.variantLabel && /* @__PURE__ */ F("p", {
					className: "price-tag-variant",
					children: e.variantLabel
				}),
				e.compareAtCents != null && /* @__PURE__ */ I("p", {
					className: "price-tag-old",
					children: [tc(e.compareAtCents), " ₴"]
				}),
				/* @__PURE__ */ I("p", {
					className: "price-tag-price",
					children: [
						tc(e.priceCents),
						" ₴",
						e.priceUnit ? `/${e.priceUnit}` : ""
					]
				}),
				e.perHundred && /* @__PURE__ */ I("p", {
					className: "price-tag-per",
					children: [
						tc(e.perHundred.cents),
						" ₴ ",
						e.perHundred.label
					]
				}),
				e.barcode ? /* @__PURE__ */ F(nc, { code: e.barcode }) : /* @__PURE__ */ F("p", {
					className: "price-tag-digits",
					children: "без штрихкоду"
				}),
				e.sku && /* @__PURE__ */ F("p", {
					className: "price-tag-sku",
					children: e.sku
				}),
				r && /* @__PURE__ */ F("p", {
					className: "price-tag-attribution",
					children: "the-live.shop"
				})
			]
		}, t))
	}), document.body);
}
var ic = "'Helvetica Neue', Arial, sans-serif", ac = "'Courier New', monospace";
function X(e) {
	return `${Math.round(e * 1e3) / 1e3}mm`;
}
var oc = {
	whiteSpace: "nowrap",
	overflow: "hidden",
	textOverflow: "ellipsis"
};
function sc({ tag: e, layout: t, last: n = !0 }) {
	let { fonts: r, barcode: i } = t, a = t.orientation === "landscape", o = `${tc(e.priceCents)} ₴${e.priceUnit ? `/${e.priceUnit}` : ""}`, s = e.compareAtCents == null ? null : `${tc(e.compareAtCents)} ₴`, c = e.perHundred ? [e.variantLabel, `${tc(e.perHundred.cents)} ₴ ${e.perHundred.label}`].filter(Boolean).join(" · ") : e.variantLabel, l = ao(t, o, s, e.sku), u = X(G), d = da;
	return /* @__PURE__ */ F("div", {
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
		children: /* @__PURE__ */ I("div", {
			className: "price-label-body",
			"data-orientation": t.orientation,
			style: {
				position: "absolute",
				left: 0,
				top: X(to(t)),
				width: X(t.box.w),
				height: X(t.box.h),
				padding: `${X(t.pad.y)} ${X(t.pad.x)}`,
				boxSizing: "border-box",
				transform: no(t),
				transformOrigin: "0 0",
				display: "flex",
				flexDirection: "column",
				justifyContent: "space-between",
				fontFamily: ic,
				fontSize: X(r.sku),
				lineHeight: d.text,
				textAlign: a ? "left" : "center"
			},
			children: [/* @__PURE__ */ I("div", { children: [
				t.showStore && /* @__PURE__ */ F("p", {
					className: "price-label-store",
					style: {
						...oc,
						margin: `0 0 ${u}`,
						fontSize: X(r.store),
						lineHeight: d.text,
						textTransform: "uppercase",
						letterSpacing: "0.3px"
					},
					children: e.storeName
				}),
				/* @__PURE__ */ F("p", {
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
				/* @__PURE__ */ F("p", {
					className: "price-label-variant",
					style: {
						...oc,
						margin: `${u} 0 0`,
						fontSize: X(r.variant),
						lineHeight: d.text,
						minHeight: X(r.variant * d.text)
					},
					children: c
				})
			] }), /* @__PURE__ */ I("div", { children: [
				/* @__PURE__ */ I("div", {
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
					children: [a && /* @__PURE__ */ F("span", {
						className: "price-label-sku",
						style: {
							...oc,
							flex: "1 1 auto",
							minWidth: 0,
							fontFamily: ac,
							fontSize: X(r.sku)
						},
						children: e.sku ?? ""
					}), /* @__PURE__ */ I("span", {
						style: {
							flex: "none",
							whiteSpace: "nowrap"
						},
						children: [s && /* @__PURE__ */ F("span", {
							className: "price-label-old",
							style: {
								fontSize: X(l.old),
								textDecoration: "line-through",
								marginRight: X(l.old * .4)
							},
							children: s
						}), /* @__PURE__ */ F("span", {
							className: "price-label-price",
							style: { fontWeight: 700 },
							children: o
						})]
					})]
				}),
				/* @__PURE__ */ F("div", {
					style: {
						height: X(i.heightMm),
						display: "flex",
						justifyContent: "center",
						alignItems: "center"
					},
					children: e.barcode ? /* @__PURE__ */ F(nc, {
						code: e.barcode,
						barModules: i.barModules,
						className: "price-label-barcode",
						style: {
							display: "block",
							width: X(i.widthMm),
							height: X(i.heightMm)
						}
					}) : /* @__PURE__ */ F("span", {
						style: {
							fontFamily: ac,
							fontSize: X(r.sku)
						},
						children: "без штрихкоду"
					})
				}),
				t.skuOwnLine && /* @__PURE__ */ F("p", {
					className: "price-label-sku",
					style: {
						...oc,
						margin: `${u} 0 0`,
						fontFamily: ac,
						fontSize: X(r.sku),
						lineHeight: d.text,
						minHeight: X(r.sku * d.text)
					},
					children: e.sku ?? ""
				}),
				t.attributionRoom && /* @__PURE__ */ F("p", {
					className: "price-label-attribution",
					style: {
						...oc,
						margin: `${u} 0 0`,
						fontSize: X(la),
						lineHeight: d.text,
						textAlign: "center"
					},
					children: "the-live.shop"
				})
			] })]
		})
	});
}
var cc = "1px dashed #888";
function lc({ tags: e, spec: t }) {
	let n = es(t), r = eo(t, { attribution: ls() }), i = is(e), a = [];
	for (let e = 0; e < i.length; e += n.perSheet) a.push(i.slice(e, e + n.perSheet));
	return /* @__PURE__ */ I(P, { children: [/* @__PURE__ */ F("style", { children: `@page { size: ${n.page.w}mm ${n.page.h}mm; margin: 0; }` }), a.map((e, t) => {
		let i = t === a.length - 1;
		return /* @__PURE__ */ F("div", {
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
				let i = function(e, t) {
					let n = t % e.cols, r = Math.floor(t / e.cols);
					return {
						col: n,
						row: r,
						x: lo(e.origin.x + n * e.cell.w),
						y: lo(e.origin.y + r * e.cell.h)
					};
				}(n, t);
				return /* @__PURE__ */ I("div", {
					className: "price-sheet-cell",
					style: {
						position: "absolute",
						left: X(i.x),
						top: X(i.y),
						width: X(n.cell.w),
						height: X(n.cell.h)
					},
					children: [/* @__PURE__ */ F(sc, {
						tag: e,
						layout: r
					}), /* @__PURE__ */ F("div", {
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
							borderRight: cc,
							borderBottom: cc,
							...i.row === 0 ? { borderTop: cc } : {},
							...i.col === 0 ? { borderLeft: cc } : {}
						}
					})]
				}, t);
			})
		}, t);
	})] });
}
// src/modules/products/components/MarkdownDialog.tsx
var uc = 300;
function dc({ products: n, onClose: i, onApplied: a }) {
	let [o, s] = r(""), [c, l] = r("100"), [u, d] = r(""), [f, p] = r(""), [m, h] = r(null), [_, v] = r(null), [y, b] = r(!1), [x, S] = r(null), C = t(() => n.map((e) => e.id), [n]), w = function(e) {
		let t = Number(e.trim());
		return Number.isInteger(t) && t >= 1 && t <= 99 ? t : null;
	}(o);
	e(() => {
		if (w == null) {
			h(null), v(null);
			return;
		}
		let e = !1, t = setTimeout(() => {
			ut({
				product_ids: C,
				percent: w,
				rounding: Number(c),
				ends_on: null,
				name: ""
			}).then((t) => {
				e || (h(t), v(null));
			}).catch((t) => {
				e || (h(null), v(rn(t, "Не вдалося порахувати уцінку")));
			});
		}, uc);
		return () => {
			e = !0, clearTimeout(t);
		};
	}, [
		w,
		c,
		C
	]);
	async function ee(e) {
		if (e.preventDefault(), !y) {
			if (w == null) S("Вкажіть відсоток знижки від 1 до 99");
			else {
				b(!0), S(null);
				try {
					a(await tn({
						product_ids: C,
						percent: w,
						rounding: Number(c),
						ends_on: u || null,
						name: f.trim()
					}));
				} catch (e) {
					S(rn(e, "Не вдалося уцінити"));
				} finally {
					b(!1);
				}
			}
		}
	}
	let T = m?.items[0] ?? null, E = m ? en(m.skipped) : [], te = !y && w != null && (m?.items.length ?? 0) > 0;
	return /* @__PURE__ */ I(lt, {
		title: "Уцінити",
		description: `Обрано товарів: ${n.length}. Знижка рахується від старої ціни, тож повторна уцінка не подвоюється; стара ціна лишиться закресленою на касі й на цінику.`,
		onClose: i,
		onSubmit: (e) => void ee(e),
		size: "md",
		testId: "markdown-dialog",
		footer: /* @__PURE__ */ I(P, { children: [/* @__PURE__ */ F("button", {
			type: "button",
			className: "sq-btn-quiet",
			onClick: i,
			disabled: y,
			children: "Скасувати"
		}), /* @__PURE__ */ F("button", {
			type: "submit",
			className: "pos-btn-primary min-h-11 px-5 rounded-sq text-[15px]",
			disabled: !te,
			"data-testid": "markdown-apply",
			children: y ? "Уцінюємо…" : m && m.items.length > 0 ? `Уцінити ${m.items.length}` : "Уцінити"
		})] }),
		children: [
			/* @__PURE__ */ I("div", {
				className: "grid gap-4 sm:grid-cols-[120px_minmax(0,1fr)]",
				children: [/* @__PURE__ */ I("label", {
					className: "flex flex-col gap-1.5",
					children: [/* @__PURE__ */ F("span", {
						className: M,
						children: "Знижка, %"
					}), /* @__PURE__ */ F("input", {
						className: "sq-input tabular-nums",
						inputMode: "numeric",
						placeholder: "30",
						value: o,
						onChange: (e) => s(e.target.value),
						required: !0,
						autoFocus: !0
					})]
				}), /* @__PURE__ */ I("div", {
					className: "flex flex-col gap-1.5",
					children: [/* @__PURE__ */ F("span", {
						className: M,
						children: "Округлення нової ціни"
					}), /* @__PURE__ */ F(le, {
						ariaLabel: "Округлення нової ціни",
						value: c,
						options: nn,
						onChange: l
					})]
				})]
			}),
			/* @__PURE__ */ I("div", {
				className: "grid gap-4 sm:grid-cols-2 mt-4",
				children: [/* @__PURE__ */ I("div", {
					className: "flex flex-col gap-1.5",
					children: [/* @__PURE__ */ I("label", {
						className: "flex flex-col gap-1.5",
						children: [/* @__PURE__ */ F("span", {
							className: M,
							children: "Діє до"
						}), /* @__PURE__ */ F("input", {
							type: "date",
							className: "sq-input tabular-nums",
							value: u,
							onChange: (e) => d(e.target.value)
						})]
					}), /* @__PURE__ */ F("p", {
						className: "text-[13px] text-sq-muted",
						children: "Порожньо — поки не завершите вручну. З датою ціни повернуться самі наступного дня."
					})]
				}), /* @__PURE__ */ I("label", {
					className: "flex flex-col gap-1.5",
					children: [/* @__PURE__ */ F("span", {
						className: M,
						children: "Назва (необов’язково)"
					}), /* @__PURE__ */ F("input", {
						className: "sq-input",
						placeholder: w == null ? "Літо −30 %" : `Уцінка −${w} %`,
						value: f,
						maxLength: 80,
						onChange: (e) => p(e.target.value)
					})]
				})]
			}),
			/* @__PURE__ */ F("div", {
				className: "mt-5 rounded-xl bg-sq-sidebar px-4 py-3 text-[15px] space-y-1",
				"data-testid": "markdown-preview",
				children: w == null ? /* @__PURE__ */ F("p", {
					className: "text-sq-muted",
					children: "Вкажіть відсоток — покажемо, що зміниться."
				}) : _ ? /* @__PURE__ */ F("p", {
					className: "text-red-700",
					children: _
				}) : m ? /* @__PURE__ */ I(P, { children: [
					/* @__PURE__ */ F("p", {
						className: "text-sq-text",
						children: m.items.length > 0 ? `Уцінимо ${dt(m.items.length, m.products)}` : "Немає що уцінювати серед обраних"
					}),
					T && /* @__PURE__ */ I("p", {
						className: "text-sq-secondary tabular-nums",
						children: [
							"Наприклад, ",
							T.product_name,
							T.label ? ` · ${T.label}` : "",
							": ",
							g(T.compare_at_after),
							" →",
							" ",
							g(T.price_after)
						]
					}),
					E.length > 0 && /* @__PURE__ */ I("p", {
						className: "text-[13px] text-sq-muted",
						children: ["Пропустимо: ", E.map((e) => `${e.label} — ${e.count}`).join("; ")]
					})
				] }) : /* @__PURE__ */ F("p", {
					className: "text-sq-muted",
					children: "Рахуємо…"
				})
			}),
			x && /* @__PURE__ */ F("p", {
				role: "alert",
				className: "mt-3 rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm",
				children: x
			})
		]
	});
}
// src/modules/products/data/productsApi.ts
function el(e, t) {
	return f.posRequest("post", "/products/till-home", {
		product_ids: e,
		on: t
	});
}
function tl(e) {
	return f.posRequest("post", `/products/${e}/restore`);
}
// src/modules/products/lib/listNarrow.ts
var nl = {
	ranges: [],
	madeFrom: "",
	madeTo: ""
}, rl = /^([^0-9]*)([0-9]+)$/, il = 2, al = 6, ol = 20, sl = 32, cl = /^\d{4}-\d{2}-\d{2}$/, ll = 2e3, ul = /[\s,;]+/;
function dl(e) {
	let t = rl.exec((e ?? "").trim());
	return t ? {
		prefix: t[1] ?? "",
		digits: t[2] ?? ""
	} : null;
}
function eu(e, t) {
	let n = e.replace(/^0+(?=\d)/, ""), r = t.replace(/^0+(?=\d)/, "");
	return n.length === r.length ? n < r ? -1 : +(n > r) : n.length < r.length ? -1 : 1;
}
function tu(e) {
	let t = /* @__PURE__ */ new Map();
	for (let n of e) if (n.is_active !== !1) for (let e of n.variants) {
		if (e.is_active === !1) continue;
		let n = dl(e.sku);
		if (!n) continue;
		let r = (e.sku ?? "").trim(), i = t.get(n.prefix);
		i ? (i.count += 1, eu(n.digits, i.firstDigits) < 0 && (i.first = r, i.firstDigits = n.digits), eu(n.digits, i.lastDigits) > 0 && (i.last = r, i.lastDigits = n.digits)) : t.set(n.prefix, {
			first: r,
			last: r,
			firstDigits: n.digits,
			lastDigits: n.digits,
			count: 1
		});
	}
	return [...t.entries()].filter(([, e]) => e.count >= il).map(([e, t]) => ({
		prefix: e,
		count: t.count,
		first: t.first,
		last: t.last
	})).sort((e, t) => t.count - e.count || e.prefix.localeCompare(t.prefix)).slice(0, al);
}
function nu(e) {
	return e.ranges.filter((e) => e.from !== "" || e.to !== "");
}
function ru(e) {
	let t = (e.exact ?? "").split(ul).map(iu).filter((e) => e !== "");
	return [...new Set(t)];
}
function iu(e) {
	return (e ?? "").trim().toLowerCase();
}
function au(e) {
	if (!e) return "";
	let t = new Date(e);
	if (Number.isNaN(t.getTime())) return "";
	let n = (e) => String(e).padStart(2, "0");
	return `${t.getFullYear()}-${n(t.getMonth() + 1)}-${n(t.getDate())}`;
}
function ou(e, t) {
	if (t.length === 0) return !0;
	let n = dl(e);
	return n ? t.some((e) => e.prefix === n.prefix && (e.from === "" || eu(n.digits, e.from) >= 0) && (e.to === "" || eu(n.digits, e.to) <= 0)) : !1;
}
function su(e, t) {
	if (t.length === 0) return !0;
	let n = iu(e);
	return n !== "" && t.includes(n);
}
function cu(e, t) {
	return t.madeFrom === "" && t.madeTo === "" || e !== "" && (t.madeFrom === "" || e >= t.madeFrom) && (t.madeTo === "" || e <= t.madeTo);
}
function lu(e, t) {
	let n = nu(t), r = ru(t);
	return e.variants.filter((i) => i.is_active !== !1 && ou(i.sku, n) && su(i.sku, r) && cu(au(i.created_at ?? e.created_at), t));
}
function uu(e, t) {
	let n = e.ranges.filter((e) => e.prefix !== t.prefix), r = du(t.from), i = du(t.to);
	return {
		...e,
		ranges: r === "" && i === "" ? n : [...n, {
			prefix: t.prefix,
			from: r,
			to: i
		}]
	};
}
function du(e) {
	return e.replace(/\D+/g, "").slice(0, ol);
}
var ed = "art", td = "made", nd = "sku", rd = /^(\d*)-(\d*):(.*)$/s, id = /^(\d{4}-\d{2}-\d{2})?\.\.(\d{4}-\d{2}-\d{2})?$/;
function ad(e) {
	let t = nl;
	for (let n of e.getAll(ed)) {
		let e = rd.exec(n);
		if (!e) continue;
		let [, r = "", i = "", a = ""] = e;
		r.length > ol || i.length > ol || a.length > sl || /\d/.test(a) || (t = uu(t, {
			prefix: a,
			from: r,
			to: i
		}));
	}
	let n = id.exec(e.get(td) ?? "");
	n && (t = {
		...t,
		madeFrom: n[1] ?? "",
		madeTo: n[2] ?? ""
	});
	let r = e.get(nd);
	return r !== null && r.trim() !== "" && (t = {
		...t,
		exact: r.slice(0, ll)
	}), t;
}
function od(e, t) {
	let n = new URLSearchParams(e);
	n.delete(ed), n.delete(td), n.delete(nd);
	for (let e of nu(t)) n.append(ed, `${e.from}-${e.to}:${e.prefix}`);
	let r = cl.test(t.madeFrom) ? t.madeFrom : "", i = cl.test(t.madeTo) ? t.madeTo : "";
	(r !== "" || i !== "") && n.set(td, `${r}..${i}`);
	let a = (t.exact ?? "").slice(0, ll);
	return a.trim() !== "" && n.set(nd, a), n;
}
// src/modules/products/components/ListNarrowPanel.tsx
var sd = [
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
function cd({ series: e, narrow: t, onChange: n }) {
	let r = [...e, ...t.ranges.filter((t) => !e.some((e) => e.prefix === t.prefix)).map((e) => ({
		prefix: e.prefix,
		count: 0,
		first: "",
		last: ""
	}))], i = /* @__PURE__ */ new Date();
	return /* @__PURE__ */ I("div", {
		className: "rounded-xl bg-sq-sidebar px-3 py-3 space-y-3",
		"data-testid": "list-narrow",
		children: [
			/* @__PURE__ */ I("div", {
				className: "space-y-2",
				children: [
					/* @__PURE__ */ F("p", {
						className: M,
						children: "Точний артикул"
					}),
					/* @__PURE__ */ F("input", {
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
					/* @__PURE__ */ F("p", {
						className: "text-[13px] text-sq-muted leading-snug",
						children: "Лише товари з таким самим артикулом, не з частиною його. Кілька — через кому або пробіл."
					})
				]
			}),
			r.length > 0 && /* @__PURE__ */ I("div", {
				className: "space-y-2",
				children: [/* @__PURE__ */ F("p", {
					className: "text-[13px] font-semibold text-sq-secondary",
					children: "Артикул"
				}), r.map((e) => {
					let r = t.ranges.find((t) => t.prefix === e.prefix), i = e.prefix === "" ? "лише цифри" : `«${e.prefix}…»`;
					return /* @__PURE__ */ I("div", {
						className: "flex flex-wrap items-center gap-2",
						"data-testid": `narrow-series-${e.prefix}`,
						children: [
							/* @__PURE__ */ F("span", {
								className: "w-44 max-w-full text-[14px] leading-snug",
								children: e.count > 0 ? /* @__PURE__ */ I(P, { children: [/* @__PURE__ */ I("span", {
									className: "tabular-nums",
									children: [
										e.first,
										" … ",
										e.last
									]
								}), /* @__PURE__ */ I("span", {
									className: "block text-[13px] text-sq-muted",
									children: [
										e.count,
										" ",
										N(e.count, "артикул", "артикули", "артикулів")
									]
								})] }) : /* @__PURE__ */ I("span", {
									className: "text-sq-muted",
									children: ["Серія ", i]
								})
							}),
							/* @__PURE__ */ I("label", {
								className: "flex items-center gap-1.5 text-[14px] text-sq-secondary",
								children: ["від", /* @__PURE__ */ F("input", {
									className: "sq-input !bg-sq-surface w-28 tabular-nums",
									inputMode: "numeric",
									"aria-label": `Артикул від, серія ${i}`,
									placeholder: "номер",
									value: r?.from ?? "",
									onChange: (i) => n(uu(t, {
										prefix: e.prefix,
										from: du(i.target.value),
										to: r?.to ?? ""
									}))
								})]
							}),
							/* @__PURE__ */ I("label", {
								className: "flex items-center gap-1.5 text-[14px] text-sq-secondary",
								children: ["до", /* @__PURE__ */ F("input", {
									className: "sq-input !bg-sq-surface w-28 tabular-nums",
									inputMode: "numeric",
									"aria-label": `Артикул до, серія ${i}`,
									placeholder: "останній",
									value: r?.to ?? "",
									onChange: (i) => n(uu(t, {
										prefix: e.prefix,
										from: r?.from ?? "",
										to: du(i.target.value)
									}))
								})]
							})
						]
					}, e.prefix);
				})]
			}),
			/* @__PURE__ */ I("div", {
				className: "space-y-2",
				children: [
					/* @__PURE__ */ F("p", {
						className: M,
						children: "Коли завели в програму"
					}),
					/* @__PURE__ */ I("div", {
						className: "flex flex-wrap items-center gap-2",
						children: [
							/* @__PURE__ */ I("label", {
								className: "flex items-center gap-1.5 text-[14px] text-sq-secondary",
								children: ["від", /* @__PURE__ */ F("input", {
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
							/* @__PURE__ */ I("label", {
								className: "flex items-center gap-1.5 text-[14px] text-sq-secondary",
								children: ["до", /* @__PURE__ */ F("input", {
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
							sd.map((e) => /* @__PURE__ */ F("button", {
								type: "button",
								className: "sq-btn-quiet",
								onClick: () => n({
									...t,
									madeFrom: function(e, t) {
										return au(new Date(e.getFullYear(), e.getMonth(), e.getDate() - t).toISOString());
									}(i, e.back),
									madeTo: ""
								}),
								children: e.label
							}, e.label))
						]
					}),
					/* @__PURE__ */ F("p", {
						className: "text-[13px] text-sq-muted leading-snug",
						children: "Рахується і нова картка, і розмір чи колір, доданий у стару."
					})
				]
			})
		]
	});
}
// src/lib/priceTagMedia.ts
var ld = [
	0,
	90,
	180,
	270
], ud = {
	min: 20,
	max: 110
}, dd = {
	min: 15,
	max: 200
}, ef = [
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
], tf = {
	widthMm: 58,
	heightMm: 40,
	rotate: 0
}, nf = {
	kind: "roll",
	paper: 58,
	label: tf
}, rf = "pos.priceTagPaperWidth", af = "pos.priceTagMedia";
function of(e, t, n) {
	if (e == null || e === "") return n;
	let r = typeof e == "number" ? e : Number(e);
	if (!Number.isFinite(r)) return n;
	let i = Math.round(r * 2) / 2;
	return Math.min(t.max, Math.max(t.min, i));
}
function Z(e) {
	return String(e).replace(".", ",");
}
function sf(e) {
	let t = e && typeof e == "object" ? e : {}, n = Number(t.rotate);
	return {
		widthMm: of(t.widthMm, ud, tf.widthMm),
		heightMm: of(t.heightMm, dd, tf.heightMm),
		rotate: ld.includes(n) ? n : 0
	};
}
function cf(e, t) {
	let n = t === "80" ? 80 : 58;
	if (!e) return {
		...nf,
		paper: n
	};
	try {
		let t = JSON.parse(e);
		return {
			kind: t.kind === "label" ? "label" : "roll",
			paper: t.paper === 80 || t.paper === "80" ? 80 : t.paper === 58 ? 58 : n,
			label: sf(t.label)
		};
	} catch {
		return {
			...nf,
			paper: n
		};
	}
}
function lf() {
	try {
		return cf(localStorage.getItem(af), localStorage.getItem(rf));
	} catch {
		return nf;
	}
}
var uf = {
	printer: null,
	headDots: 576,
	gapMm: 2,
	cutterMm: 13,
	offsetMm: 0,
	fullHeight: !1
}, df = {
	min: 0,
	max: 20
}, ep = {
	min: 0,
	max: 40
}, tp = {
	min: -40,
	max: 40
}, np = {
	min: 0,
	max: 100
}, rp = "pos.priceLabelPrinter";
function ip(e, t, n) {
	if (e == null || e === "") return n;
	let r = typeof e == "number" ? e : Number(String(e).replace(",", "."));
	return Number.isFinite(r) ? Math.min(t.max, Math.max(t.min, Math.round(r * 10) / 10)) : n;
}
function ap(e) {
	let t = e && typeof e == "object" ? e : {}, n = uf;
	return {
		printer: typeof t.printer == "string" && t.printer.trim() !== "" ? t.printer : null,
		headDots: Number(t.headDots) === 384 ? 384 : 576,
		gapMm: ip(t.gapMm, df, n.gapMm),
		cutterMm: ip(t.cutterMm, ep, n.cutterMm),
		offsetMm: ip(t.offsetMm, tp, n.offsetMm),
		fullHeight: t.fullHeight === !0
	};
}
function op() {
	try {
		let e = localStorage.getItem(rp);
		return e ? ap(JSON.parse(e)) : uf;
	} catch {
		return uf;
	}
}
function sp(e) {
	return Math.round(e * 8);
}
function cp(e, t) {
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
			stripRows: sp(r),
			leadRows: 0,
			contentRows: sp(e.heightMm),
			pitchDots: a,
			ahead: !0
		}
	};
	let o = Math.round((e.heightMm - r) * 100) / 100;
	return o < dd.min ? {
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
			stripRows: sp(r),
			leadRows: sp(i),
			contentRows: sp(o),
			pitchDots: a,
			ahead: !1
		}
	};
}
function lp(e, t) {
	return Math.round((t + 1) * e.pitchDots) - Math.round(t * e.pitchDots);
}
function up(e, t, n, r, i) {
	let a = r === 90 || r === 270, o = a ? n : t, s = a ? t : n, c = i.leadRows ?? 0, l = i.threshold ?? 170, u = Math.ceil(i.headDots / 8), d = c + s, f = new Uint8Array(u * d);
	for (let a = 0; a < s; a += 1) for (let s = 0; s < o; s += 1) {
		let o = s + i.leftDots, d, p;
		if (o < 0 || o >= i.headDots) continue;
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
function dp(e, t, n, r, i) {
	if (!e.ahead) {
		if (!n) throw Error("a plain label job needs its picture");
		return {
			rows: n.rows,
			data: n.data,
			feedRows: function(e, t) {
				return Math.max(0, lp(e, t) - e.leadRows - e.contentRows);
			}(e, t)
		};
	}
	let a = Math.ceil(i / 8), o = Math.min(e.stripRows, e.contentRows), s = Math.max(lp(e, t), e.contentRows), c = new Uint8Array(s * a);
	return n && c.set(n.data.subarray(o * a, e.contentRows * a), 0), r && c.set(r.data.subarray(0, o * a), (s - o) * a), {
		rows: s,
		data: c,
		feedRows: 0
	};
}
function em(e, t) {
	let n = Math.max(1, Math.min(3, Math.floor(t / 117)));
	return {
		moduleDots: n,
		widthDots: 117 * n,
		bars: ci(e).map(([e, t]) => ({
			x: (11 + e) * n,
			w: t * n,
			guard: ai.includes(e)
		})),
		tooSmall: n < 2
	};
}
function tm(e) {
	let t = "", n = 32768;
	for (let r = 0; r < e.length; r += n) t += String.fromCharCode(...e.subarray(r, r + n));
	return btoa(t);
}
async function nm(e, t = {}, n) {
	return window.__TAURI_INTERNALS__.invoke(e, t, n);
}
// src/lib/triggerPrint.ts
var rm = typeof navigator < "u" && /mac/i.test(navigator.platform || navigator.userAgent);
function im() {
	rm ? nm("print_webview").catch(() => window.print()) : window.print();
}
// src/lib/labelPaint.ts
var am = "'Helvetica Neue', Arial, sans-serif", om = "'Courier New', monospace", sm = "…", cm = 9 / 16, lm = .875, um = 5 / 16;
function dm(e) {
	return (e / 100).toFixed(2).replace(/\.00$/, "");
}
function eh(e, t, n) {
	if (e === "" || n(e) <= t) return e;
	let r = [...e], i = 0, a = r.length;
	for (; i < a;) {
		let e = Math.ceil((i + a) / 2);
		n(r.slice(0, e).join("").trimEnd() + sm) <= t ? i = e : a = e - 1;
	}
	return i === 0 ? "" : r.slice(0, i).join("").trimEnd() + sm;
}
function th(e, t, n, r) {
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
		a[e] = eh(`${a[e]} ${c}`, t, r);
	}
	return a;
}
function Q(e, t, n, r = !1) {
	e.font = `${r ? "700 " : ""}${t}px ${n}`;
}
function nh(e, t, n, r) {
	let i = e.measureText("0"), a = i.fontBoundingBoxAscent || r * .9;
	return t + (n - (a + (i.fontBoundingBoxDescent || r * .21))) / 2 + a;
}
function rh(e, t, n) {
	let r = (e) => e * 8, i = sp(n.box.w), a = sp(n.box.h);
	e.width = i, e.height = a;
	let o = e.getContext("2d");
	if (!o) throw Error("canvas 2d context is not available");
	o.fillStyle = "#fff", o.fillRect(0, 0, i, a), o.fillStyle = "#000", o.textBaseline = "alphabetic";
	let { fonts: s, barcode: c } = n, l = da, u = n.orientation === "landscape", d = r(n.pad.x), f = r(n.pad.y), p = i - 2 * d, m = r(G), h = (e) => o.measureText(e).width, g = u ? d : i / 2, _ = u ? "left" : "center";
	function v(e, t, n, r) {
		o.textAlign = _, o.fillText(e, g, nh(o, t, r, n));
	}
	let y = `${dm(t.priceCents)} ₴${t.priceUnit ? `/${t.priceUnit}` : ""}`, b = t.compareAtCents == null ? null : `${dm(t.compareAtCents)} ₴`, x = ao(n, y, b, t.sku), S = r(x.price), C = r(x.old), w = r(s.sku), ee = r(la), T = S * l.price, E = r(c.heightMm), te = T + m + E + (n.skuOwnLine ? m + w * l.text : 0) + (n.attributionRoom ? m + ee * l.text : 0), D = a - f - te;
	o.save(), o.beginPath(), o.rect(0, 0, i, Math.max(0, D)), o.clip();
	let O = f;
	if (n.showStore) {
		let e = r(s.store);
		Q(o, e, am), v(eh(t.storeName.toUpperCase(), p, h), O, e, e * l.text), O += e * l.text + m;
	}
	{
		let e = r(s.name);
		Q(o, e, am, !0);
		for (let r of th(t.productName, p, n.nameLines, h)) v(r, O, e, e * l.name), O += e * l.name;
	}
	{
		let e = t.perHundred ? [t.variantLabel, `${dm(t.perHundred.cents)} ₴ ${t.perHundred.label}`].filter(Boolean).join(" · ") : t.variantLabel, n = r(s.variant);
		O += m, Q(o, n, am), e && v(eh(e, p, h), O, n, n * l.text);
	}
	o.restore(), Q(o, S, am, !0);
	let ne = h(y), re = nh(o, D, T, S), ie = 0;
	b && (Q(o, C, am), ie = h(b) + C * .4);
	let k = ie + ne, ae = u ? i - d - k : (i - k) / 2;
	if (b) {
		Q(o, C, am), o.textAlign = "left", o.fillText(b, ae, re);
		let e = Math.max(1, Math.round(C * .08));
		o.fillRect(Math.round(ae), Math.round(re - C * .32), Math.round(ie - C * .4), e);
	}
	Q(o, S, am, !0), o.textAlign = "left", o.fillText(y, ae + ie, re), u && t.sku && (Q(o, w, om), o.textAlign = "left", o.fillText(eh(t.sku, Math.max(0, p - k - r(1)), h), d, re)), D += T + m;
	let A = !1;
	if (t.barcode) {
		let e = em(t.barcode, Math.floor(p));
		A = e.tooSmall;
		let n = Math.round((i - e.widthDots) / 2), a = Math.round(D), s = Math.max(1, Math.round(r(c.barMm))), l = Math.max(0, E - s), u = s + Math.round(l * um);
		for (let t of e.bars) o.fillRect(n + t.x, a, t.w, t.guard ? u : s);
		let d = e.moduleDots, f = Math.min(l * cm, d * 11);
		if (f >= 6) {
			let e = [...t.barcode], r = a + s + l * lm;
			Q(o, f, om), o.textAlign = "center", o.fillText(e[0], n + 5.5 * d, r), e.slice(1, 7).forEach((e, t) => {
				o.fillText(e, n + (14 + t * 7 + 3.5) * d, r);
			}), e.slice(7).forEach((e, t) => {
				o.fillText(e, n + (61 + t * 7 + 3.5) * d, r);
			});
		}
	} else Q(o, w, om), o.textAlign = "center", o.fillText("без штрихкоду", i / 2, nh(o, D + (E - w * l.text) / 2, w * l.text, w));
	return D += E, n.skuOwnLine && (D += m, Q(o, w, om), t.sku && v(eh(t.sku, p, h), D, w, w * l.text), D += w * l.text), n.attributionRoom && (D += m, Q(o, ee, am), o.textAlign = "center", o.fillText(ss, i / 2, nh(o, D, ee * l.text, ee))), { barcodeTooSmall: A };
}
function ih(e, t, n, r) {
	let i = document.createElement("canvas");
	return rh(i, e, t), up(i.getContext("2d").getImageData(0, 0, i.width, i.height).data, i.width, i.height, t.rotate, {
		headDots: r.headDots,
		leftDots: r.leftDots,
		leadRows: n.leadRows
	});
}
// src/modules/products/lib/labelPrint.ts
function ah(e, t, n = {}) {
	let r = cp(e, t);
	if (!r.ok) return r;
	let i = eo(r.frame.spec, n), a = Math.floor((i.box.w - 2 * i.pad.x) * 8), o = [];
	return em("2900000000018", a).tooSmall && o.push("barcode_small"), i.warnings.includes("cramped") && o.push("cramped"), {
		ok: !0,
		plan: {
			frame: r.frame,
			layout: i,
			leftDots: function(e, t) {
				return Math.round((t.headDots - e * 8) / 2 + t.offsetMm * 8);
			}(e.widthMm, t),
			headDots: t.headDots,
			warnings: o
		}
	};
}
function oh(e, t) {
	return ih(e, t.layout, t.frame, {
		headDots: t.headDots,
		leftDots: t.leftDots
	});
}
function sh(e) {
	return Math.round(600 + e.pitchDots / 8 / 60 * 1e3);
}
var ch = (e) => new Promise((t) => setTimeout(t, e));
async function lh(e, t, n, r = {}) {
	let i = is(t), a = r.pause ?? ch, { frame: o } = n, s = /* @__PURE__ */ new Map(), c = (e) => {
		if (!e) return null;
		let t = s.get(e);
		return t || (t = oh(e, n), s.set(e, t)), t;
	}, l = /* @__PURE__ */ new Map(), u = (e) => {
		let t = l.get(e);
		return t === void 0 && (t = tm(e), l.set(e, t)), t;
	}, d = +!!o.ahead, f = i.length === 0 ? 0 : i.length + d, p = 0;
	for (let t = 0; t < f && !r.shouldStop?.(); t += 1) {
		let s = dp(o, t, c(i[t - d]), c(i[t - d + 1]), n.headDots);
		await x(e, {
			width_dots: Math.ceil(n.headDots / 8) * 8,
			rows: s.rows,
			data: u(s.data),
			feed_rows: s.feedRows,
			cut: !0
		}), t >= d && (p += 1, r.onProgress?.(p, i.length)), t < f - 1 && await a(sh(o));
	}
	return p;
}
function uh(e, t) {
	let n = Math.min(np.max, Math.max(np.min, t));
	return x(e.printer, {
		width_dots: Math.ceil(e.headDots / 8) * 8,
		rows: 0,
		data: "",
		feed_rows: sp(n),
		cut: !0
	});
}
// src/modules/products/components/LabelPrinterSettings.tsx
var dh = [{
	value: "576",
	label: "80 мм"
}, {
	value: "384",
	label: "58 мм"
}], eg = 96 / 25.4, tg = {
	w: 230,
	h: 210
};
function ng({ label: t, hint: i, value: a, range: o, onChange: s }) {
	let [c, l] = r(Z(a)), u = n(a);
	return e(() => {
		u.current !== a && (u.current = a, l(Z(a)));
	}, [a]), /* @__PURE__ */ I("label", {
		className: "block",
		children: [
			/* @__PURE__ */ F("span", {
				className: "block text-[13px] text-sq-secondary mb-1",
				children: t
			}),
			/* @__PURE__ */ F("input", {
				type: "text",
				inputMode: "decimal",
				value: c,
				"aria-label": t,
				className: "sq-input w-24 text-right tabular-nums",
				onChange: (e) => {
					l(e.target.value);
					let t = function(e) {
						let t = Number(e.replace(",", ".").trim());
						return e.trim() !== "" && Number.isFinite(t) ? t : null;
					}(e.target.value);
					t != null && t >= o.min && t <= o.max && (u.current = Math.round(t * 10) / 10, s(t));
				},
				onBlur: () => l(Z(a))
			}),
			i && /* @__PURE__ */ F("span", {
				className: "block text-[12px] text-sq-muted mt-1 leading-snug max-w-[13rem]",
				children: i
			})
		]
	});
}
function rg({ label: t, plan: i, sample: a }) {
	let o = n(null), [s, c] = r(!1), l = Math.min(1, tg.w / (t.widthMm * eg), tg.h / (t.heightMm * eg)), u = i.ok ? i.plan : null;
	e(() => {
		let e = o.current;
		if (e && u) try {
			let n = oh(a, u), r = Math.round(t.widthMm * 8);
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
	let d = t.widthMm * eg * l, f = t.heightMm * eg * l, p = u && !u.frame.ahead ? u.frame.topStripMm * eg * l : 0;
	return /* @__PURE__ */ I("figure", {
		className: "shrink-0 flex flex-col items-center",
		"aria-label": "Попередній вигляд наліпки",
		children: [
			/* @__PURE__ */ F("figcaption", {
				className: "text-[12px] text-sq-muted mb-1.5",
				children: "↑ цей край виходить із принтера першим"
			}),
			/* @__PURE__ */ F("div", {
				"data-testid": "label-dots-preview",
				className: "ring-1 ring-sq-divider rounded-[3px] overflow-hidden bg-white shadow-[0_1px_4px_rgba(0,0,0,.08)] flex flex-col",
				style: {
					width: d,
					height: f
				},
				children: u && /* @__PURE__ */ I(P, { children: [/* @__PURE__ */ F("div", {
					className: "shrink-0 grid place-items-center text-[10px] leading-none text-sq-muted bg-sq-sidebar",
					style: { height: p },
					children: p >= 14 && "сюди голівка не дістає"
				}), /* @__PURE__ */ F("canvas", {
					ref: o,
					className: "block",
					style: {
						width: d,
						height: f - p,
						imageRendering: "pixelated"
					}
				})] })
			}),
			/* @__PURE__ */ I("p", {
				className: "text-[12px] text-sq-muted mt-1.5 tabular-nums",
				children: [
					Z(t.widthMm),
					" × ",
					Z(t.heightMm),
					" мм",
					u && (u.frame.ahead ? ", друк — на всю висоту" : `, друк — нижні ${Z(u.frame.spec.heightMm)} мм`)
				]
			}),
			s && /* @__PURE__ */ F("p", {
				className: "text-[12px] text-amber-700 mt-1",
				children: "Не вдалося намалювати наліпку"
			})
		]
	});
}
function ig({ value: e, onChange: t, printers: n, plan: i, busy: a, onFeedAndCut: o }) {
	let [s, c] = r(0), l = (n) => t(ap({
		...e,
		...n
	})), u = (n ?? []).map((e) => e.name), d = e.printer && !u.includes(e.printer) ? [e.printer, ...u] : u;
	return /* @__PURE__ */ I("div", {
		className: "space-y-3.5",
		children: [/* @__PURE__ */ I("label", {
			className: "block",
			children: [
				/* @__PURE__ */ F("span", {
					className: "block text-[13px] font-semibold text-sq-secondary mb-1.5",
					children: "Як друкувати наліпки"
				}),
				/* @__PURE__ */ I("select", {
					className: "sq-input max-w-sm",
					"aria-label": "Як друкувати наліпки",
					value: e.printer ?? "",
					onChange: (e) => l({ printer: e.target.value || null }),
					children: [/* @__PURE__ */ F("option", {
						value: "",
						children: "Через вікно друку"
					}), d.map((e) => /* @__PURE__ */ I("option", {
						value: e,
						children: ["Одразу на принтер: ", e]
					}, e))]
				}),
				n === null && /* @__PURE__ */ F("span", {
					className: "block text-[12px] text-sq-muted mt-1",
					children: "Шукаю принтери…"
				}),
				n !== null && n.length === 0 && /* @__PURE__ */ F("span", {
					className: "block text-[12px] text-sq-muted mt-1",
					children: "Система не показала жодного принтера."
				})
			]
		}), e.printer && /* @__PURE__ */ I(P, { children: [
			/* @__PURE__ */ F("p", {
				className: "text-[13px] text-sq-secondary leading-snug",
				children: "Чековий принтер із рулоном наліпок: без вікна друку, кожна наліпка — окреме завдання, після кожної — відріз. Датчика проміжку такий принтер не має, тож стрічку він відміряє сам: наліпка плюс проміжок."
			}),
			/* @__PURE__ */ I("div", {
				className: "flex flex-wrap items-start gap-x-4 gap-y-3",
				children: [
					/* @__PURE__ */ I("div", { children: [/* @__PURE__ */ F("p", {
						className: "text-[13px] text-sq-secondary mb-1",
						children: "Принтер"
					}), /* @__PURE__ */ F(le, {
						ariaLabel: "Ширина принтера",
						value: String(e.headDots),
						options: dh,
						onChange: (e) => l({ headDots: e === "384" ? 384 : 576 })
					})] }),
					/* @__PURE__ */ F(ng, {
						label: "Проміжок між наліпками, мм",
						hint: "Зріз щоразу з'їжджає на наступну наліпку — зменште; на щойно надруковану — збільште.",
						value: e.gapMm,
						range: df,
						onChange: (e) => l({ gapMm: e })
					}),
					/* @__PURE__ */ F(ng, {
						label: "Від голівки до ножа, мм",
						hint: "Низ цінника не вміщається на наліпку — збільште; унизу порожньо — зменште.",
						value: e.cutterMm,
						range: ep,
						onChange: (e) => l({ cutterMm: e })
					}),
					/* @__PURE__ */ F(ng, {
						label: "Зсув по ширині, мм",
						hint: "Плюс — правіше, мінус — лівіше.",
						value: e.offsetMm,
						range: tp,
						onChange: (e) => l({ offsetMm: e })
					})
				]
			}),
			i && !i.ok && /* @__PURE__ */ I("p", {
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
			i?.ok && !i.plan.frame.ahead && i.plan.frame.topStripMm > 0 && /* @__PURE__ */ I("p", {
				className: "text-[13px] text-sq-secondary leading-snug",
				children: [
					"Верхні ",
					Z(i.plan.frame.topStripMm),
					" мм кожної наліпки лишаються порожні: ніж стоїть далі за голівку, і коли він ріже проміжок, голівка вже на наступній наліпці. Цінник розкладено на решту висоти."
				]
			}),
			/* @__PURE__ */ I("label", {
				className: "flex items-start gap-2.5 cursor-pointer",
				children: [/* @__PURE__ */ F("input", {
					type: "checkbox",
					className: "mt-1 w-4 h-4 shrink-0 accent-[rgb(var(--sq-blue-rgb))]",
					checked: e.fullHeight,
					onChange: (e) => l({ fullHeight: e.target.checked })
				}), /* @__PURE__ */ I("span", { children: [/* @__PURE__ */ F("span", {
					className: "block text-[15px] text-sq-text",
					children: "На всю висоту наліпки"
				}), /* @__PURE__ */ F("span", {
					className: "block text-[13px] text-sq-secondary leading-snug",
					children: "Верх наступної наліпки принтер друкує ще до відрізу попередньої, тож смуга під ножем не пропадає. Натомість перша наліпка кожного запуску виходить порожня: її верх голівку вже проминув."
				})] })]
			}),
			/* @__PURE__ */ I("div", {
				className: "rounded-xl bg-sq-sidebar px-4 py-3 space-y-2.5",
				children: [
					/* @__PURE__ */ F("p", {
						className: "text-[13px] font-semibold text-sq-secondary",
						children: "Виставити рулон"
					}),
					/* @__PURE__ */ I("div", {
						className: "flex flex-wrap items-end gap-2",
						children: [/* @__PURE__ */ F(ng, {
							label: "Подати, мм",
							value: s,
							range: np,
							onChange: (e) => c(Math.round(e * 10) / 10)
						}), /* @__PURE__ */ F("button", {
							type: "button",
							className: "sq-btn-quiet !min-h-11",
							disabled: a,
							onClick: () => o(s),
							children: "Подати й відрізати"
						})]
					}),
					/* @__PURE__ */ I("ol", {
						className: "text-[13px] text-sq-secondary leading-snug list-decimal pl-5 space-y-1",
						children: [
							/* @__PURE__ */ F("li", { children: "«Подати й відрізати» з 0 мм — зріз покаже, де ніж. Виміряйте від зрізу до середини найближчого проміжку, впишіть і натисніть ще раз: зріз стане в проміжок." }),
							/* @__PURE__ */ F("li", { children: "«Пробний друк» — одна наліпка. Якщо цінник сидить не там, поправте цифри вище." }),
							/* @__PURE__ */ F("li", { children: "Надрукуйте п'ять підряд. Якщо зріз потроху сповзає — змініть проміжок на стільки, на скільки він сповзає за одну наліпку." })
						]
					})
				]
			})
		] })]
	});
}
// src/modules/products/components/LabelSettings.tsx
var ag = "inline-flex items-center min-h-9 px-3 rounded-[10px] text-[15px] tabular-nums transition-colors bg-sq-blue/[0.08] ring-2 ring-inset ring-sq-blue text-sq-blue font-semibold", og = "inline-flex items-center min-h-9 px-3 rounded-[10px] text-[15px] tabular-nums transition-colors bg-sq-surface ring-1 ring-inset ring-sq-divider text-sq-text font-medium hover:bg-sq-sidebar", sg = ld.map((e) => ({
	value: String(e),
	label: `${e}°`
})), cg = 96 / 25.4, lg = {
	w: 230,
	h: 210
}, ug = {
	barcode_small: "Штрихкод на наліпці такої ширини виходить дрібнішим за стандарт — сканер може його не прочитати. Візьміть ширшу наліпку або спробуйте поворот на 90°.",
	cramped: "Не все вміщається на наліпку цього розміру — низ цінника може обрізатися."
};
function dg(e) {
	let t = Number(e.replace(",", ".").trim());
	return e.trim() !== "" && Number.isFinite(t) ? t : null;
}
function e_({ value: e, onChange: t, sample: n, direct: i = null }) {
	let [a, o] = r(Z(e.widthMm)), [s, c] = r(Z(e.heightMm)), l = eo(e, { attribution: ls() }), u = Math.min(1, lg.w / (l.page.w * cg), lg.h / (l.page.h * cg)), d = i ? i.ok ? i.plan.warnings : [] : l.warnings;
	function f(n) {
		let r = sf({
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
		let n = dg(t), r = e === "widthMm" ? ud : dd;
		n != null && n >= r.min && n <= r.max && f({ [e]: n });
	}
	function h() {
		let t = f({
			widthMm: dg(a) ?? e.widthMm,
			heightMm: dg(s) ?? e.heightMm
		});
		o(Z(t.widthMm)), c(Z(t.heightMm));
	}
	return /* @__PURE__ */ I("div", {
		className: "flex flex-wrap gap-x-6 gap-y-4",
		children: [
			/* @__PURE__ */ I("div", {
				className: "flex-1 min-w-[260px] space-y-3.5",
				children: [
					/* @__PURE__ */ I("div", { children: [/* @__PURE__ */ F("p", {
						className: "text-[13px] font-semibold text-sq-secondary mb-1.5",
						children: "Розмір наліпки, мм"
					}), /* @__PURE__ */ F("div", {
						className: "flex flex-wrap gap-1.5",
						role: "group",
						"aria-label": "Готові розміри",
						children: ef.map((t) => {
							let n = t.widthMm === e.widthMm && t.heightMm === e.heightMm;
							return /* @__PURE__ */ I("button", {
								type: "button",
								"aria-pressed": n,
								className: n ? ag : og,
								onClick: () => p(t.widthMm, t.heightMm),
								children: [
									t.widthMm,
									"×",
									t.heightMm
								]
							}, `${t.widthMm}x${t.heightMm}`);
						})
					})] }),
					/* @__PURE__ */ I("div", {
						className: "flex flex-wrap items-end gap-2",
						children: [
							/* @__PURE__ */ I("label", {
								className: "block",
								children: [/* @__PURE__ */ F("span", {
									className: "block text-[13px] text-sq-secondary mb-1",
									children: "Ширина — поперек стрічки"
								}), /* @__PURE__ */ F("input", {
									type: "text",
									inputMode: "decimal",
									value: a,
									onChange: (e) => m("widthMm", e.target.value),
									onBlur: h,
									"aria-label": "Ширина наліпки, мм",
									className: "sq-input w-24 text-right tabular-nums"
								})]
							}),
							/* @__PURE__ */ F("button", {
								type: "button",
								onClick: function() {
									p(e.heightMm, e.widthMm);
								},
								className: "sq-btn-quiet !min-h-11 !px-3",
								"aria-label": "Поміняти ширину й висоту",
								title: "Поміняти ширину й висоту",
								children: "⇄"
							}),
							/* @__PURE__ */ I("label", {
								className: "block",
								children: [/* @__PURE__ */ F("span", {
									className: "block text-[13px] text-sq-secondary mb-1",
									children: "Висота — вздовж стрічки"
								}), /* @__PURE__ */ F("input", {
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
					/* @__PURE__ */ I("div", { children: [
						/* @__PURE__ */ F("p", {
							className: "text-[13px] font-semibold text-sq-secondary mb-1.5",
							children: "Поворот тексту"
						}),
						/* @__PURE__ */ F(le, {
							ariaLabel: "Поворот тексту",
							value: String(e.rotate),
							options: sg,
							onChange: (e) => f({ rotate: Number(e) })
						}),
						/* @__PURE__ */ F("p", {
							className: "text-[13px] text-sq-muted mt-1.5 leading-snug",
							children: "90° — коли наліпки йдуть через принтер вузьким боком уперед, а цінник має читатися вшир."
						})
					] })
				]
			}),
			i ? /* @__PURE__ */ F(rg, {
				label: e,
				plan: i,
				sample: n
			}) : /* @__PURE__ */ I("figure", {
				className: "shrink-0 flex flex-col items-center",
				"aria-label": "Попередній вигляд наліпки",
				children: [
					/* @__PURE__ */ F("figcaption", {
						className: "text-[12px] text-sq-muted mb-1.5",
						children: "↑ цей край виходить із принтера першим"
					}),
					/* @__PURE__ */ F("div", {
						"data-testid": "label-preview",
						className: "ring-1 ring-sq-divider rounded-[3px] overflow-hidden bg-white shadow-[0_1px_4px_rgba(0,0,0,.08)]",
						style: {
							width: l.page.w * cg * u,
							height: l.page.h * cg * u
						},
						children: /* @__PURE__ */ F("div", {
							style: {
								transform: `scale(${u})`,
								transformOrigin: "0 0"
							},
							children: /* @__PURE__ */ F(sc, {
								tag: n,
								layout: l
							})
						})
					}),
					/* @__PURE__ */ I("p", {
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
			d.length > 0 && /* @__PURE__ */ F("div", {
				className: "w-full space-y-1.5",
				children: d.map((e) => /* @__PURE__ */ F("p", {
					className: "rounded-xl bg-amber-50 text-amber-800 px-4 py-2.5 text-sm",
					children: ug[e]
				}, e))
			})
		]
	});
}
// src/modules/products/components/PriceTagsDialog.tsx
var t_ = [{
	value: "roll",
	label: "Чекова стрічка"
}, {
	value: "label",
	label: "Наліпки"
}], n_ = [{
	value: "58",
	label: "58 мм"
}, {
	value: "80",
	label: "80 мм"
}], r_ = {
	storeName: "Магазин",
	productName: "Назва товару",
	variantLabel: "Колір · розмір",
	priceCents: 45e3,
	compareAtCents: null,
	sku: "АРТ-001",
	barcode: "2900000000018",
	copies: 1
};
function i_({ products: a, storeName: o, received: s, onClose: c, onBarcodeGenerated: l }) {
	var u;
	let [d, p] = r(lf), [m, h] = r(!1), [_, v] = r(() => a.flatMap((e) => e.variants.filter((e) => s ? s.byVariant.has(e.id) : e.is_active).map((t) => ({
		key: `${e.id}-${t.id}`,
		productName: e.name,
		variantId: t.id,
		label: ts(t),
		unit: t.unit,
		priceCents: t.price_cents,
		compareAtCents: t.compare_at_cents ?? null,
		pricePer: t.price_per ?? 1,
		sku: t.sku,
		barcode: t.barcode,
		copies: ns(s ? s.byVariant.get(t.id) ?? 0 : t.quantity, t.unit)
	})))), [y, x] = r(null), [C, ee] = r(null), T = w() === "cashier", [O, ne] = r(op), [re, ie] = r(null), [k, ae] = r(null), [A, oe] = r(null), se = n(!1);
	e(() => {
		if (!T) return;
		let e = !0;
		return b().then((t) => e && ie(t)).catch(() => e && ie([])), () => {
			e = !1;
		};
	}, [T]), e(() => () => {
		se.current = !0;
	}, []), e(() => {
		if (!y) return;
		let e = () => x(null);
		window.addEventListener("afterprint", e);
		let t = requestAnimationFrame(im);
		return () => {
			window.removeEventListener("afterprint", e), cancelAnimationFrame(t);
		};
	}, [y]);
	let ce = t(() => _.reduce((e, t) => e + t.copies, 0), [_]), ue = t(() => _.filter((e) => !oi(e.barcode ?? "")).length, [_]), de = t(() => _.filter((e) => B(e.barcode ?? "") && !oi(e.barcode)).length, [_]);
	function et(e) {
		p(e), function(e) {
			try {
				localStorage.setItem(af, JSON.stringify(e)), localStorage.setItem(rf, String(e.paper));
			} catch {}
		}(e);
	}
	async function tt(e) {
		ee(e.key);
		try {
			let t = await f.generateInternalBarcode();
			await f.updateVariant(e.variantId, { barcode: t }), v((n) => n.map((n) => n.key === e.key ? {
				...n,
				barcode: t
			} : n)), l();
		} catch {} finally {
			ee(null);
		}
	}
	function nt(e, t) {
		return rs(o, e.map((e) => ({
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
	let j = T && d.kind === "label" ? O.printer : null, rt = t(() => ls(), []), it = t(() => j ? ah(d.label, O, { attribution: rt }) : null, [
		j,
		d.label,
		O,
		rt
	]);
	async function at(e) {
		if (!j || !it?.ok || k) return;
		let t = e.reduce((e, t) => e + t.copies, 0);
		if (t === 0) return;
		se.current = !1, oe(null), ae({
			sent: 0,
			total: t
		});
		let n = 0;
		try {
			n = await lh(j, e, it.plan, {
				onProgress: (e) => {
					n = e, ae({
						sent: e,
						total: t
					});
				},
				shouldStop: () => se.current
			}), oe(n < t ? {
				tone: "ok",
				text: `Зупинено: на принтер пішло ${n} з ${t}.`
			} : {
				tone: "ok",
				text: `На принтер пішло наліпок: ${n}.`
			});
		} catch (e) {
			let r = typeof e == "string" ? e : e instanceof Error ? e.message : "";
			oe({
				tone: "error",
				text: `Принтер не прийняв наліпку${r ? `: ${r}` : ""}. Надіслано ${n} з ${t}.`
			});
		} finally {
			ae(null);
		}
	}
	async function ot(e) {
		if (O.printer && !k) {
			oe(null);
			try {
				await uh({
					...O,
					printer: O.printer
				}, e);
			} catch (e) {
				let t = typeof e == "string" ? e : e instanceof Error ? e.message : "";
				oe({
					tone: "error",
					text: `Принтер не відповів${t ? `: ${t}` : ""}.`
				});
			}
		}
	}
	let st = _.find((e) => e.copies > 0) ?? _[0], ct = t(() => st ? nt([st], 1)[0] : r_, [st, o]), lt = j != null && !it?.ok, M = d.kind === "label", N = es(d.label), ut = function(e, t) {
		return e > 0 ? Math.ceil(e / t.perSheet) : 0;
	}(ce, N);
	return /* @__PURE__ */ I(P, { children: [/* @__PURE__ */ F(rc, {
		tags: y?.tags ?? null,
		media: y?.sheet ? function(e) {
			return {
				kind: "sheet",
				...sf(e.label)
			};
		}(d) : (u = d).kind === "label" ? {
			kind: "label",
			...sf(u.label)
		} : {
			kind: "roll",
			paper: u.paper
		}
	}), i(/* @__PURE__ */ F("div", {
		"data-testid": "price-tags-overlay",
		className: "fixed inset-0 z-50 bg-[rgba(28,32,38,.32)] grid place-items-center p-4",
		children: /* @__PURE__ */ I("div", {
			role: "dialog",
			"aria-label": "Друк цінників",
			className: "bg-white rounded-card w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden animate-fade-up shadow-[0_24px_60px_rgba(0,20,60,.28)]",
			children: [
				/* @__PURE__ */ I("div", {
					className: "px-5 pt-[18px] pb-3.5 flex items-start gap-2.5",
					children: [
						/* @__PURE__ */ F(E, {
							size: 24,
							className: "shrink-0 mt-0.5"
						}),
						/* @__PURE__ */ I("div", {
							className: "flex-1 min-w-0",
							children: [/* @__PURE__ */ F("h3", {
								className: "text-[19px] font-bold text-sq-heading",
								children: "Друк цінників"
							}), /* @__PURE__ */ I("p", {
								className: "text-[15px] text-sq-secondary mt-1 leading-relaxed",
								children: [
									s ? `Кількість — за приходом ${s.docNumber}: по одному цінику на кожну отриману одиницю; змініть, якщо треба інакше.` : "Кількість — за залишком на складі; змініть, якщо треба інакше.",
									" ",
									j ? "Кожен цінник — окрема наліпка: принтер друкує їх по одній і відрізає після кожної." : M ? "Кожен цінник — окрема наліпка; «Друк на А4» розкладе їх по аркушах, щоб розрізати." : "Кожен цінник друкується окремою сторінкою, тож принтер ріже їх так само, як чеки."
								]
							})]
						}),
						/* @__PURE__ */ F("button", {
							type: "button",
							onClick: c,
							className: "w-9 h-9 grid place-items-center rounded-full text-sq-secondary hover:bg-sq-empty shrink-0",
							"aria-label": "Закрити",
							children: /* @__PURE__ */ F(D, { size: 20 })
						})
					]
				}),
				/* @__PURE__ */ I("div", {
					className: "flex flex-wrap items-center gap-3 px-5 pb-3.5 shadow-[0_1px_0_rgb(var(--sq-divider-rgb))]",
					children: [
						/* @__PURE__ */ F(le, {
							ariaLabel: "На чому друкувати",
							value: d.kind,
							options: t_,
							onChange: (e) => {
								et({
									...d,
									kind: e
								}), h(e === "label");
							}
						}),
						M ? /* @__PURE__ */ I("span", {
							className: "inline-flex items-center gap-2",
							children: [
								/* @__PURE__ */ I("span", {
									className: "text-[15px] text-sq-secondary tabular-nums",
									children: [
										"Наліпка ",
										Z(d.label.widthMm),
										" × ",
										Z(d.label.heightMm),
										" мм",
										d.label.rotate !== 0 && `, поворот ${d.label.rotate}°`
									]
								}),
								/* @__PURE__ */ F("button", {
									type: "button",
									className: "text-[15px] font-semibold text-sq-blue hover:underline underline-offset-2",
									"aria-expanded": m,
									onClick: () => h((e) => !e),
									children: m ? "Готово" : "Змінити"
								}),
								/* @__PURE__ */ F("span", {
									className: "text-[13px] text-sq-muted tabular-nums",
									children: j ? `· одразу на «${j}»` : `· на А4: ${N.perSheet} на аркуші`
								})
							]
						}) : /* @__PURE__ */ I(P, { children: [/* @__PURE__ */ F(le, {
							ariaLabel: "Стрічка",
							value: String(d.paper),
							options: n_,
							onChange: (e) => et({
								...d,
								paper: e === "80" ? 80 : 58
							})
						}), /* @__PURE__ */ I("span", {
							className: "text-[15px] text-sq-secondary tabular-nums",
							children: [
								"Ширина цінника: ",
								li(d.paper),
								" мм"
							]
						})] }),
						/* @__PURE__ */ I("span", {
							className: "text-[15px] text-sq-secondary tabular-nums ml-auto",
							children: ["Усього цінників: ", ce]
						})
					]
				}),
				/* @__PURE__ */ I("div", {
					className: "flex-1 min-h-0 overflow-y-auto",
					children: [
						M && m && /* @__PURE__ */ I("div", {
							className: "px-5 py-4 shadow-[0_1px_0_rgb(var(--sq-divider-rgb))]",
							children: [
								/* @__PURE__ */ F(e_, {
									value: d.label,
									onChange: (e) => et({
										...d,
										label: e
									}),
									sample: ct,
									direct: it
								}),
								T && /* @__PURE__ */ F("div", {
									className: "mt-4 pt-4 shadow-[0_-1px_0_rgb(var(--sq-divider-rgb))]",
									children: /* @__PURE__ */ F(ig, {
										value: O,
										onChange: function(e) {
											ne(e), function(e) {
												try {
													localStorage.setItem(rp, JSON.stringify(e));
												} catch {}
											}(e), oe(null);
										},
										printers: re,
										plan: it,
										busy: k != null,
										onFeedAndCut: (e) => void ot(e)
									})
								}),
								!j && /* @__PURE__ */ I("p", {
									className: "text-[13px] text-sq-secondary leading-snug mt-3.5",
									children: [
										"У вікні друку оберіть принтер наліпок і папір ",
										Z(d.label.widthMm),
										" ×",
										" ",
										Z(d.label.heightMm),
										" мм (якщо такого немає — додайте його в налаштуваннях принтера), поля — «Немає», масштаб — 100 %. Спершу — «Пробний друк»: одна наліпка покаже, чи збігся розмір і куди дивиться текст."
									]
								}),
								/* @__PURE__ */ I("p", {
									className: "text-[13px] text-sq-secondary leading-snug mt-2",
									children: [
										"«Друк на А4» кладе наліпки впритул по аркушу, скільки влізе: ",
										N.cols,
										" × ",
										N.rows,
										" =",
										" ",
										N.perSheet,
										" на аркуш, аркуш — ",
										N.orientation === "portrait" ? "книжковий" : "альбомний",
										" ",
										"(так вміщається більше). Решта піде на наступні аркуші. У вікні друку — звичайний принтер, папір А4, поля — «Немає», масштаб — 100 %; розрізати по пунктирних лініях."
									]
								})
							]
						}),
						A && /* @__PURE__ */ F("p", {
							role: A.tone === "error" ? "alert" : "status",
							className: `mx-5 mt-3.5 rounded-xl px-4 py-3 text-sm ${A.tone === "error" ? "bg-red-50 text-red-700" : "bg-sq-sidebar text-sq-text"}`,
							children: A.text
						}),
						ue > 0 && /* @__PURE__ */ I("p", {
							className: "mx-5 mt-3.5 rounded-xl bg-amber-50 text-amber-800 px-4 py-3 text-sm",
							children: [
								"Без придатного штрихкоду: ",
								ue,
								de > 0 && ` (з них ${de} — з хибною контрольною цифрою)`,
								". Такі цінники надрукуються без коду — згенеруйте внутрішній, щоб касир міг сканувати."
							]
						}),
						/* @__PURE__ */ F("div", {
							className: "px-5 py-2",
							children: /* @__PURE__ */ I("table", {
								className: "sq-table",
								children: [/* @__PURE__ */ F("thead", { children: /* @__PURE__ */ I("tr", { children: [
									/* @__PURE__ */ F("th", { children: "Товар" }),
									/* @__PURE__ */ F("th", {
										className: "!text-right",
										children: "Ціна"
									}),
									/* @__PURE__ */ F("th", { children: "Штрихкод" }),
									/* @__PURE__ */ F("th", {
										className: "!text-right !pr-0",
										children: "Цінників"
									})
								] }) }), /* @__PURE__ */ F("tbody", { children: _.map((e) => /* @__PURE__ */ I("tr", { children: [
									/* @__PURE__ */ I("td", { children: [/* @__PURE__ */ F("p", {
										className: "text-sq-text",
										children: e.productName
									}), e.label && /* @__PURE__ */ F("p", {
										className: "text-[13px] text-sq-muted",
										children: e.label
									})] }),
									/* @__PURE__ */ I("td", {
										className: "text-right tabular-nums whitespace-nowrap",
										children: [/* @__PURE__ */ F("p", { children: S(e.priceCents, e.unit, e.pricePer) }), e.compareAtCents != null && e.compareAtCents > e.priceCents && /* @__PURE__ */ I("p", {
											className: "text-[13px] text-sq-muted",
											children: ["було ", g(e.compareAtCents)]
										})]
									}),
									/* @__PURE__ */ F("td", { children: oi(e.barcode ?? "") ? /* @__PURE__ */ F("span", {
										className: "text-[13px] text-sq-secondary tabular-nums",
										children: e.barcode
									}) : /* @__PURE__ */ I("div", {
										className: "flex flex-col items-start gap-1",
										children: [B(e.barcode ?? "") && /* @__PURE__ */ F("span", {
											className: "text-[13px] text-amber-700 tabular-nums line-through",
											children: e.barcode
										}), /* @__PURE__ */ F("button", {
											type: "button",
											disabled: C === e.key,
											onClick: () => void tt(e),
											className: "sq-btn-quiet !min-h-9 !px-3 !text-[13px]",
											children: "Згенерувати"
										})]
									}) }),
									/* @__PURE__ */ F("td", {
										className: "!pr-0",
										children: /* @__PURE__ */ F("div", {
											className: "w-20 ml-auto",
											children: /* @__PURE__ */ F("input", {
												type: "number",
												min: 0,
												value: e.copies,
												onChange: (t) => function(e, t) {
													v((n) => n.map((n) => n.key === e ? {
														...n,
														copies: Math.max(0, Math.floor(t) || 0)
													} : n));
												}(e.key, Number(t.target.value)),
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
				/* @__PURE__ */ I("div", {
					className: "flex flex-wrap justify-end gap-2 px-5 py-4 shadow-[0_-1px_0_rgb(var(--sq-divider-rgb))]",
					children: [
						M && /* @__PURE__ */ F("button", {
							type: "button",
							className: "sq-btn-quiet mr-auto",
							disabled: !st || k != null || lt,
							onClick: function() {
								st && (j ? at(nt([st], 1)) : x({
									tags: nt([st], 1),
									sheet: !1
								}));
							},
							children: "Пробний друк"
						}),
						/* @__PURE__ */ F("button", {
							type: "button",
							className: "sq-btn-quiet",
							onClick: c,
							children: "Закрити"
						}),
						M && /* @__PURE__ */ I("button", {
							type: "button",
							className: "sq-btn-quiet",
							disabled: ce === 0,
							onClick: function() {
								x({
									tags: nt(_),
									sheet: !0
								});
							},
							title: `На аркуші А4 вміщається ${N.perSheet} (${N.cols} × ${N.rows})`,
							children: ["Друк на А4", ut > 0 && ` · ${ut} арк.`]
						}),
						k ? /* @__PURE__ */ I("button", {
							type: "button",
							className: "pos-btn-primary min-h-11 px-5 rounded-sq text-[15px] gap-2",
							onClick: () => {
								se.current = !0;
							},
							children: [
								"Зупинити · ",
								k.sent,
								" з ",
								k.total
							]
						}) : /* @__PURE__ */ I("button", {
							type: "button",
							className: "pos-btn-primary min-h-11 px-5 rounded-sq text-[15px] gap-2",
							disabled: ce === 0 || lt,
							onClick: function() {
								j ? at(nt(_)) : x({
									tags: nt(_),
									sheet: !1
								});
							},
							children: [
								/* @__PURE__ */ F(te, { size: 20 }),
								"Друкувати ",
								ce
							]
						})
					]
				})
			]
		})
	}), document.body)] });
}
// src/modules/products/components/RowThumb.tsx
function a_({ imageUrl: e, thumbUrl: t }) {
	return /* @__PURE__ */ F("div", {
		className: "w-10 h-10 rounded-lg bg-sq-empty overflow-hidden grid place-items-center",
		children: /* @__PURE__ */ F(ar, {
			imageUrl: e,
			thumbUrl: t,
			size: 40,
			fallback: /* @__PURE__ */ F(O, {
				size: 20,
				className: "text-sq-muted"
			})
		})
	});
}
// src/modules/products/components/VariantsTable.tsx
function o_({ variants: e, derived: t }) {
	let n = dn(), r = !ln(), i = r;
	return /* @__PURE__ */ F("div", {
		ref: n,
		className: "mt-2 overflow-x-auto select-none",
		children: /* @__PURE__ */ I("table", {
			className: "sq-table",
			children: [/* @__PURE__ */ F("thead", { children: /* @__PURE__ */ I("tr", { children: [
				/* @__PURE__ */ F("th", { children: i ? "Варіант" : "Розмір" }),
				/* @__PURE__ */ F("th", {
					className: i ? "!text-right" : "!text-right !pr-0",
					children: "Ціна"
				}),
				r && /* @__PURE__ */ F("th", {
					className: "!text-right",
					children: t ? "Можна зібрати" : "Залишок"
				}),
				i && /* @__PURE__ */ F("th", { children: "Артикул" }),
				i && /* @__PURE__ */ F("th", {
					className: "!pr-0",
					children: "Штрихкод"
				})
			] }) }), /* @__PURE__ */ F("tbody", { children: e.map((e) => /* @__PURE__ */ I("tr", { children: [
				/* @__PURE__ */ F("td", { children: e.label || "—" }),
				/* @__PURE__ */ F("td", {
					className: `text-right tabular-nums whitespace-nowrap ${i ? "" : "!pr-0"}`,
					children: S(e.price_cents, e.unit, e.price_per)
				}),
				r && /* @__PURE__ */ F("td", {
					className: "text-right tabular-nums whitespace-nowrap",
					children: y(e.price_per) ? h(Math.max(0, e.quantity), e.unit, e.price_per) : /* @__PURE__ */ I(P, { children: [e.quantity, e.unit ? /* @__PURE__ */ I("span", {
						className: "text-[13px] text-sq-muted",
						children: [" ", e.unit]
					}) : null] })
				}),
				i && /* @__PURE__ */ F("td", {
					className: "text-[13px] text-sq-secondary tabular-nums",
					children: e.sku || "—"
				}),
				i && /* @__PURE__ */ F("td", {
					className: "!pr-0 text-[13px] text-sq-secondary tabular-nums",
					children: e.barcode || "—"
				})
			] }, e.id)) })]
		})
	});
}
function s_(e) {
	if (e.length === 0) return null;
	let t = e[0], n = e.every((e) => y(e.price_per) && e.unit === t.unit) ? `/${m(t.unit ?? "", t.price_per)}` : "";
	return c_(e) + n;
}
function c_(e) {
	let t = 1e400, n = -1e400;
	for (let r of e) r.price_cents < t && (t = r.price_cents), r.price_cents > n && (n = r.price_cents);
	return t === n ? _(t) : `${_(t).replace(/\s₴$/, "")}–${_(n)}`;
}
function l_(e, t) {
	if (t.length === 0 || t.every((e) => e.quantity == null)) return null;
	if (e.kind === "composite" && e.stock_mode === "derived") {
		let e = Math.max(...t.map((e) => e.quantity ?? 0));
		return t.length === 1 ? `Можна зібрати: ${e}` : `Можна зібрати: до ${e}`;
	}
	let n = t.reduce((e, t) => e + (t.quantity ?? 0), 0), r = new Set(t.map((e) => e.unit)), i = t[0];
	return r.size === 1 && t.every((e) => y(e.price_per)) ? h(Math.max(0, n), i.unit, i.price_per) : r.size === 1 ? `${n} ${i.unit}` : String(n);
}
function u_(e) {
	return e.is_active === !1 ? e.variants : e.variants.filter((e) => e.is_active);
}
// src/modules/products/lib/menuGaps.ts
var d_ = {
	photo: "Без фото",
	description: "Без опису",
	composition: "Без складу страви"
};
function e1(e) {
	if (e.menu_hidden || e.sellable === !1) return [];
	let t = [];
	return e.image_url || t.push("photo"), e.description?.trim() || t.push("description"), e.composition?.trim() || t.push("composition"), t;
}
function t1(e, t) {
	return e1(e).includes(t);
}
function n1(e, t) {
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
function r1({ product: e, flatTags: t, selected: n, onToggleSelect: r, expanded: i, onToggleExpand: o, onArchive: s, onRestore: c, restoring: l = !1, cardState: u, registerLabel: d = null }) {
	let f = e.is_active === !1, p = u_(e), m = e.kind === "composite" && e.stock_mode === "derived", h = `variants-${e.id}`, g = ln(), _ = g && !f ? e1(e) : [];
	return /* @__PURE__ */ I("article", {
		role: "listitem",
		className: "sq-row",
		children: [/* @__PURE__ */ I("div", {
			className: "grid grid-cols-[auto_40px_minmax(0,1fr)_auto_auto] items-center gap-3 min-h-14 py-2.5",
			children: [
				f ? /* @__PURE__ */ F("span", {
					"aria-hidden": "true",
					className: "w-5"
				}) : /* @__PURE__ */ F("input", {
					type: "checkbox",
					"aria-label": `Обрати «${e.name}»`,
					className: ot,
					checked: n,
					onChange: r
				}),
				/* @__PURE__ */ F(a_, { imageUrl: e.image_url ?? null }),
				/* @__PURE__ */ I("div", {
					className: "min-w-0",
					children: [
						/* @__PURE__ */ I("div", {
							className: "flex flex-wrap items-center gap-x-2 gap-y-1",
							children: [
								f ? /* @__PURE__ */ F("span", {
									className: "text-[15px] font-semibold text-sq-secondary truncate",
									children: e.name
								}) : /* @__PURE__ */ F(a, {
									to: `/admin/products/${e.id}`,
									state: u,
									className: "text-[15px] font-semibold text-sq-text hover:text-sq-blue truncate",
									children: e.name
								}),
								f && /* @__PURE__ */ F("span", {
									className: "h-[22px] px-2 rounded-md text-xs font-medium inline-flex items-center whitespace-nowrap ring-1 ring-inset ring-sq-divider text-sq-secondary",
									children: "В архіві"
								}),
								e.needs_review && /* @__PURE__ */ F("span", {
									className: "h-[22px] px-2 rounded-md text-xs font-medium inline-flex items-center whitespace-nowrap bg-amber-50 text-amber-800",
									children: g ? "Нова — заповніть" : "Потребує перевірки"
								}),
								!g && e.kind === "composite" && /* @__PURE__ */ F("span", {
									className: "h-[22px] px-2 rounded-md text-xs font-medium inline-flex items-center whitespace-nowrap bg-sq-blue/10 text-sq-blue-press",
									children: m ? "Складений · при продажу" : "Складений · збираємо"
								}),
								d && /* @__PURE__ */ F("span", {
									className: "h-[22px] px-2 rounded-md text-xs font-medium inline-flex items-center whitespace-nowrap bg-violet-50 text-violet-800",
									"data-testid": "product-register-chip",
									children: d
								}),
								g && e.menu_hidden && /* @__PURE__ */ F("span", {
									className: "h-[22px] px-2 rounded-md text-xs font-medium inline-flex items-center whitespace-nowrap ring-1 ring-inset ring-sq-divider text-sq-secondary",
									children: "Не в QR-меню"
								}),
								_.map((e) => /* @__PURE__ */ F("span", {
									className: `${ct} bg-amber-50 text-amber-800`,
									"data-testid": `missing-${e}`,
									children: d_[e]
								}, e)),
								!g && e.sellable === !1 && /* @__PURE__ */ F("span", {
									className: "h-[22px] px-2 rounded-md text-xs font-medium inline-flex items-center whitespace-nowrap ring-1 ring-inset ring-sq-divider text-sq-secondary",
									children: "Не на касі"
								}),
								(e.modifier_group_ids?.length ?? 0) > 0 && /* @__PURE__ */ I("span", {
									className: "h-[22px] px-2 rounded-md text-xs font-medium inline-flex items-center whitespace-nowrap bg-sq-blue/10 text-sq-blue-press",
									children: ["Модифікатори · ", e.modifier_group_ids?.length]
								}),
								(e.tag_ids ?? []).map((e) => {
									let n = t.find((t) => t.id === e);
									return /* @__PURE__ */ I("span", {
										className: `${ct} gap-1.5 ring-1 ring-inset ring-sq-divider text-sq-secondary`,
										children: [/* @__PURE__ */ F(cn, { color: n?.color }), n?.name ?? e]
									}, e);
								})
							]
						}),
						e.online_name && e.online_name !== e.name && /* @__PURE__ */ I("p", {
							className: "text-[13px] text-sq-muted truncate mt-0.5",
							"data-testid": "product-online-name",
							children: ["На сайті: ", e.online_name]
						}),
						/* @__PURE__ */ F("p", {
							className: "text-[13px] text-sq-secondary tabular-nums mt-0.5",
							children: function(e) {
								var t;
								let n = u_(e);
								return n.length === 0 ? "Без варіантів" : [
									(t = n.length, `${t} ${N(t, "варіант", "варіанти", "варіантів")}`),
									s_(n),
									l_(e, n)
								].filter((e) => !!e).join(" · ");
							}(e)
						})
					]
				}),
				/* @__PURE__ */ F("button", {
					type: "button",
					"aria-expanded": i,
					"aria-controls": h,
					"aria-label": `Варіанти «${e.name}»`,
					onClick: o,
					className: "w-9 h-9 grid place-items-center rounded-lg text-sq-secondary hover:bg-sq-sidebar hover:text-sq-text",
					children: /* @__PURE__ */ F(A, {
						size: 20,
						className: `transition-transform ${i ? "rotate-180" : ""}`
					})
				}),
				f ? /* @__PURE__ */ F("button", {
					type: "button",
					onClick: c,
					disabled: l,
					"aria-label": `Повернути «${e.name}» з архіву`,
					className: "min-h-9 px-2.5 rounded-lg text-[15px] font-semibold text-sq-blue hover:bg-sq-blue/10 disabled:opacity-50",
					children: l ? "…" : "Повернути"
				}) : /* @__PURE__ */ F("button", {
					type: "button",
					onClick: s,
					className: "min-h-9 px-2.5 rounded-lg text-[15px] font-semibold text-sq-secondary hover:text-red-600 hover:bg-red-50",
					children: "Архів"
				})
			]
		}), i && /* @__PURE__ */ F("div", {
			id: h,
			className: "pl-[76px] pb-3",
			children: p.length === 0 ? /* @__PURE__ */ F("p", {
				className: "text-[13px] text-sq-muted",
				children: f ? "Варіантів немає." : "Активних варіантів немає."
			}) : /* @__PURE__ */ F(o_, {
				variants: p,
				derived: m
			})
		})]
	});
}
// src/modules/products/components/TagColorSwatches.tsx
function i1({ value: e, onChange: t, size: n = "md" }) {
	let r = v(e) ? e : l, i = n === "sm" ? "w-5 h-5" : "w-7 h-7";
	return /* @__PURE__ */ F("div", {
		className: "flex flex-wrap gap-2",
		role: "listbox",
		"aria-label": "Колір мітки",
		children: d.map((e) => {
			let n = r === e;
			return /* @__PURE__ */ F("button", {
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
	return /* @__PURE__ */ I("button", {
		type: "button",
		"data-testid": a,
		onClick: t,
		className: `w-full flex items-center gap-2.5 min-h-[38px] px-2.5 rounded-lg text-left text-[15px] text-sq-text transition-colors ${e ? "bg-sq-selected font-semibold" : "font-medium hover:bg-sq-selected/50"}`,
		children: [
			/* @__PURE__ */ F("span", {
				className: "w-5 h-5 grid place-items-center shrink-0",
				children: n
			}),
			/* @__PURE__ */ F("span", {
				className: "flex-1 min-w-0 truncate",
				children: r
			}),
			i ? /* @__PURE__ */ F("span", {
				className: "text-[13px] font-normal text-sq-muted tabular-nums",
				children: i
			}) : null
		]
	});
}
function a1({ tag: e, depth: t, filterTag: n, savingTagId: i, onFilter: a, onColor: o, onCatalogBar: s, onStation: c, showStation: l, onCreateChild: u }) {
	let [d, f] = r(!1), [p, m] = r(""), h = e.children ?? [];
	async function g(t) {
		t.preventDefault();
		let n = p.trim();
		n && (await u(e.id, n), m(""), f(!1));
	}
	return /* @__PURE__ */ I("div", {
		className: "space-y-0.5",
		children: [/* @__PURE__ */ F(o1, {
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
		}), (d || h.length > 0) && /* @__PURE__ */ I("div", {
			className: "pl-4 space-y-0.5",
			children: [h.map((e) => /* @__PURE__ */ F(a1, {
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
			}, e.id)), d && /* @__PURE__ */ I("form", {
				onSubmit: (e) => void g(e),
				className: "flex gap-1.5 py-1 pr-1",
				children: [/* @__PURE__ */ F("input", {
					autoFocus: !0,
					className: "sq-input !bg-sq-surface",
					placeholder: `Підгрупа в «${e.name}»`,
					value: p,
					onChange: (e) => m(e.target.value),
					required: !0
				}), /* @__PURE__ */ F("button", {
					type: "submit",
					className: "pos-btn-primary min-h-11 px-3.5 rounded-sq text-[15px] shrink-0",
					children: "OK"
				})]
			})]
		})]
	});
}
function o1({ tag: e, nested: t, active: n, saving: r, canAddChild: i, onFilter: a, onColor: o, onCatalogBar: s, onStation: c, onAddChild: l }) {
	return /* @__PURE__ */ I("div", {
		className: r ? "opacity-60" : "",
		children: [/* @__PURE__ */ I("div", {
			className: `flex items-center rounded-lg transition-colors ${n ? "bg-sq-selected" : "hover:bg-sq-selected/50"}`,
			children: [/* @__PURE__ */ I("button", {
				type: "button",
				onClick: a,
				className: `flex-1 min-w-0 flex items-center gap-2.5 min-h-[38px] pl-2.5 pr-1 text-left text-[15px] ${n ? "font-semibold" : "font-medium"} ${t && !n ? "text-sq-secondary" : "text-sq-text"}`,
				children: [
					/* @__PURE__ */ F("span", {
						className: "w-5 h-5 grid place-items-center shrink-0",
						children: /* @__PURE__ */ F(cn, {
							color: e.color,
							size: "md"
						})
					}),
					/* @__PURE__ */ F("span", {
						className: "truncate",
						children: e.name
					}),
					e.show_in_catalog_bar && /* @__PURE__ */ F("span", {
						className: "text-xs font-normal text-sq-muted shrink-0",
						children: "рядок"
					})
				]
			}), i && /* @__PURE__ */ F("button", {
				type: "button",
				onClick: l,
				title: "Додати підгрупу",
				"aria-label": "Додати підгрупу",
				className: "shrink-0 w-8 h-8 mr-1 grid place-items-center rounded-md text-sq-muted hover:text-sq-blue hover:bg-sq-surface/70",
				children: /* @__PURE__ */ F(ne, { size: 16 })
			})]
		}), n && /* @__PURE__ */ I("div", {
			className: "pl-[42px] pr-2 pt-2 pb-3 space-y-2.5",
			children: [
				/* @__PURE__ */ F(i1, {
					value: e.color,
					onChange: o,
					size: "sm"
				}),
				/* @__PURE__ */ I("label", {
					className: "flex items-center gap-2 text-[13px] text-sq-secondary cursor-pointer",
					children: [/* @__PURE__ */ F("input", {
						type: "checkbox",
						className: "w-4 h-4 shrink-0 accent-[rgb(var(--sq-blue-rgb))]",
						checked: e.show_in_catalog_bar,
						disabled: r,
						onChange: (e) => s(e.target.checked)
					}), "У рядку категорій"]
				}),
				c && /* @__PURE__ */ I("div", {
					className: "flex flex-wrap items-center gap-2 text-[13px] text-sq-secondary",
					"data-testid": `tag-station-${e.id}`,
					children: [/* @__PURE__ */ F("span", { children: "Станція:" }), /* @__PURE__ */ F("div", {
						className: "inline-flex gap-0.5 p-[2px] rounded-lg bg-sq-empty",
						children: s1.map(([t, n]) => {
							let i = (e.station ?? null) === t;
							return /* @__PURE__ */ F("button", {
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
var s1 = [
	[null, "—"],
	["kitchen", "Кухня"],
	["bar", "Бар"]
], c1 = ["color", "size"];
function l1(e, t) {
	let n = function(e) {
		return ur(String(e ?? "").toLowerCase()).split(/\s+/).filter(Boolean).slice(0, 6).map((e) => {
			let t = e.slice(0, cr);
			return {
				text: t,
				shortNumber: lr.test(t)
			};
		});
	}(t);
	if (n.length === 0) return !0;
	let r = e.variants.filter((e) => e.is_active !== !1);
	return n.every((t) => dr({
		product_name: e.name,
		label: "",
		sku: null,
		barcode: null
	}, t, []) || e.online_name && dr({
		product_name: e.online_name,
		label: "",
		sku: null,
		barcode: null
	}, t, []) ? !0 : r.some((e) => dr({
		product_name: "",
		label: e.label ?? "",
		sku: e.sku ?? null,
		barcode: e.barcode ?? null,
		sale_code: e.sale_code ?? null,
		sale_codes: e.sale_codes ?? null,
		attributes: e.attributes ?? null
	}, t, c1)));
}
// src/modules/products/lib/listParams.ts
var u1 = "q", d1 = "tag", e0 = "review", t0 = "no-photo", n0 = "no-description", r0 = "no-composition", i0 = "archived", a0 = "home", o0 = "label:new", s0 = "label:hit", c0 = "label:recommended";
function l0(e) {
	let t = e.get(u1) ?? "", n = e.get(d1), r = "all";
	return n === e0 ? r = "needs_review" : n === t0 ? r = "no_photo" : n === n0 ? r = "no_description" : n === r0 ? r = "no_composition" : n === i0 ? r = "archived" : n === a0 ? r = "till_home" : n === o0 ? r = "label_new" : n === s0 ? r = "label_hit" : n === c0 ? r = "label_recommended" : n && /^\d+$/.test(n) && (r = Number(n)), {
		q: t,
		tag: r
	};
}
function u0(e, t) {
	let n = new URLSearchParams(e);
	return t.q !== void 0 && (t.q === "" ? n.delete(u1) : n.set(u1, t.q)), t.tag !== void 0 && (t.tag === "all" ? n.delete(d1) : n.set(d1, d0(t.tag))), n;
}
function d0(e) {
	return e === "needs_review" ? e0 : e === "no_photo" ? t0 : e === "no_description" ? n0 : e === "no_composition" ? r0 : e === "archived" ? i0 : e === "till_home" ? a0 : e === "label_new" ? o0 : e === "label_hit" ? s0 : e === "label_recommended" ? c0 : String(e);
}
function ev() {
	let [n, u] = r([]), [d, p] = r([]), [m, h] = r(null), [g, _] = r(/* @__PURE__ */ new Set()), [v, y] = r(/* @__PURE__ */ new Set()), [b, x] = r(!1), [S, w] = r(!1), [E, D] = r(null), [O, A] = r(null), [le, ct] = r(!1), [lt, ut] = r(null), en = C((e) => e.auth?.store.name ?? ""), [tn, nn] = c(), rn = s(), cn = o(), [un, dn] = r(""), [er, tr] = r(l), [nr, rr] = r(!1), [ir, ar] = r(""), [or, sr] = r(""), [cr, lr] = r(!1), ur = C((e) => e.auth?.store.fiscal), L = ln(), dr = t(() => L ? [] : on(ur), [ur, L]), [ei, ti] = r(null), [ni, ri] = r(!1), ii = ee(), { q: R, tag: z } = t(() => l0(tn), [tn]), ai = (e) => nn((t) => u0(t, { q: e }), { replace: !0 }), B = (e) => nn((t) => u0(t, { tag: e }), { replace: !0 }), V = t(() => ad(tn), [tn]), oi = (e) => nn((t) => od(t, e), { replace: !0 }), si = { list: cn.search }, ci = t(() => it(d), [d]);
	async function H() {
		let [e, t] = await Promise.all([f.getProducts(), f.getTags()]);
		u(e), p(t);
	}
	e(() => {
		H().catch(() => h("Не вдалося завантажити"));
	}, []), e(() => {
		let e = tn.get("edit");
		if (!e) return;
		let t = Number(e);
		Number.isInteger(t) && t > 0 ? rn(`/admin/products/${t}`, { replace: !0 }) : nn((e) => {
			let t = new URLSearchParams(e);
			return t.delete("edit"), t;
		}, { replace: !0 });
	}, [
		tn,
		rn,
		nn
	]);
	let U = t(() => L ? n.filter((e) => e.sellable !== !1) : n, [L, n]), li = t(() => L ? n1(d, U) : d, [
		L,
		d,
		U
	]), ui = ii.dishFacts !== !1, di = C((e) => Object.prototype.hasOwnProperty.call(e.auth?.store.module_remotes ?? {}, "online-store")), ea = di && !ui, W = (e, t) => function(e, t) {
		return (e.menu_labels ?? []).includes(t);
	}(e, t) && (!ea || e.sellable !== !1 && !e.online_hidden), ta = z === "archived", na = t(() => L ? [] : tu(U), [L, U]), G = t(() => !L && U.some((e) => e.is_active !== !1 && e.variants.some((e) => e.is_active !== !1 && iu(e.sku) !== "")), [L, U]), K = !L && !ta && (nu(V).length > 0 || ru(V).length > 0 || V.madeFrom !== "" || V.madeTo !== ""), ra = !L && !ta && (G || K), q = U.filter((e) => ta ? !e.is_active && l1(e, R) : !e.is_active || !l1(e, R) || K && lu(e, V).length === 0 ? !1 : z === "needs_review" ? !!e.needs_review : z === "no_photo" ? L ? t1(e, "photo") : !e.image_url : z === "no_description" ? t1(e, "description") : z === "no_composition" ? t1(e, "composition") : z === "label_new" ? W(e, "new") : z === "label_hit" ? W(e, "hit") : z === "label_recommended" ? W(e, "recommended") : z === "till_home" ? e.till_home === !0 : z === "all" || e.tag_ids?.includes(z)), ia = K ? q.reduce((e, t) => e + lu(t, V).length, 0) : 0, J = U.filter((e) => e.is_active), Y = J.filter((e) => e.needs_review).length, aa = J.filter((e) => L ? t1(e, "photo") : !e.image_url).length, oa = J.filter((e) => t1(e, "description")).length, sa = J.filter((e) => t1(e, "composition")).length, ca = U.filter((e) => !e.is_active).length, la = J.filter((e) => W(e, "new")).length, ua = J.filter((e) => W(e, "hit")).length, da = J.filter((e) => W(e, "recommended")).length, eo = !L && sn(ii.id), to = J.filter((e) => e.till_home === !0).length;
	async function no(e, t) {
		h(null);
		try {
			await f.createTag({
				name: t,
				parent_id: e,
				color: l
			}), await H();
		} catch {
			h("Не вдалося створити підгрупу (макс. 3 рівні)");
		}
	}
	async function ro(e, t) {
		ti(e.id), h(null);
		try {
			await f.updateTag(e.id, t), await H();
		} catch {
			h("Не вдалося оновити мітку");
		} finally {
			ti(null);
		}
	}
	async function io() {
		if (ir !== "" && g.size !== 0) try {
			await f.assignTag(Number(ir), [...g]), _(/* @__PURE__ */ new Set()), await H();
		} catch {
			h("Не вдалося призначити мітку");
		}
	}
	async function ao(e) {
		if (g.size !== 0) {
			ct(!0), h(null);
			try {
				let { changed: t } = await el([...g], e);
				_(/* @__PURE__ */ new Set());
				let n = `${t} ${N(t, "товар", "товари", "товарів")}`;
				D(e ? `На головний екран каси — ${n}` : `З головного екрана каси прибрано ${n}`), await H();
			} catch {
				h(e ? "Не вдалося додати на головний екран каси" : "Не вдалося прибрати з головного екрана каси");
			} finally {
				ct(!1);
			}
		}
	}
	async function oo() {
		if (or === "" || g.size === 0) return;
		lr(!0), h(null);
		let e = dr.find((e) => e.registerNo === or)?.label ?? `Каса ${or}`, { done: t, failed: n } = await an([...g], or, (e, t) => f.updateProduct(e, { fiscal_register: t }));
		lr(!1), _(/* @__PURE__ */ new Set()), sr(""), t > 0 && D(`${e} — для ${t} ${N(t, "товару", "товарів", "товарів")}`), n > 0 && h(`Не вдалося змінити касу ${n} ${N(n, "товару", "товарам", "товарам")}`), await H();
	}
	async function so(e) {
		A(null), h(null);
		try {
			await f.archiveProduct(e.id), _((t) => {
				let n = new Set(t);
				return n.delete(e.id), n;
			}), await H();
		} catch {
			h(`Не вдалося архівувати «${e.name}»`);
		}
	}
	async function co(e) {
		ut(e.id), h(null);
		try {
			await tl(e.id), D(`«${e.name}» повернуто з архіву`), await H();
		} catch {
			h(`Не вдалося повернути «${e.name}» з архіву`);
		} finally {
			ut(null);
		}
	}
	function lo(e, t) {
		e((e) => {
			let n = new Set(e);
			return n.has(t) ? n.delete(t) : n.add(t), n;
		});
	}
	return /* @__PURE__ */ I("div", {
		className: "animate-fade-up text-sq-text",
		children: [
			/* @__PURE__ */ F(de, {
				glyph: nt,
				title: L ? "Меню" : "Товари",
				subtitle: L ? "Страви, ціни, порції й те, що бачить гість." : "Мітки, варіанти та залишки.",
				actions: /* @__PURE__ */ I(P, { children: [
					!L && /* @__PURE__ */ I(a, {
						to: "/admin/products/markdowns",
						className: "sq-btn-quiet",
						children: [/* @__PURE__ */ F(tt, { size: 20 }), "Уцінки"]
					}),
					!L && /* @__PURE__ */ I(a, {
						to: "/admin/products/history",
						className: "sq-btn-quiet",
						children: [/* @__PURE__ */ F(re, { size: 20 }), "Історія змін"]
					}),
					/* @__PURE__ */ I(a, {
						to: "/admin/products/new",
						state: si,
						className: "pos-btn-primary min-h-11 px-4 rounded-sq text-[15px] gap-1.5",
						children: [/* @__PURE__ */ F(ne, { size: 20 }), "Додати товар"]
					})
				] })
			}),
			E && /* @__PURE__ */ I("div", {
				className: "mb-5 rounded-sq bg-amber-50 text-amber-800 px-4 py-3 text-sm flex flex-wrap items-center gap-x-3 gap-y-1",
				role: "status",
				children: [
					/* @__PURE__ */ F("span", { children: E }),
					/* @__PURE__ */ F(a, {
						to: "/admin/products/markdowns",
						className: "font-semibold",
						children: "Переглянути уцінки"
					}),
					/* @__PURE__ */ F("button", {
						type: "button",
						className: "ml-auto font-semibold",
						onClick: () => D(null),
						"aria-label": "Сховати",
						children: "×"
					})
				]
			}),
			m && /* @__PURE__ */ F("div", {
				className: "mb-5 rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm",
				role: "alert",
				children: m
			}),
			/* @__PURE__ */ I("div", {
				className: "grid lg:grid-cols-[260px_1fr] gap-6 items-start",
				children: [/* @__PURE__ */ I("aside", {
					"aria-label": "Мітки",
					className: "rounded-card bg-sq-sidebar p-2 lg:sticky lg:top-6 lg:max-h-[calc(100vh-3rem)] lg:overflow-y-auto",
					children: [
						/* @__PURE__ */ F("p", {
							className: "px-2.5 pt-2 pb-1 text-xs font-semibold text-sq-muted",
							children: "Мітки"
						}),
						/* @__PURE__ */ I("div", {
							className: "space-y-0.5",
							children: [
								/* @__PURE__ */ F($, {
									active: z === "all",
									onClick: () => B("all"),
									icon: /* @__PURE__ */ F(et, {
										size: 20,
										className: "text-sq-secondary"
									}),
									label: "Усі товари"
								}),
								/* @__PURE__ */ F($, {
									active: z === "needs_review",
									onClick: () => B("needs_review"),
									icon: /* @__PURE__ */ F(k, {
										size: 20,
										className: "text-sq-secondary"
									}),
									label: L ? "Нові — заповніть" : "З приходу — перевірте",
									count: Y
								}),
								/* @__PURE__ */ F($, {
									active: z === "no_photo",
									onClick: () => B("no_photo"),
									icon: /* @__PURE__ */ F(ue, {
										size: 20,
										className: "text-sq-secondary"
									}),
									label: "Без фото",
									count: aa
								}),
								(L || ui) && /* @__PURE__ */ I(P, { children: [/* @__PURE__ */ F($, {
									active: z === "no_description",
									onClick: () => B("no_description"),
									icon: /* @__PURE__ */ F(ie, {
										size: 20,
										className: "text-sq-secondary"
									}),
									label: "Без опису",
									count: oa,
									testId: "filter-no-description"
								}), /* @__PURE__ */ F($, {
									active: z === "no_composition",
									onClick: () => B("no_composition"),
									icon: /* @__PURE__ */ F(re, {
										size: 20,
										className: "text-sq-secondary"
									}),
									label: "Без складу для гостя",
									count: sa,
									testId: "filter-no-composition"
								})] }),
								(ui || di) && /* @__PURE__ */ I(P, { children: [
									/* @__PURE__ */ F($, {
										active: z === "label_new",
										onClick: () => B("label_new"),
										icon: /* @__PURE__ */ F(T, {
											size: 20,
											className: "text-sq-secondary"
										}),
										label: "Новинки",
										count: la,
										testId: "filter-label-new"
									}),
									/* @__PURE__ */ F($, {
										active: z === "label_hit",
										onClick: () => B("label_hit"),
										icon: /* @__PURE__ */ F(ae, {
											size: 20,
											className: "text-sq-secondary"
										}),
										label: "Хіти",
										count: ua,
										testId: "filter-label-hit"
									}),
									ea && /* @__PURE__ */ F($, {
										active: z === "label_recommended",
										onClick: () => B("label_recommended"),
										icon: /* @__PURE__ */ F(ce, {
											size: 20,
											className: "text-sq-secondary"
										}),
										label: "Рекомендуємо",
										count: da,
										testId: "filter-label-recommended"
									})
								] }),
								eo && /* @__PURE__ */ F($, {
									active: z === "till_home",
									onClick: () => B("till_home"),
									icon: /* @__PURE__ */ F(oe, {
										size: 20,
										className: "text-sq-secondary"
									}),
									label: "На головній каси",
									count: to,
									testId: "filter-till-home"
								}),
								/* @__PURE__ */ F($, {
									active: ta,
									onClick: () => B("archived"),
									icon: /* @__PURE__ */ F(se, {
										size: 20,
										className: "text-sq-secondary"
									}),
									label: "Архів",
									count: ca
								}),
								li.map((e) => /* @__PURE__ */ F(a1, {
									tag: e,
									depth: 1,
									filterTag: z,
									savingTagId: ei,
									onFilter: B,
									onColor: (e, t) => void ro(e, { color: t }),
									onCatalogBar: (e, t) => void ro(e, { show_in_catalog_bar: t }),
									onStation: (e, t) => void ro(e, { station: t }),
									showStation: ii.id === "cafe",
									onCreateChild: no
								}, e.id))
							]
						}),
						/* @__PURE__ */ I("form", {
							onSubmit: async function(e) {
								e.preventDefault();
								try {
									await f.createTag({
										name: un,
										parent_id: null,
										color: er,
										show_in_catalog_bar: nr
									}), dn(""), tr(l), rr(!1), await H();
								} catch {
									h("Не вдалося створити групу");
								}
							},
							className: "mt-3 mx-1 pt-4 pb-1 border-t border-sq-divider space-y-3",
							children: [
								/* @__PURE__ */ I("label", {
									className: "flex flex-col gap-1.5",
									children: [/* @__PURE__ */ F("span", {
										className: M,
										children: "Нова коренева група"
									}), /* @__PURE__ */ F("input", {
										className: at,
										placeholder: "Назва",
										value: un,
										onChange: (e) => dn(e.target.value),
										required: !0
									})]
								}),
								/* @__PURE__ */ I("div", {
									className: "space-y-2",
									children: [/* @__PURE__ */ F("p", {
										className: "text-[13px] font-medium text-sq-secondary",
										children: "Колір плитки"
									}), /* @__PURE__ */ F(i1, {
										value: er,
										onChange: tr,
										size: "sm"
									})]
								}),
								/* @__PURE__ */ I("label", {
									className: "flex items-start gap-2.5 text-[15px] text-sq-text cursor-pointer",
									children: [/* @__PURE__ */ F("input", {
										type: "checkbox",
										className: `${ot} mt-1`,
										checked: nr,
										onChange: (e) => rr(e.target.checked)
									}), /* @__PURE__ */ I("span", { children: ["Показувати в рядку категорій", /* @__PURE__ */ F("span", {
										className: "block text-[13px] text-sq-muted",
										children: "Рядок категорій на касі"
									})] })]
								}),
								/* @__PURE__ */ F("button", {
									type: "submit",
									className: "pos-btn-primary w-full min-h-11 rounded-sq text-[15px]",
									children: "Додати групу"
								})
							]
						})
					]
				}), /* @__PURE__ */ I("div", {
					className: "space-y-4 min-w-0",
					children: [
						/* @__PURE__ */ I("div", {
							className: "flex items-center gap-2",
							children: [/* @__PURE__ */ F("input", {
								type: "search",
								className: "sq-input min-w-0 flex-1",
								"aria-label": "Пошук товарів",
								placeholder: L ? "Пошук: назва страви" : "Пошук: назва, колір, розмір, артикул, штрихкод",
								value: R,
								onChange: (e) => ai(e.target.value)
							}), ra && /* @__PURE__ */ I("button", {
								type: "button",
								className: "sq-btn-quiet shrink-0",
								"aria-expanded": ni || K,
								onClick: () => ri((e) => !e),
								"data-testid": "narrow-toggle",
								children: [/* @__PURE__ */ F(j, { size: 20 }), "Відбір"]
							})]
						}),
						ra && (ni || K) && /* @__PURE__ */ F(cd, {
							series: na,
							narrow: V,
							onChange: oi
						}),
						K && /* @__PURE__ */ I("p", {
							className: "flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-[14px] text-sq-secondary",
							"data-testid": "narrow-summary",
							children: [/* @__PURE__ */ I("span", { children: [
								"За відбором: ",
								q.length,
								" ",
								N(q.length, "товар", "товари", "товарів"),
								",",
								" ",
								ia,
								" ",
								N(ia, "варіант", "варіанти", "варіантів"),
								". Цінники надрукуються лише для цих варіантів."
							] }), /* @__PURE__ */ F("button", {
								type: "button",
								className: "font-semibold text-sq-blue",
								onClick: () => {
									oi(nl), ri(!1);
								},
								children: "Скинути відбір"
							})]
						}),
						q.length > 0 && !ta && /* @__PURE__ */ I("div", {
							className: "flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-[13px]",
							children: [g.size < q.length && /* @__PURE__ */ I("button", {
								type: "button",
								className: "font-semibold text-sq-blue",
								onClick: () => _(new Set(q.map((e) => e.id))),
								children: [
									"Обрати всі показані (",
									q.length,
									")"
								]
							}), g.size > 0 && /* @__PURE__ */ F("button", {
								type: "button",
								className: "font-semibold text-sq-secondary",
								onClick: () => _(/* @__PURE__ */ new Set()),
								children: "Зняти вибір"
							})]
						}),
						g.size > 0 && /* @__PURE__ */ I("div", {
							className: "flex flex-wrap items-center gap-2 rounded-xl bg-sq-sidebar px-3 py-2.5",
							children: [
								/* @__PURE__ */ I("span", {
									className: "text-[15px] text-sq-secondary tabular-nums mr-1",
									children: ["Обрано: ", g.size]
								}),
								/* @__PURE__ */ F("div", {
									className: "w-56 max-w-full",
									children: /* @__PURE__ */ I("select", {
										className: "sq-input !bg-sq-surface",
										"aria-label": "Мітка для обраних",
										value: ir,
										onChange: (e) => ar(e.target.value === "" ? "" : Number(e.target.value)),
										children: [/* @__PURE__ */ F("option", {
											value: "",
											children: "Мітка…"
										}), ci.map((e) => /* @__PURE__ */ F("option", {
											value: e.id,
											children: st(ci, e)
										}, e.id))]
									})
								}),
								/* @__PURE__ */ F("button", {
									type: "button",
									onClick: () => void io(),
									className: "pos-btn-primary min-h-11 px-4 rounded-sq text-[15px]",
									children: "Додати мітку"
								}),
								dr.length > 1 && /* @__PURE__ */ I(P, { children: [/* @__PURE__ */ F("div", {
									className: "w-56 max-w-full",
									children: /* @__PURE__ */ I("select", {
										className: "sq-input !bg-sq-surface",
										"aria-label": "Каса для обраних",
										value: or,
										onChange: (e) => sr(e.target.value === "" ? "" : Number(e.target.value)),
										"data-testid": "bulk-register",
										children: [/* @__PURE__ */ F("option", {
											value: "",
											children: "Каса…"
										}), dr.map((e) => /* @__PURE__ */ F("option", {
											value: e.registerNo,
											children: e.label
										}, e.registerNo))]
									})
								}), /* @__PURE__ */ F("button", {
									type: "button",
									onClick: () => void oo(),
									disabled: or === "" || cr,
									className: "pos-btn-primary min-h-11 px-4 rounded-sq text-[15px] disabled:opacity-50",
									"data-testid": "bulk-register-apply",
									children: cr ? "Змінюю…" : "Змінити касу"
								})] }),
								eo && /* @__PURE__ */ I(P, { children: [/* @__PURE__ */ I("button", {
									type: "button",
									onClick: () => void ao(!0),
									disabled: le,
									className: "sq-btn-quiet",
									"data-testid": "bulk-till-home-on",
									children: [/* @__PURE__ */ F(oe, { size: 20 }), "На головну"]
								}), /* @__PURE__ */ F("button", {
									type: "button",
									onClick: () => void ao(!1),
									disabled: le,
									className: "sq-btn-quiet",
									"data-testid": "bulk-till-home-off",
									children: "Прибрати з головної"
								})] }),
								!L && /* @__PURE__ */ I(P, { children: [/* @__PURE__ */ I("button", {
									type: "button",
									onClick: () => x(!0),
									className: "sq-btn-quiet",
									children: [/* @__PURE__ */ F(te, { size: 20 }), "Друк цінників"]
								}), /* @__PURE__ */ I("button", {
									type: "button",
									onClick: () => w(!0),
									className: "sq-btn-quiet",
									children: [/* @__PURE__ */ F(tt, { size: 20 }), "Уцінити"]
								})] })
							]
						}),
						S && /* @__PURE__ */ F(dc, {
							products: n.filter((e) => g.has(e.id)),
							onClose: () => w(!1),
							onApplied: (e) => {
								w(!1), _(/* @__PURE__ */ new Set()), D(`Уцінено ${dt(e.applied, e.markdown.products)}`), H();
							}
						}),
						b && /* @__PURE__ */ F(i_, {
							products: n.filter((e) => g.has(e.id)).map((e) => K ? {
								...e,
								variants: lu(e, V)
							} : e),
							storeName: en,
							onClose: () => x(!1),
							onBarcodeGenerated: () => void H()
						}),
						z === "till_home" && /* @__PURE__ */ I("p", {
							className: "text-[14px] text-sq-secondary px-1 leading-snug",
							"data-testid": "till-home-hint",
							children: ["Ці товари касир бачить одразу, коли відкриває касу, — під папками, без пошуку.", to === 0 && " Поки нічого не позначено, на головній — 24 товари, що продаються найчастіше. Позначте товари галочками в списку й натисніть «На головну»."]
						}),
						R.trim() !== "" && q.length === 0 && /* @__PURE__ */ I("p", {
							className: "text-[15px] text-sq-muted px-1",
							children: [
								"Нічого не знайдено за «",
								R.trim(),
								"»"
							]
						}),
						q.length > 0 ? /* @__PURE__ */ F("div", {
							role: "list",
							"aria-label": "Товари",
							className: "rounded-card bg-sq-surface shadow-card px-4",
							children: q.map((e) => /* @__PURE__ */ F(r1, {
								product: e,
								flatTags: ci,
								selected: g.has(e.id),
								onToggleSelect: () => lo(_, e.id),
								expanded: v.has(e.id),
								onToggleExpand: () => lo(y, e.id),
								onArchive: () => A(e),
								onRestore: () => void co(e),
								restoring: lt === e.id,
								cardState: si,
								registerLabel: (e.fiscal_register ?? 1) > 1 ? dr.find((t) => t.registerNo === e.fiscal_register)?.label ?? null : null
							}, e.id))
						}) : /* @__PURE__ */ I("div", {
							className: "py-12 flex flex-col items-center gap-3 text-center",
							children: [/* @__PURE__ */ F(nt, { size: 48 }), /* @__PURE__ */ F("p", {
								className: "text-[15px] text-sq-secondary",
								children: ta && R.trim() === "" ? "В архіві нічого немає." : z === "no_photo" && R.trim() === "" ? "У всіх товарів є фото." : (z === "no_description" || z === "no_composition") && R.trim() === "" ? "Тут порожньо — у всіх страв усе заповнено." : "Немає товарів у цьому фільтрі."
							})]
						})
					]
				})]
			}),
			O && i(/* @__PURE__ */ F(rt, {
				title: `Архівувати «${O.name}»?`,
				message: "Зникне з каси, історія продажів збережеться.",
				confirmLabel: "Архівувати",
				tone: "danger",
				onConfirm: () => void so(O),
				onCancel: () => A(null)
			}), document.body)
		]
	});
}
export { ev as ProductsPage };
