import { useCallback as e, useEffect as t, useId as n, useMemo as r, useRef as i, useState as a } from "react";
import { createPortal as o } from "react-dom";
import { Link as s, useLocation as c, useNavigate as l, useParams as u } from "react-router-dom";
import { WEIGHED_PRICE_PER as d, api as f, assetUrl as p, displayUnit as m, formatQuantity as h, formatUah as g, formatUahCompact as _, packHint as v, packOf as y, parseWeightInput as b, uahInputToCents as x, useAuthStore as S, useVertical as C } from "@pos/platform";
import { C as w, M as T, N as E, O as D, T as O, a as k, b as A, c as ee, h as j, i as te, k as ne, n as M, r as re, t as ie, x as ae } from "./Page-B1f_23x0.js";
import { t as oe } from "./ConfirmSheet-ZNySQYJR.js";
import { a as se, n as N, o as ce, s as P, t as F } from "./formStyles-D6WRE0RY.js";
import { n as le, t as ue } from "./menuOnly-BqoABokY.js";
import { Fragment as I, jsx as L, jsxs as R } from "react/jsx-runtime";
import { C as de, D as et, E as z, F as tt, M as nt, O as rt, P as it, R as at, S as B, T as ot, V as st, _ as ct, b as lt, c as ut, d as dt, f as en, g as tn, h as nn, i as rn, k as an, l as on, m as sn, n as cn, p as ln, r as un, s as dn, u as er, v as tr, w as nr, x as rr, y as ir } from "./techCardsApi-CLxNUcgK.js";
import { n as ar, r as or, t as sr } from "./saveErrors-CKv8J4xz.js";
import { i as V, n as cr, r as lr, t as ur } from "./menuChangesApi-B5TrKXl7.js";
import { t as dr } from "./ModifierGroupDialog-8bHyjBRl.js";
import { _ as ei, b as ti, f as ni, g as H, i as U, m as W, n as ri, r as ii, s as ai, t as oi, u as si, x as ci, y as G } from "./ingredientOptions-CV_EXNJt.js";
import { r as li, t as ui } from "./tillHomeOffer-BpzZ76p6.js";
// src/lib/downscaleImage.ts
var di = {
	maxEdge: 1600,
	quality: .85
};
async function ea(e, t) {
	if (e.type === "image/gif" || typeof createImageBitmap != "function") return e;
	let n;
	try {
		n = await createImageBitmap(e);
	} catch {
		return e;
	}
	try {
		let r = Math.min(1, t.maxEdge / Math.max(n.width, n.height));
		if (r === 1 && /^image\/(jpeg|png|webp)$/.test(e.type)) return e;
		let i = document.createElement("canvas");
		i.width = Math.round(n.width * r), i.height = Math.round(n.height * r);
		let a = i.getContext("2d");
		if (!a) return e;
		a.fillStyle = "#fff", a.fillRect(0, 0, i.width, i.height), a.drawImage(n, 0, 0, i.width, i.height);
		let o = await new Promise((e) => i.toBlob(e, "image/jpeg", t.quality));
		if (!o) return e;
		let s = t.name ?? e.name.replace(/\.[^.]+$/, "") + ".jpg";
		return new File([o], s, { type: "image/jpeg" });
	} finally {
		n.close();
	}
}
// src/components/ProductPhotoField.tsx
function ta({ value: e, onChange: t, label: n = "Фото" }) {
	let r = i(null), [o, s] = a(!1), [c, l] = a(null);
	async function u(e) {
		if (e) {
			l(null), s(!0);
			try {
				let { url: n } = await f.uploadProductImage(await ea(e, di));
				t(n);
			} catch (e) {
				let t = typeof e == "object" && e && "response" in e && e.response?.data?.error ? String(e.response?.data?.error) : "Не вдалося завантажити фото";
				l(t);
			} finally {
				s(!1), r.current && (r.current.value = "");
			}
		}
	}
	return /* @__PURE__ */ R("div", {
		className: "sm:col-span-2 space-y-2",
		children: [/* @__PURE__ */ L("p", {
			className: "text-[13px] font-semibold text-sq-secondary",
			children: n
		}), /* @__PURE__ */ R("div", {
			className: "flex flex-wrap items-start gap-3",
			children: [/* @__PURE__ */ L("div", {
				className: "w-28 h-28 rounded-[14px] bg-sq-sidebar ring-1 ring-inset ring-sq-divider overflow-hidden grid place-items-center shrink-0",
				children: e ? /* @__PURE__ */ L("img", {
					src: p(e) ?? void 0,
					alt: "",
					className: "w-full h-full object-cover"
				}) : /* @__PURE__ */ L(j, {
					size: 40,
					className: "text-sq-muted"
				})
			}), /* @__PURE__ */ R("div", {
				className: "flex flex-col gap-2 min-w-0",
				children: [
					/* @__PURE__ */ L("input", {
						ref: r,
						type: "file",
						accept: "image/jpeg,image/png,image/webp,image/gif",
						className: "hidden",
						onChange: (e) => void u(e.target.files?.[0])
					}),
					/* @__PURE__ */ L("button", {
						type: "button",
						disabled: o,
						onClick: () => r.current?.click(),
						className: "sq-btn-quiet w-fit",
						children: o ? "Завантаження…" : e ? "Змінити фото" : "Додати фото"
					}),
					e && /* @__PURE__ */ R("button", {
						type: "button",
						disabled: o,
						onClick: () => t(null),
						className: "inline-flex items-center gap-1.5 text-sm font-semibold text-red-600 w-fit",
						children: [/* @__PURE__ */ L(T, { size: 16 }), "Прибрати"]
					}),
					/* @__PURE__ */ L("p", {
						className: "text-xs text-sq-muted",
						children: "JPEG, PNG, WebP або GIF · до 5 МБ"
					}),
					c && /* @__PURE__ */ L("p", {
						className: "text-xs text-red-600",
						children: c
					})
				]
			})]
		})]
	});
}
// src/components/AttributeFields.tsx
var na = "sq-input";
function ra({ schema: e, value: t, onChange: n, unit: r, disabled: i, className: a = "grid gap-3 sm:grid-cols-2" }) {
	function o(e, r) {
		let i = { ...t };
		r === "" ? delete i[e] : i[e] = r, n(i);
	}
	let s = r != null && r.options.length > 1;
	return e.length === 0 && !s ? null : /* @__PURE__ */ R("div", {
		className: a,
		children: [e.map((e) => {
			let n = t[e.key], r = n == null ? "" : String(n), a = e.unitSuffix ? `${e.label}, ${e.unitSuffix}` : e.label;
			return /* @__PURE__ */ R("label", {
				className: "flex flex-col gap-1.5",
				children: [/* @__PURE__ */ R("span", {
					className: "text-[13px] font-semibold text-sq-secondary",
					children: [a, e.required && /* @__PURE__ */ L("span", {
						className: "text-sq-danger",
						children: " *"
					})]
				}), e.type === "select" ? /* @__PURE__ */ R("select", {
					className: na,
					value: r,
					disabled: i,
					onChange: (t) => o(e.key, t.target.value),
					children: [/* @__PURE__ */ L("option", {
						value: "",
						children: "—"
					}), (e.options ?? []).map((e) => /* @__PURE__ */ L("option", {
						value: e,
						children: e
					}, e))]
				}) : /* @__PURE__ */ L("input", {
					className: na,
					type: e.type === "number" ? "number" : "text",
					inputMode: e.type === "number" ? "decimal" : void 0,
					value: r,
					disabled: i,
					placeholder: e.placeholder ?? e.label,
					onChange: (t) => o(e.key, t.target.value)
				})]
			}, e.key);
		}), s && /* @__PURE__ */ R("label", {
			className: "flex flex-col gap-1.5",
			children: [/* @__PURE__ */ L("span", {
				className: "text-[13px] font-semibold text-sq-secondary",
				children: "Одиниця"
			}), /* @__PURE__ */ L("select", {
				className: na,
				value: r.value,
				disabled: i,
				onChange: (e) => r.onChange(e.target.value),
				children: r.options.map((e) => /* @__PURE__ */ L("option", {
					value: e,
					children: r.labels?.[e] ?? e
				}, e))
			})]
		})]
	});
}
// src/lib/sizeLadder.ts
var K = [
	{
		cm: 56,
		from: 0,
		to: 1
	},
	{
		cm: 62,
		from: 1,
		to: 3
	},
	{
		cm: 68,
		from: 3,
		to: 6
	},
	{
		cm: 74,
		from: 6,
		to: 9
	},
	{
		cm: 80,
		from: 9,
		to: 12
	},
	{
		cm: 86,
		from: 12,
		to: 18
	},
	{
		cm: 92,
		from: 18,
		to: 24
	},
	{
		cm: 98,
		from: 24,
		to: 36
	},
	{
		cm: 104,
		from: 36,
		to: 48
	},
	{
		cm: 110,
		from: 48,
		to: 60
	},
	{
		cm: 116,
		from: 60,
		to: 72
	},
	{
		cm: 122,
		from: 72,
		to: 84
	},
	{
		cm: 128,
		from: 84,
		to: 96
	},
	{
		cm: 134,
		from: 96,
		to: 108
	},
	{
		cm: 140,
		from: 108,
		to: 120
	},
	{
		cm: 146,
		from: 120,
		to: 132
	},
	{
		cm: 152,
		from: 132,
		to: 144
	},
	{
		cm: 158,
		from: 144,
		to: 156
	},
	{
		cm: 164,
		from: 156,
		to: 168
	}
], ia = K[K.length - 1].to, aa = 50, oa = 170;
function sa(e) {
	return K.find((t) => t.cm === e) ?? null;
}
function ca(e) {
	return e >= 0 ? e >= ia ? K[K.length - 1] : K.find((t) => e >= t.from && e < t.to) ?? null : null;
}
function q(e) {
	return !(e >= 0) || e > ia ? null : K.find((t) => t.to >= e) ?? null;
}
var J = (e) => function(e, t, n, r) {
	let i = Math.abs(e), a = i % 100, o = i % 10;
	return a >= 11 && a <= 14 ? r : o === 1 ? t : o >= 2 && o <= 4 ? n : r;
}(e, "рік", "роки", "років");
function la(e, t) {
	return `${e}–${t} міс`;
}
function ua(e, t) {
	return `${e}–${t} ${J(t)}`;
}
function Y(e, t) {
	if (t <= 24) return la(e, t);
	let n = e % 12 == 0 ? String(e / 12) : `${e} міс`, r = t / 12;
	return `${n}–${r} ${J(r)}`;
}
var da = /^(\d{2,3})(?:-(\d{2,3}))?(?: ?см)?$/, eo = /^(\d{1,2})(?:-(\d{1,2}))? ?(?:міс|місяць|місяці|місяців)\.?$/, to = /^(\d{1,2})-(\d{1,2}) ?(?:р|рік|роки|років|рр)\.?$/;
function no(e) {
	let t = e.trim().toLowerCase().replace(/[–—/]/g, "-").replace(/\s*-\s*/g, "-").replace(/\s+/g, " "), n = da.exec(t);
	if (n) {
		let e = Number(n[1]), t = n[2] === void 0 ? e : Number(n[2]);
		return e < aa || t > oa || e > t || n[2] !== void 0 && e === t ? null : {
			kind: "height",
			low: e,
			high: t
		};
	}
	if (n = eo.exec(t)) {
		let e = Number(n[1]), t = n[2] === void 0 ? e : Number(n[2]);
		if (e > t) return null;
		let r = ca(e), i = q(t);
		return !r || !i ? null : {
			kind: "months",
			low: Math.min(r.cm, i.cm),
			high: i.cm
		};
	}
	if (n = to.exec(t)) {
		let e = Number(n[1]), t = Number(n[2]);
		if (e >= t) return null;
		let r = ca(e * 12), i = q(t * 12);
		return !r || !i ? null : {
			kind: "years",
			low: Math.min(r.cm, i.cm),
			high: i.cm
		};
	}
	return null;
}
function X(e) {
	let t = no(e);
	if (!t) return null;
	if (t.kind === "height") {
		let e = sa(t.low), n = sa(t.high);
		return !e || !n ? null : Y(e.from, n.to);
	}
	return function(e, t) {
		return e === t ? `≈ ${e} см` : `≈ ${e}–${t} см`;
	}(t.low, t.high);
}
// src/modules/products/components/SkuField.tsx
var ro = {
	title: "Наступний номер у вашій нумерації артикулів",
	group: "Серії артикулів",
	empty: "Поки жодного артикула з номером — наберіть перший самі, далі підкажемо наступний.",
	failed: "Не вдалося прочитати нумерацію. Спробуйте ще раз."
};
function Z({ value: e, onChange: t, tagIds: n, caption: r, captionClass: o, loadSeries: s = (e) => f.skuSeries(e), words: c = ro }) {
	let [l, u] = a(!1), [d, p] = a(null), [m, h] = a(!1), g = i(!1);
	async function _() {
		if (d) p(null), g.current = !1;
		else {
			u(!0), h(!1), g.current = !0;
			try {
				let e = await s(n);
				if (!g.current) return;
				if (e.length === 1) {
					t(e[0].next), g.current = !1;
					return;
				}
				p(e);
			} catch {
				h(!0);
			} finally {
				u(!1);
			}
		}
	}
	return /* @__PURE__ */ R("div", {
		className: "flex flex-col gap-1.5",
		children: [
			/* @__PURE__ */ R("label", {
				className: "flex flex-col gap-1.5",
				children: [/* @__PURE__ */ L("span", {
					className: o,
					children: r
				}), /* @__PURE__ */ R("div", {
					className: "flex gap-2",
					children: [/* @__PURE__ */ L("input", {
						className: "sq-input min-w-0",
						value: e,
						onChange: (e) => t(e.target.value)
					}), /* @__PURE__ */ L("button", {
						type: "button",
						onClick: () => void _(),
						disabled: l,
						title: c.title,
						className: "sq-btn-quiet shrink-0 whitespace-nowrap",
						children: "Наступний"
					})]
				})]
			}),
			m && /* @__PURE__ */ L("p", {
				className: "text-[13px] text-sq-muted",
				children: c.failed
			}),
			d && /* @__PURE__ */ L("div", {
				role: "group",
				"aria-label": c.group,
				className: "rounded-sq border border-sq-divider bg-sq-bg p-1",
				children: d.length === 0 ? /* @__PURE__ */ L("p", {
					className: "p-2 text-[13px] text-sq-muted",
					children: c.empty
				}) : d.map((e) => /* @__PURE__ */ R("button", {
					type: "button",
					onClick: () => function(e) {
						t(e), p(null), g.current = !1;
					}(e.next),
					className: "flex w-full flex-col gap-0.5 rounded-sq px-2 py-1.5 text-left hover:bg-sq-surface",
					children: [/* @__PURE__ */ R("span", {
						className: "flex items-baseline gap-2",
						children: [/* @__PURE__ */ L("span", {
							className: "font-mono text-[15px] text-sq-text",
							children: e.next
						}), e.inTag > 0 && /* @__PURE__ */ L("span", {
							className: "rounded-sq bg-[#006AFF]/10 px-1.5 text-[11px] text-[#006AFF]",
							children: "ця категорія"
						})]
					}), /* @__PURE__ */ R("span", {
						className: "text-[12px] text-sq-muted",
						children: [
							"після ",
							e.last,
							" · ",
							e.count,
							" шт",
							e.samples.length > 0 && ` · ${e.samples.join(", ")}`
						]
					})]
				}, e.prefix || "(digits)"))
			})
		]
	});
}
// src/modules/products/components/GenerateBarcodeButton.tsx
function io({ onGenerated: e, label: t = "Згенерувати", className: n = "sq-btn-quiet shrink-0 whitespace-nowrap" }) {
	let [r, i] = a(!1);
	async function o() {
		i(!0);
		try {
			e(await f.generateInternalBarcode());
		} catch {} finally {
			i(!1);
		}
	}
	return /* @__PURE__ */ L("button", {
		type: "button",
		onClick: () => void o(),
		disabled: r,
		title: "Внутрішній код магазину — коли бирка не сканується",
		className: n,
		children: t
	});
}
// src/modules/products/components/PackFields.tsx
function ao({ qty: e, label: t, unit: n, onChange: r, className: i = "" }) {
	let a = y({
		pack_qty: Number(e) || null,
		pack_label: t
	}), o = e.trim() !== "" != (t.trim() !== "");
	return /* @__PURE__ */ R("div", {
		className: `space-y-2 ${i}`,
		children: [
			/* @__PURE__ */ L("p", {
				className: "sq-section-label",
				children: "Фасування — як товар приходить"
			}),
			/* @__PURE__ */ R("div", {
				className: "grid gap-3 sm:grid-cols-2",
				children: [/* @__PURE__ */ R("label", {
					className: "flex flex-col gap-1.5",
					children: [/* @__PURE__ */ R("span", {
						className: "text-[13px] font-medium text-sq-secondary",
						children: [
							"Скільки ",
							n || "одиниць",
							" в упаковці"
						]
					}), /* @__PURE__ */ L("input", {
						type: "number",
						min: 1,
						inputMode: "numeric",
						placeholder: "1000",
						className: "sq-input tabular-nums",
						value: e,
						onChange: (e) => r({
							qty: e.target.value,
							label: t
						})
					})]
				}), /* @__PURE__ */ R("label", {
					className: "flex flex-col gap-1.5",
					children: [/* @__PURE__ */ L("span", {
						className: "text-[13px] font-medium text-sq-secondary",
						children: "Як зветься упаковка"
					}), /* @__PURE__ */ L("input", {
						placeholder: "пляшка",
						maxLength: 32,
						className: "sq-input",
						value: t,
						onChange: (t) => r({
							qty: e,
							label: t.target.value
						})
					})]
				})]
			}),
			/* @__PURE__ */ L("p", {
				className: `text-[13px] ${o ? "text-amber-700" : "text-sq-muted"}`,
				children: a ? `${v(1, "pack", a, n)}. Склад і далі рахується в ${n || "одиницях"} — упаковка лише полегшує введення приходу.` : o ? "Заповніть обидва поля або залиште обидва порожніми." : "Не обовʼязково. Заповніть, якщо товар приходить упаковками — тоді прихід можна вводити в них."
			})
		]
	});
}
// src/modules/products/lib/weighedUnit.ts
function oo(e, t) {
	return (e.weighedUnits ?? []).includes(t);
}
function so(e) {
	return Object.fromEntries((e.weighedUnits ?? []).map((e) => [e, `${m(e, d)} — на вагу`]));
}
function co(e, t) {
	return e ? `Ціна за 1 ${m(t, d)}, грн` : "Ціна, грн";
}
function lo(e, t, n) {
	return n ? h(Math.max(0, e), t, d) : t ? `${e} ${t}` : String(e);
}
// src/modules/products/components/NewVariantFields.tsx
function uo({ vertical: e, value: t, onChange: n, shape: r, partOptions: i, compact: a, tagIds: o }) {
	let s = ue(), c = a ? "grid gap-3" : "grid gap-3 sm:grid-cols-2", l = (e) => n({
		...t,
		...e
	}), u = oo(e, t.unit);
	return /* @__PURE__ */ R("div", {
		className: `${c} sm:col-span-2`,
		children: [
			/* @__PURE__ */ L(ra, {
				className: `${c} sm:col-span-2`,
				schema: e.attributes,
				value: t.attributes,
				onChange: (e) => l({ attributes: e }),
				unit: s ? void 0 : {
					value: t.unit,
					options: e.units,
					onChange: (e) => l({ unit: e }),
					labels: so(e)
				}
			}),
			/* @__PURE__ */ R("label", {
				className: "flex flex-col gap-1.5",
				children: [/* @__PURE__ */ L("span", {
					className: F,
					children: co(u, t.unit)
				}), /* @__PURE__ */ L("input", {
					className: "sq-input tabular-nums",
					placeholder: co(u, t.unit),
					inputMode: "decimal",
					value: t.price,
					onChange: (e) => l({ price: e.target.value }),
					required: !0
				})]
			}),
			s ? null : r === "derived" ? /* @__PURE__ */ L("p", {
				className: "text-[13px] text-sq-muted self-end pb-3",
				children: "Залишок рахується зі складників."
			}) : /* @__PURE__ */ R("label", {
				className: "flex flex-col gap-1.5",
				children: [/* @__PURE__ */ L("span", {
					className: F,
					children: u ? `Залишок, ${m(t.unit, d)}` : "Залишок"
				}), /* @__PURE__ */ L("input", {
					className: "sq-input tabular-nums",
					placeholder: u ? "0,000" : "Залишок",
					inputMode: u ? "decimal" : "numeric",
					value: t.qty,
					onChange: (e) => l({ qty: e.target.value })
				})]
			}),
			r && !s && /* @__PURE__ */ R("div", {
				className: "sm:col-span-2 space-y-1",
				children: [
					/* @__PURE__ */ L("p", {
						className: "text-[13px] font-semibold text-sq-secondary",
						children: "Склад"
					}),
					/* @__PURE__ */ L(et, {
						value: t.components,
						options: i,
						onChange: (e) => l({ components: e }),
						batch: (e.maxCompositionDepth ?? 1) > 1 ? {
							value: t.recipeYield ?? "",
							unit: t.unit,
							onChange: (e) => l({ recipeYield: e })
						} : void 0
					}),
					/* @__PURE__ */ L("p", {
						className: "text-[13px] text-sq-muted mt-1.5",
						children: z(r)
					})
				]
			}),
			!s && /* @__PURE__ */ L(Z, {
				value: t.sku,
				onChange: (e) => l({ sku: e }),
				tagIds: o ?? [],
				caption: "Артикул (SKU) — ваш внутрішній код",
				captionClass: "text-[13px] font-semibold text-sq-secondary"
			}),
			!s && /* @__PURE__ */ R("label", {
				className: "flex flex-col gap-1.5",
				children: [/* @__PURE__ */ L("span", {
					className: "text-[13px] font-semibold text-sq-secondary",
					children: "Штрихкод — те, що читає сканер"
				}), /* @__PURE__ */ R("div", {
					className: "flex gap-2",
					children: [/* @__PURE__ */ L("input", {
						className: "sq-input tabular-nums min-w-0",
						value: t.barcode,
						onChange: (e) => l({ barcode: e.target.value })
					}), /* @__PURE__ */ L(io, { onGenerated: (e) => l({ barcode: e }) })]
				})]
			}),
			!s && /* @__PURE__ */ L(ao, {
				className: "sm:col-span-2",
				qty: t.pack.qty,
				label: t.pack.label,
				unit: t.unit,
				onChange: (e) => l({ pack: e })
			})
		]
	});
}
// src/modules/products/lib/variantMatrix.ts
function es(e, t, n = 1) {
	let r = [];
	for (let i = e; i <= t; i += n) r.push(String(i));
	return r;
}
var ts = [
	{
		id: "baby-height",
		label: "Малюки · зріст, см",
		sizes: es(56, 92, 6)
	},
	{
		id: "kid-height",
		label: "Діти · зріст, см",
		sizes: es(92, 164, 6)
	},
	{
		id: "months",
		label: "Вік · місяці",
		sizes: [
			[0, 3],
			[3, 6],
			[6, 9],
			[9, 12],
			[12, 18],
			[18, 24]
		].map(([e, t]) => la(e, t))
	},
	{
		id: "years",
		label: "Вік · роки",
		sizes: function(e, t) {
			let n = [];
			for (let r = e; r < t; r++) n.push(ua(r, r + 1));
			return n;
		}(1, 14)
	},
	{
		id: "height-pairs",
		label: "Зріст від–до, см",
		sizes: function(e, t, n) {
			let r = [];
			for (let i = e; i + n <= t; i += n) r.push(`${i}-${i + n}`);
			return r;
		}(56, 164, 6)
	},
	{
		id: "adult",
		label: "Дорослі (XS–XXL)",
		sizes: [
			"XS",
			"S",
			"M",
			"L",
			"XL",
			"XXL"
		]
	},
	{
		id: "trousers",
		label: "Штани, джинси",
		sizes: es(26, 34)
	},
	{
		id: "kids-shoes",
		label: "Взуття дитяче",
		sizes: es(16, 35)
	},
	{
		id: "shoes",
		label: "Взуття",
		sizes: es(36, 45)
	},
	{
		id: "one",
		label: "Без розміру",
		sizes: ["Універсальний"]
	}
], ns = ts[0].id, rs = { "year-pairs": "years" };
function Q(e) {
	let t = e == null ? e : rs[e] ?? e;
	return ts.find((e) => e.id === t) ?? ts[0];
}
function is(e) {
	if (!e) return !1;
	let t = new Set(e.map((e) => e.key));
	return t.has("color") && t.has("size");
}
function as(e) {
	return e.trim().replace(/\s+/g, " ");
}
function $(e) {
	return as(e).toLowerCase().replace(/[–—/]/g, "-");
}
function os(e) {
	let t = /* @__PURE__ */ new Map();
	for (let n of e) if (n.is_active !== !1) for (let e of n.variants) {
		if (e.is_active === !1) continue;
		let n = e.attributes?.color, r = typeof n == "string" ? as(n) : "";
		if (!r) continue;
		let i = $(r), a = t.get(i) ?? /* @__PURE__ */ new Map();
		a.set(r, (a.get(r) ?? 0) + 1), t.set(i, a);
	}
	let n = [];
	for (let e of t.values()) {
		let t = [...e.entries()].sort((e, t) => t[1] - e[1] || e[0].localeCompare(t[0], "uk"));
		n.push({
			name: t[0][0],
			count: [...e.values()].reduce((e, t) => e + t, 0)
		});
	}
	return n.sort((e, t) => t.count - e.count || e.name.localeCompare(t.name, "uk"));
}
function ss(e, t) {
	let n = as(e);
	if (!n) return "";
	let r = $(n);
	return t.find((e) => $(e.name) === r)?.name ?? n;
}
function cs(e) {
	return `${$(e.color)}|${$(e.size)}`;
}
function ls(e) {
	let t = /* @__PURE__ */ new Set();
	for (let n of e) {
		if (n.is_active === !1) continue;
		let e = n.attributes?.color, r = n.attributes?.size;
		t.add(cs({
			color: e == null ? "" : String(e),
			size: r == null ? "" : String(r)
		}));
	}
	return t;
}
function us(e) {
	let t = null, n = 0;
	for (let r of ts) {
		let i = new Set(r.sizes.map($)), a = e.filter((e) => i.has($(e))).length;
		a > n && (t = r, n = a);
	}
	return t ?? Q(ns);
}
function ds(e, t) {
	let n = /^(.*?)([0-9]+)$/.exec(e.trim());
	if (!n) return null;
	let [, r, i] = n;
	return r + String(BigInt(i) + BigInt(t)).padStart(i.length, "0");
}
function ec(e, t) {
	let n = t.map((e) => (e ?? "").trim()), r = e.trim(), i = (e) => `Артикул «${e}» повторюється — у кожного варіанта має бути свій`, a = /* @__PURE__ */ new Set();
	for (let e of n) if (e) {
		if (a.has(e)) return {
			skus: n,
			problem: i(e)
		};
		a.add(e);
	}
	let o = n.filter((e) => !e).length;
	if (!r || o === 0) return {
		skus: n,
		problem: null
	};
	if (ds(r, 0) == null) return o > 1 ? {
		skus: n,
		problem: "Артикул має закінчуватися числом — тоді наступні варіанти отримають наступні номери. Або впишіть артикули в рядках"
	} : a.has(r) ? {
		skus: n,
		problem: i(r)
	} : {
		skus: n.map((e) => e || r),
		problem: null
	};
	let s = 0;
	return {
		skus: n.map((e) => {
			if (e) return e;
			let t = ds(r, s);
			for (; a.has(t);) s += 1, t = ds(r, s);
			return s += 1, t;
		}),
		problem: null
	};
}
// src/modules/products/lib/useMatrixAxes.ts
var tc = "pos.variantMatrix.scale", nc = "text-[13px] font-semibold text-sq-secondary";
function rc({ vocabulary: e, resetKey: n = 0, initial: i }) {
	let [o, s] = a(() => i && i.sizes.length > 0 ? us(i.sizes).id : Q(function() {
		try {
			return window.localStorage.getItem(tc);
		} catch {
			return null;
		}
	}()).id), [c, l] = a(() => i ? [...i.colours] : []), [u, d] = a(() => i ? [...i.sizes] : []), [f, p] = a(() => {
		if (!i || i.sizes.length === 0) return [];
		let e = new Set(us(i.sizes).sizes.map($));
		return i.sizes.filter((t) => !e.has($(t)));
	}), m = Q(o);
	t(() => {
		n !== 0 && (l([]), d([]), p([]));
	}, [n]);
	let h = r(() => {
		let e = new Set(u.map($)), t = m.sizes.filter((t) => e.has($(t))), n = f.filter((n) => e.has($(n)) && !t.some((e) => $(e) === $(n)));
		return [...t, ...n];
	}, [
		u,
		m,
		f
	]), g = r(() => [...m.sizes, ...f.filter((e) => !m.sizes.some((t) => $(t) === $(e)))], [m, f]);
	return {
		scale: m,
		scaleId: o,
		changeScale: function(e) {
			s(e), function(e) {
				try {
					window.localStorage.setItem(tc, e);
				} catch {}
			}(e), d([]), p([]);
		},
		colours: c,
		addColour: function(t) {
			let n = ss(t, e);
			n && l((e) => e.some((e) => $(e) === $(n)) ? e : [...e, n]);
		},
		toggleColour: function(e) {
			l((t) => t.some((t) => $(t) === $(e)) ? t.filter((t) => $(t) !== $(e)) : [...t, e]);
		},
		sizes: h,
		shownSizes: g,
		isPicked: (e) => u.some((t) => $(t) === $(e)),
		toggleSize: function(e) {
			d((t) => t.some((t) => $(t) === $(e)) ? t.filter((t) => $(t) !== $(e)) : [...t, e]);
		},
		addSize: function(e) {
			let t = as(e);
			t && (!m.sizes.some((e) => $(e) === $(t)) && !f.some((e) => $(e) === $(t)) && p((e) => [...e, t]), d((e) => e.some((e) => $(e) === $(t)) ? e : [...e, t]));
		},
		pickAll: () => d(g),
		pickNone: () => d([])
	};
}
// src/modules/products/components/MatrixAxes.tsx
var ic = "inline-flex items-center gap-1 min-h-9 px-3 rounded-[10px] text-[15px] transition-colors bg-sq-blue/[0.08] ring-2 ring-inset ring-sq-blue text-sq-blue font-semibold", ac = "inline-flex items-center gap-1 min-h-9 px-3 rounded-[10px] text-[15px] transition-colors bg-sq-surface ring-1 ring-inset ring-sq-divider text-sq-text font-medium hover:bg-sq-sidebar";
function oc({ size: e, pressed: t, onClick: n }) {
	let r = X(e);
	return /* @__PURE__ */ R("button", {
		type: "button",
		"aria-label": e,
		"aria-pressed": t,
		title: r ?? void 0,
		className: `${t ? ic : ac} ${r ? "!flex-col !gap-0 !py-1 leading-tight" : ""}`,
		onClick: n,
		children: [/* @__PURE__ */ L("span", { children: e }), r && /* @__PURE__ */ L("span", {
			"aria-hidden": "true",
			className: `text-[11px] font-normal ${t ? "text-sq-blue/80" : "text-sq-muted"}`,
			children: r
		})]
	});
}
function sc({ axes: e, vocabulary: n, resetKey: r = 0 }) {
	let [i, o] = a("");
	t(() => {
		r !== 0 && o("");
	}, [r]);
	let s = n.filter((t) => !e.colours.some((e) => $(e) === $(t.name))).slice(0, 14);
	return /* @__PURE__ */ R("div", {
		className: "space-y-2",
		children: [
			/* @__PURE__ */ L("p", {
				className: nc,
				children: "Кольори"
			}),
			e.colours.length > 0 && /* @__PURE__ */ L("div", {
				className: "flex flex-wrap gap-2",
				role: "group",
				"aria-label": "Обрані кольори",
				children: e.colours.map((t) => /* @__PURE__ */ R("button", {
					type: "button",
					className: ic,
					"aria-label": `Прибрати колір ${t}`,
					onClick: () => e.toggleColour(t),
					children: [
						t,
						" ",
						/* @__PURE__ */ L("span", {
							"aria-hidden": "true",
							children: "×"
						})
					]
				}, t))
			}),
			/* @__PURE__ */ R("div", {
				className: "flex gap-2",
				children: [/* @__PURE__ */ L("input", {
					className: "sq-input min-w-0",
					"aria-label": "Новий колір",
					placeholder: "Колір — впишіть і натисніть Enter",
					value: i,
					onChange: (e) => o(e.target.value),
					onKeyDown: (t) => {
						(t.key === "Enter" || t.key === ",") && (t.preventDefault(), e.addColour(i), o(""));
					}
				}), /* @__PURE__ */ L("button", {
					type: "button",
					className: "sq-btn-quiet shrink-0",
					onClick: () => {
						e.addColour(i), o("");
					},
					children: "Додати"
				})]
			}),
			s.length > 0 && /* @__PURE__ */ L("div", {
				className: "flex flex-wrap gap-2",
				role: "group",
				"aria-label": "Кольори магазину",
				children: s.map((t) => /* @__PURE__ */ R("button", {
					type: "button",
					className: ac,
					onClick: () => e.toggleColour(t.name),
					children: ["+ ", t.name]
				}, t.name))
			})
		]
	});
}
function cc({ axes: e, resetKey: n = 0 }) {
	let [r, i] = a("");
	return t(() => {
		n !== 0 && i("");
	}, [n]), /* @__PURE__ */ R("div", {
		className: "space-y-2",
		children: [
			/* @__PURE__ */ R("div", {
				className: "flex flex-wrap items-end justify-between gap-2",
				children: [/* @__PURE__ */ R("label", {
					className: "flex flex-col gap-1.5",
					children: [/* @__PURE__ */ L("span", {
						className: nc,
						children: "Розміри — яка сітка"
					}), /* @__PURE__ */ L("select", {
						className: "sq-input",
						"aria-label": "Сітка розмірів",
						value: e.scaleId,
						onChange: (t) => e.changeScale(t.target.value),
						children: ts.map((e) => /* @__PURE__ */ L("option", {
							value: e.id,
							children: e.label
						}, e.id))
					})]
				}), /* @__PURE__ */ R("div", {
					className: "flex gap-2",
					children: [/* @__PURE__ */ L("button", {
						type: "button",
						className: "sq-btn-quiet",
						onClick: e.pickAll,
						children: "Усі"
					}), /* @__PURE__ */ L("button", {
						type: "button",
						className: "sq-btn-quiet",
						onClick: e.pickNone,
						children: "Жодного"
					})]
				})]
			}),
			/* @__PURE__ */ L("div", {
				className: "flex flex-wrap gap-2",
				role: "group",
				"aria-label": "Розміри",
				children: e.shownSizes.map((t) => /* @__PURE__ */ L(oc, {
					size: t,
					pressed: e.isPicked(t),
					onClick: () => e.toggleSize(t)
				}, t))
			}),
			/* @__PURE__ */ L("input", {
				className: "sq-input",
				"aria-label": "Свій розмір",
				placeholder: "Свій розмір — впишіть і натисніть Enter",
				value: r,
				onChange: (e) => i(e.target.value),
				onKeyDown: (t) => {
					t.key === "Enter" && (t.preventDefault(), e.addSize(r), i(""));
				}
			})
		]
	});
}
// src/modules/products/components/VariantMatrix.tsx
function lc(e) {
	let t = e.replace(/\s/g, "").replace(",", ".");
	if (t === "") return null;
	let n = Number(t);
	return !Number.isFinite(n) || n < 0 ? null : Math.round(n * 100);
}
function uc({ unit: e, vocabulary: n, existing: o, archived: s, autoBarcode: c, onChange: l, resetKey: u = 0, tagIds: d }) {
	let f = rc({
		vocabulary: n,
		resetKey: u
	}), { colours: p, sizes: m } = f, [h, g] = a(""), [_, v] = a(""), [y, b] = a("0"), [x, S] = a(""), [C, w] = a({});
	t(() => {
		u !== 0 && (w({}), S(""));
	}, [u]);
	let T = r(() => ls(o ?? []), [o]), E = r(() => ls((s ?? []).map((e) => ({ attributes: e.attributes }))), [s]), D = r(() => function(e, t) {
		let n = e.length ? e : [""], r = t.length ? t : [""];
		return n.flatMap((e) => r.map((t) => ({
			color: e,
			size: t
		})));
	}(p, m), [p, m]), O = r(() => D.map((e) => {
		let t = cs(e), n = T.has(t) && (o?.length ?? 0) > 0, r = !n && (s?.length ?? 0) > 0 && E.has(t);
		return {
			cell: e,
			key: t,
			exists: n || r,
			inArchive: r,
			edit: C[t] ?? {}
		};
	}), [
		D,
		T,
		o,
		s,
		E,
		C
	]), k = r(() => {
		let e = O.filter((e) => !e.exists && !e.edit.removed), t = ec(x, e.map((e) => e.edit.sku));
		return {
			byKey: new Map(e.map((e, n) => [e.key, t.skus[n] ?? ""])),
			problem: t.problem
		};
	}, [O, x]), A = r(() => {
		let t = O.filter((e) => !e.exists && !e.edit.removed), n = O.filter((e) => e.exists && !e.inArchive).length, r = O.filter((e) => e.inArchive).length, i = lc(h), a = lc(_), s = y.trim() === "" ? 0 : Number(y), c = null, l = [];
		O.length > 200 ? c = "Забагато варіантів (найбільше 200) — оберіть менше кольорів чи розмірів" : (o?.length ?? 0) > 0 && p.length === 0 && m.length === 0 ? c = "Оберіть кольори й розміри" : t.length === 0 && ((o?.length ?? 0) > 0 || r > 0) ? c = r > 0 && n > 0 ? "Ці варіанти вже є або в архіві — архівні поверніть на картці («Архівні варіанти»)" : r > 0 ? "Ці варіанти в архіві — поверніть їх на картці («Архівні варіанти»)" : n > 0 ? "Усі ці варіанти вже є" : "Оберіть кольори й розміри" : _.trim() !== "" && a == null ? c = "Закупівельна ціна — число" : (!Number.isInteger(s) || s < 0) && (c = "Залишок — ціле число, не менше нуля");
		for (let n of t) {
			let t = n.edit.price != null && n.edit.price.trim() !== "" ? lc(n.edit.price) : i;
			if (t == null || t <= 0) {
				c ?? (c = "Вкажіть ціну: загальну або в кожному рядку");
				continue;
			}
			let r = n.edit.qty != null && n.edit.qty.trim() !== "" ? Number(n.edit.qty) : s;
			if (!Number.isInteger(r) || r < 0) {
				c ?? (c = "Залишок — ціле число, не менше нуля");
				continue;
			}
			let o = {};
			n.cell.color && (o.color = n.cell.color), n.cell.size && (o.size = n.cell.size);
			let u = n.edit.barcode?.trim(), d = k.byKey.get(n.key);
			l.push({
				attributes: o,
				unit: e,
				price_cents: t,
				...a != null && a > 0 ? { cost_cents: a } : {},
				quantity: r,
				...d ? { sku: d } : {},
				...u ? { barcode: u } : {}
			});
		}
		t.length > 0 && (c ?? (c = k.problem));
		let u = [...new Set(t.map((e) => e.cell.color).filter((e) => !!e))];
		return {
			variants: c ? [] : l,
			already: n,
			problem: c,
			colors: u
		};
	}, [
		O,
		h,
		_,
		y,
		e,
		o,
		p,
		m,
		k
	]), ee = i("");
	t(() => {
		let e = JSON.stringify(A);
		e !== ee.current && (ee.current = e, l(A));
	}, [A, l]);
	function j(e, t) {
		w((n) => ({
			...n,
			[e]: {
				...n[e],
				...t
			}
		}));
	}
	let te = O.filter((e) => !e.exists && !e.edit.removed).length;
	return /* @__PURE__ */ R("div", {
		className: "sm:col-span-2 space-y-4",
		"data-testid": "variant-matrix",
		children: [
			/* @__PURE__ */ L(sc, {
				axes: f,
				vocabulary: n,
				resetKey: u
			}),
			/* @__PURE__ */ L(cc, {
				axes: f,
				resetKey: u
			}),
			/* @__PURE__ */ R("div", {
				className: "grid gap-3 sm:grid-cols-3",
				children: [
					/* @__PURE__ */ R("label", {
						className: "flex flex-col gap-1.5",
						children: [/* @__PURE__ */ L("span", {
							className: nc,
							children: "Ціна, грн *"
						}), /* @__PURE__ */ L("input", {
							className: "sq-input tabular-nums",
							inputMode: "decimal",
							placeholder: "Ціна, грн",
							value: h,
							onChange: (e) => g(e.target.value)
						})]
					}),
					/* @__PURE__ */ R("label", {
						className: "flex flex-col gap-1.5",
						children: [/* @__PURE__ */ L("span", {
							className: nc,
							children: "Закупівельна ціна, грн"
						}), /* @__PURE__ */ L("input", {
							className: "sq-input tabular-nums",
							inputMode: "decimal",
							placeholder: "Закупівельна, грн",
							value: _,
							onChange: (e) => v(e.target.value)
						})]
					}),
					/* @__PURE__ */ R("label", {
						className: "flex flex-col gap-1.5",
						children: [/* @__PURE__ */ L("span", {
							className: nc,
							children: "Залишок кожного, шт"
						}), /* @__PURE__ */ L("input", {
							className: "sq-input tabular-nums",
							inputMode: "numeric",
							placeholder: "0",
							value: y,
							onChange: (e) => b(e.target.value)
						})]
					})
				]
			}),
			/* @__PURE__ */ R("div", {
				className: "space-y-1.5",
				children: [/* @__PURE__ */ L("div", {
					className: "sm:max-w-md",
					children: /* @__PURE__ */ L(Z, {
						value: x,
						onChange: S,
						tagIds: d ?? [],
						caption: "Артикул першого варіанта",
						captionClass: nc
					})
				}), /* @__PURE__ */ L("p", {
					className: "text-[13px] text-sq-muted",
					children: "Кожен варіант отримає наступний номер — його видно в рядку, і там же його можна замінити. Порожнє поле — без артикулів."
				})]
			}),
			/* @__PURE__ */ R("div", {
				className: "space-y-2",
				children: [
					/* @__PURE__ */ R("p", {
						className: "text-[13px] text-sq-secondary",
						"aria-live": "polite",
						"data-testid": "matrix-summary",
						children: [
							te === 1 ? "Буде створено 1 варіант" : `Буде створено варіантів: ${te}`,
							A.already > 0 && ` · вже є: ${A.already}`,
							O.some((e) => e.inArchive) && ` · в архіві: ${O.filter((e) => e.inArchive).length}`
						]
					}),
					/* @__PURE__ */ L("ul", {
						className: "space-y-1.5",
						children: O.map((e, t) => {
							let n = [e.cell.color, e.cell.size].filter(Boolean).join(" / ") || "Без кольору й розміру", r = e.edit.removed === !0;
							return /* @__PURE__ */ R("li", {
								"data-testid": `matrix-row-${t}`,
								className: `flex flex-wrap items-center gap-2 ${e.exists || r ? "opacity-50" : ""}`,
								children: [/* @__PURE__ */ R("span", {
									className: `flex-1 min-w-[7.5rem] text-[15px] text-sq-text ${r ? "line-through" : ""}`,
									children: [n, e.exists && /* @__PURE__ */ L("span", {
										className: "ml-2 text-[13px] text-sq-muted",
										children: e.inArchive ? "в архіві — поверніть на картці" : "вже є"
									})]
								}), !e.exists && /* @__PURE__ */ R(I, { children: [
									/* @__PURE__ */ L("div", {
										className: "w-24 shrink-0",
										children: /* @__PURE__ */ L("input", {
											className: "sq-input tabular-nums",
											"aria-label": `Ціна: ${n}`,
											inputMode: "decimal",
											placeholder: h || "—",
											value: e.edit.price ?? "",
											disabled: r,
											onChange: (t) => j(e.key, { price: t.target.value })
										})
									}),
									/* @__PURE__ */ L("div", {
										className: "w-16 shrink-0",
										children: /* @__PURE__ */ L("input", {
											className: "sq-input tabular-nums",
											"aria-label": `Залишок: ${n}`,
											inputMode: "numeric",
											placeholder: y || "0",
											value: e.edit.qty ?? "",
											disabled: r,
											onChange: (t) => j(e.key, { qty: t.target.value })
										})
									}),
									/* @__PURE__ */ L("div", {
										className: "w-24 shrink-0",
										children: /* @__PURE__ */ L("input", {
											className: "sq-input",
											"aria-label": `Артикул: ${n}`,
											placeholder: !r && k.byKey.get(e.key) || "артикул",
											value: e.edit.sku ?? "",
											disabled: r,
											onChange: (t) => j(e.key, { sku: t.target.value })
										})
									}),
									/* @__PURE__ */ L("div", {
										className: "w-32 shrink-0",
										children: /* @__PURE__ */ L("input", {
											className: "sq-input tabular-nums",
											"aria-label": `Штрихкод: ${n}`,
											placeholder: c ? "авто" : "штрихкод",
											value: e.edit.barcode ?? "",
											disabled: r,
											onChange: (t) => j(e.key, { barcode: t.target.value })
										})
									}),
									/* @__PURE__ */ L("button", {
										type: "button",
										className: "text-sq-muted hover:text-sq-text min-h-9 min-w-9",
										"aria-label": r ? `Повернути: ${n}` : `Не створювати: ${n}`,
										onClick: () => j(e.key, { removed: !r }),
										children: r ? "↺" : "×"
									})
								] })]
							}, e.key);
						})
					}),
					A.problem && /* @__PURE__ */ L("p", {
						role: "status",
						className: "text-[13px] text-sq-danger",
						children: A.problem
					}),
					c && /* @__PURE__ */ L("p", {
						className: "text-[13px] text-sq-muted",
						children: "Штрихкоди проставить система."
					})
				]
			})
		]
	});
}
// src/modules/products/lib/newVariant.ts
function dc(e) {
	return {
		attributes: {},
		unit: e,
		price: "",
		qty: "1",
		sku: "",
		barcode: "",
		pack: {
			qty: "",
			label: ""
		},
		components: [],
		recipeYield: ""
	};
}
function el(e, t) {
	return Object.keys(e.attributes).length > 0 || e.unit !== t || e.price.trim() !== "" || e.qty.trim() !== "1" || e.sku.trim() !== "" || e.barcode.trim() !== "" || e.pack.qty.trim() !== "" || e.pack.label.trim() !== "" || e.components.length > 0 || (e.recipeYield ?? "").trim() !== "";
}
function tl(e, t, n = !1, r = !1) {
	return {
		attributes: e.attributes,
		unit: e.unit,
		sku: e.sku.trim() || void 0,
		barcode: e.barcode.trim() || void 0,
		price_cents: x(e.price),
		quantity: t === "derived" || r ? 0 : function(e, t) {
			return t ? b(e) ?? 0 : Number(e) || 0;
		}(e.qty, n),
		pack_qty: e.pack.qty.trim() === "" ? null : Number(e.pack.qty),
		pack_label: e.pack.label.trim() === "" ? null : e.pack.label,
		...t ? {
			components: e.components,
			recipe_yield: ct(e.recipeYield)
		} : {}
	};
}
// src/modules/products/components/AddVariantsDialog.tsx
function nl({ productId: e, vertical: t, colours: n, existing: r, archived: i, shape: o, partOptions: s, tagIds: c, onAdded: l, onClose: u }) {
	let d = is(t.attributes) && o === "", [p, m] = a(null), [h, g] = a(() => dc(t.defaultUnit)), _ = ue(), [v, y] = a(null), [b, S] = a(!1), C = d ? p?.variants.length ?? 0 : 0, w = d ? C > 0 ? `Додати варіантів: ${C}` : "Додати варіанти" : "Додати варіант";
	return /* @__PURE__ */ L(P, {
		title: "Додати варіанти",
		description: d ? "Оберіть кольори й розміри — кожна комбінація стане варіантом. Те, що вже є на картці, не дублюється." : void 0,
		size: d ? "lg" : "md",
		onClose: u,
		onSubmit: async function(n) {
			if (n.preventDefault(), !b) {
				if (y(null), d) {
					if (!p || p.problem || p.variants.length === 0) {
						y(p?.problem ?? "Оберіть кольори й розміри");
						return;
					}
				} else if (x(h.price) <= 0) {
					y("Вкажіть ціну");
					return;
				}
				S(!0);
				try {
					l(d ? await f.addVariants(e, p.variants) : await f.addVariant(e, tl(h, o, oo(t, h.unit), _)));
				} catch (e) {
					y(sr(e, d ? "Не вдалося додати варіанти" : "Не вдалося додати варіант"));
				} finally {
					S(!1);
				}
			}
		},
		testId: "add-variants-dialog",
		footer: /* @__PURE__ */ R(I, { children: [
			v && /* @__PURE__ */ L("p", {
				role: "alert",
				className: "mr-auto text-sm text-red-600",
				children: v
			}),
			/* @__PURE__ */ L("button", {
				type: "button",
				onClick: u,
				className: "sq-btn-quiet",
				children: "Скасувати"
			}),
			/* @__PURE__ */ L("button", {
				type: "submit",
				disabled: b,
				className: "pos-btn-primary min-h-11 px-5 rounded-sq text-[15px]",
				children: b ? "Додаємо…" : w
			})
		] }),
		children: /* @__PURE__ */ L("div", {
			className: "py-1",
			children: d ? /* @__PURE__ */ L(uc, {
				unit: t.defaultUnit,
				vocabulary: n,
				existing: r,
				archived: i,
				autoBarcode: t.autoBarcode === !0,
				onChange: m,
				tagIds: c
			}) : /* @__PURE__ */ L(uo, {
				vertical: t,
				value: h,
				onChange: g,
				shape: o,
				partOptions: s,
				tagIds: c,
				compact: !0
			})
		})
	});
}
// src/modules/products/components/ArchivedVariants.tsx
function rl({ variants: e, weighedUnits: t = [], onRestore: n }) {
	let r = !ue(), i = r, [o, s] = a(null);
	return e.length === 0 ? null : /* @__PURE__ */ R("details", {
		className: "rounded-card bg-sq-sidebar px-4 py-3",
		"data-testid": "archived-variants",
		children: [
			/* @__PURE__ */ R("summary", {
				className: "cursor-pointer select-none text-[15px] text-sq-secondary",
				children: [
					"Архівні варіанти (",
					e.length,
					")"
				]
			}),
			/* @__PURE__ */ L("p", {
				className: "mt-2 text-[13px] text-sq-muted",
				children: i ? "Не продаються й не показуються на касі, але тримають свій артикул і штрихкод — новий варіант з тим самим кодом не створити. Поверніть варіант, щоб знову продавати." : "Не продаються й не показуються на касі. Поверніть варіант, щоб знову продавати."
			}),
			/* @__PURE__ */ L("ul", {
				className: "mt-2 divide-y divide-sq-divider",
				children: e.map((e) => /* @__PURE__ */ R("li", {
					className: "flex flex-wrap items-center gap-x-4 gap-y-1 py-2",
					"data-testid": `archived-variant-${e.id}`,
					children: [
						/* @__PURE__ */ L("span", {
							className: "flex-1 min-w-[8rem] text-[15px] text-sq-text",
							children: e.label
						}),
						i && /* @__PURE__ */ R("span", {
							className: "text-[13px] text-sq-secondary",
							children: [
								e.sku ? `арт. ${e.sku}` : "без артикула",
								e.barcode ? ` · ${e.barcode}` : "",
								r && e.quantity !== 0 ? ` · залишок ${lo(e.quantity, e.unit, t.includes(e.unit))}` : ""
							]
						}),
						/* @__PURE__ */ L("button", {
							type: "button",
							className: "sq-btn-quiet !min-h-9",
							disabled: o !== null,
							onClick: async () => {
								s(e.id);
								try {
									await n(e.id);
								} finally {
									s(null);
								}
							},
							children: o === e.id ? "Повертаємо…" : "Повернути"
						})
					]
				}, e.id))
			})
		]
	});
}
// src/modules/products/lib/archivedVariants.ts
function il(e) {
	return !e || e.is_active === !1 ? [] : e.variants.filter((e) => e.is_active === !1).map((e) => ({
		id: e.id,
		label: e.label || "Варіант",
		sku: e.sku ?? "",
		barcode: e.barcode ?? "",
		quantity: e.quantity ?? 0,
		unit: e.unit ?? "",
		attributes: { ...e.attributes ?? {} }
	}));
}
function al(e, t) {
	let n = ["Зникне з каси. Історія продажів збережеться."];
	return e && t.stock && e.quantity > 0 && n.push(`На залишку ${lo(e.quantity, e.unit, t.weighed)} — вони лишаться за варіантом в архіві.`), e && t.codes && e.sku.trim() !== "" && n.push(`Артикул ${e.sku.trim()} лишиться зайнятим.`), n.push("Повернути можна тут же — «Архівні варіанти»."), n.join(" ");
}
// src/modules/products/components/ProductGallery.tsx
function ol({ photo: e }) {
	let [n, r] = a();
	return t(() => {
		if (!e.file || !URL.createObjectURL) return;
		let t = URL.createObjectURL(e.file);
		return r(t), () => URL.revokeObjectURL(t);
	}, [e.file]), /* @__PURE__ */ L("img", {
		src: e.url ? p(e.url) ?? void 0 : n,
		alt: "",
		className: "w-20 h-24 object-cover rounded-sq bg-sq-sidebar shrink-0"
	});
}
function sl({ photos: e, colors: n, change: r, server: o, resolve: s }) {
	let c = i(null), l = i(null), [u, d] = a([]), [p, m] = a(""), h = i(Promise.resolve()), g = i(0), _ = i(/* @__PURE__ */ new Set()), v = i(!0);
	t(() => (v.current = !0, () => {
		v.current = !1;
	}), []);
	function y(e, t) {
		r((n) => n.map((n) => n.key === e ? {
			...n,
			...t
		} : n));
	}
	function b(e, t) {
		let n = () => v.current && !_.current.has(e);
		h.current = h.current.then(async () => {
			if (n()) try {
				let r = await ea(t, di);
				if (!n()) return;
				let { url: i } = await f.uploadProductImage(r);
				n() && y(e, {
					url: i,
					file: void 0
				});
			} catch {
				n() && y(e, { error: "Не вдалося завантажити фото" });
			}
		});
	}
	let x = e.length >= 8;
	function S(t) {
		let n = Array.from(t.files ?? []);
		t.value = "";
		let i = n.slice(0, 8 - e.length).map((e) => ({
			key: "local-" + g.current++,
			file: e,
			url: "",
			color: null
		}));
		m(n.length > i.length ? `Додано лише перші ${i.length}. Ліміт — 8 фото.` : ""), r((e) => [...e, ...i]), i.forEach((e) => b(e.key, e.file));
	}
	return /* @__PURE__ */ R("div", {
		className: "sm:col-span-2 min-w-0 space-y-3",
		children: [
			/* @__PURE__ */ R("div", {
				className: "font-semibold",
				children: [
					"Фото · ",
					e.length,
					" / ",
					8
				]
			}),
			o && /* @__PURE__ */ R("div", {
				role: "alert",
				className: "rounded-sq bg-sq-sidebar p-3 space-y-2",
				children: [
					/* @__PURE__ */ R("p", { children: [
						"Фото змінилися. Зараз збережено ",
						o.length,
						":"
					] }),
					/* @__PURE__ */ L("div", {
						className: "flex flex-wrap gap-2",
						children: o.map((e) => /* @__PURE__ */ R("div", { children: [/* @__PURE__ */ L(ol, { photo: e }), e.color ?? "Для всіх"] }, e.key))
					}),
					/* @__PURE__ */ L("button", {
						type: "button",
						className: "sq-btn-quiet",
						onClick: () => s(!1),
						children: "Взяти збережені фото"
					}),
					/* @__PURE__ */ L("button", {
						type: "button",
						className: "sq-btn-quiet",
						onClick: () => s(!0),
						children: "Залишити мої фото"
					}),
					/* @__PURE__ */ L("p", { children: "Ваша чернетка нижче. Щоб замінити збережені фото, підтвердьте вибір і натисніть «Зберегти»." })
				]
			}),
			e.map((t, i) => {
				let a = t.color && !n.includes(t.color);
				return /* @__PURE__ */ R("div", {
					className: "flex flex-wrap gap-3 border border-sq-divider rounded-sq p-3",
					children: [
						/* @__PURE__ */ L(ol, { photo: t }),
						/* @__PURE__ */ R("div", {
							className: "flex-1 min-w-0 space-y-1",
							children: [
								/* @__PURE__ */ L("p", {
									className: "font-semibold",
									children: i === 0 ? "Обкладинка" : `Фото ${i + 1}`
								}),
								a && /* @__PURE__ */ R("p", {
									role: "alert",
									children: ["Колір змінився · ", t.color]
								}),
								(n.length > 0 || a) && /* @__PURE__ */ R("select", {
									"aria-label": `Колір фото ${i + 1}`,
									className: "sq-input w-full",
									value: t.color ?? "",
									onChange: (e) => y(t.key, { color: e.target.value || null }),
									children: [
										/* @__PURE__ */ L("option", {
											value: "",
											children: "Для всіх"
										}),
										a && /* @__PURE__ */ L("option", {
											disabled: !0,
											value: t.color,
											children: t.color
										}),
										n.map((e) => /* @__PURE__ */ L("option", { children: e }, e))
									]
								}),
								t.error ? /* @__PURE__ */ R("div", {
									role: "alert",
									children: [t.error, /* @__PURE__ */ L("button", {
										type: "button",
										className: "sq-btn-quiet",
										onClick: () => {
											y(t.key, { error: void 0 }), b(t.key, t.file);
										},
										children: "Повторити"
									})]
								}) : t.file && /* @__PURE__ */ L("p", { children: "Завантажуємо…" })
							]
						}),
						/* @__PURE__ */ R("div", {
							className: "w-full flex flex-wrap items-center",
							children: [
								e.length > 1 && /* @__PURE__ */ R(I, { children: [/* @__PURE__ */ L("button", {
									type: "button",
									className: "sq-btn-quiet",
									disabled: !i,
									"aria-label": `Ліворуч · фото ${i + 1}`,
									onClick: () => r((e) => B(e, i, i - 1)),
									children: "←"
								}), /* @__PURE__ */ L("button", {
									type: "button",
									className: "sq-btn-quiet",
									disabled: i === e.length - 1,
									"aria-label": `Праворуч · фото ${i + 1}`,
									onClick: () => r((e) => B(e, i, i + 1)),
									children: "→"
								})] }),
								i > 0 && /* @__PURE__ */ L("button", {
									type: "button",
									className: "sq-btn-quiet",
									onClick: () => r((e) => B(e, i, 0)),
									children: "Зробити обкладинкою"
								}),
								/* @__PURE__ */ L("button", {
									type: "button",
									className: "sq-btn-quiet",
									"aria-label": `Прибрати фото ${i + 1}`,
									onClick: () => {
										_.current.add(t.key), d([...u, {
											photo: t,
											index: i
										}]), m(""), r((e) => e.filter((e) => e.key !== t.key));
									},
									children: "Прибрати"
								})
							]
						})
					]
				}, t.key);
			}),
			/* @__PURE__ */ R("div", {
				className: "flex flex-wrap gap-2",
				children: [
					/* @__PURE__ */ L("input", {
						hidden: !0,
						type: "file",
						"aria-label": "Файли фото",
						multiple: !0,
						accept: "image/*",
						ref: c,
						onChange: (e) => S(e.target)
					}),
					/* @__PURE__ */ L("input", {
						hidden: !0,
						type: "file",
						"aria-label": "Фото з камери",
						capture: "environment",
						accept: "image/*",
						ref: l,
						onChange: (e) => S(e.target)
					}),
					/* @__PURE__ */ L("button", {
						type: "button",
						className: "sq-btn-quiet",
						disabled: x,
						onClick: () => c.current?.click(),
						children: "Додати фото"
					}),
					/* @__PURE__ */ L("button", {
						type: "button",
						className: "sq-btn-quiet",
						disabled: x,
						onClick: () => l.current?.click(),
						children: "Камера"
					}),
					!!u.length && /* @__PURE__ */ L("button", {
						type: "button",
						className: "sq-btn-quiet",
						disabled: x,
						onClick: function() {
							let { photo: e, index: t } = u[u.length - 1], n = {
								...e,
								key: "local-" + g.current++
							};
							d(u.slice(0, -1)), r((e) => [
								...e.slice(0, t),
								n,
								...e.slice(t)
							]), n.file && !n.error && b(n.key, n.file);
						},
						children: "Скасувати видалення"
					})
				]
			}),
			p && /* @__PURE__ */ L("p", {
				role: "status",
				children: p
			})
		]
	});
}
// src/modules/products/components/AllergenPicker.tsx
function cl({ value: e, onChange: t, hints: n = [] }) {
	let r = n.filter((t) => !e.includes(t.code));
	function i(n) {
		let r = new Set(e);
		r.has(n) ? r.delete(n) : r.add(n), t(V.map((e) => e.code).filter((e) => r.has(e)));
	}
	return /* @__PURE__ */ R("div", {
		className: "sm:col-span-2",
		children: [
			/* @__PURE__ */ L("p", {
				className: "text-[13px] font-semibold text-sq-secondary mb-2",
				children: "Алергени"
			}),
			/* @__PURE__ */ L("div", {
				className: "flex flex-wrap gap-2",
				role: "group",
				"aria-label": "Алергени",
				children: V.map((t) => {
					let n = e.includes(t.code);
					return /* @__PURE__ */ L("button", {
						type: "button",
						onClick: () => i(t.code),
						"aria-pressed": n,
						"data-testid": `allergen-chip-${t.code}`,
						className: `inline-flex items-center min-h-9 px-3 rounded-[10px] text-[15px] transition-colors ${n ? "bg-sq-blue/[0.08] ring-2 ring-inset ring-sq-blue text-sq-blue font-semibold" : "bg-sq-surface ring-1 ring-inset ring-sq-divider text-sq-text font-medium hover:bg-sq-sidebar"}`,
						children: t.label
					}, t.code);
				})
			}),
			r.length > 0 && /* @__PURE__ */ R("div", {
				className: "mt-2.5 flex flex-wrap items-center gap-1.5",
				"data-testid": "allergen-hints",
				children: [
					/* @__PURE__ */ L("span", {
						className: "text-[13px] text-sq-muted mr-0.5",
						children: "Можливо, є в страві — перевірте:"
					}),
					r.map((e) => /* @__PURE__ */ R("button", {
						type: "button",
						onClick: () => i(e.code),
						"data-testid": `allergen-hint-${e.code}`,
						title: e.fromCard ? "Відмічено в картці інгредієнта" : "Здогад за назвою інгредієнта",
						className: "min-h-8 px-2.5 rounded-full bg-sq-sidebar text-[14px] text-sq-text hover:bg-sq-selected",
						children: [
							"+ ",
							e.label,
							e.from.length > 0 && /* @__PURE__ */ R("span", {
								className: "text-sq-muted",
								children: [
									" (",
									e.from.slice(0, 3).join(", "),
									e.from.length > 3 ? "…" : "",
									")"
								]
							})
						]
					}, e.code)),
					/* @__PURE__ */ L("p", {
						className: "basis-full text-[12px] leading-snug text-sq-muted",
						children: "Підказка за складом рецепта: за назвами інгредієнтів і тим, що відмічено в їхніх картках. Вона може помилятися й не бачить того, чого назва не каже, — соєвого соусу в «маринаді». Відмічаєте лише ви."
					})
				]
			}),
			/* @__PURE__ */ L("p", {
				className: "mt-2 text-[13px] leading-relaxed text-sq-muted",
				children: "Відмітьте те, що є в страві. Якщо нічого не відмічено, гість не побачить нічого про алергени — це не означає, що їх немає."
			})
		]
	});
}
// src/modules/products/components/MenuLabelPicker.tsx
function ll({ value: e, onChange: t, codes: n, title: r = "Позначки в QR-меню", hint: i }) {
	let a = n ? lr.filter((e) => n.includes(e.code)) : lr;
	return /* @__PURE__ */ R("div", {
		className: "sm:col-span-2",
		children: [
			/* @__PURE__ */ L("p", {
				className: "text-[13px] font-semibold text-sq-secondary mb-2",
				children: r
			}),
			/* @__PURE__ */ L("div", {
				className: "flex flex-wrap gap-2",
				role: "group",
				"aria-label": r,
				children: a.map((n) => {
					let r = e.includes(n.code);
					return /* @__PURE__ */ L("button", {
						type: "button",
						onClick: () => function(n) {
							let r = new Set(e);
							r.has(n) ? r.delete(n) : r.add(n), t(lr.map((e) => e.code).filter((e) => r.has(e)));
						}(n.code),
						"aria-pressed": r,
						"data-testid": `menu-label-chip-${n.code}`,
						className: `inline-flex items-center min-h-9 px-3 rounded-[10px] text-[15px] transition-colors ${r ? "bg-sq-blue/[0.08] ring-2 ring-inset ring-sq-blue text-sq-blue font-semibold" : "bg-sq-surface ring-1 ring-inset ring-sq-divider text-sq-text font-medium hover:bg-sq-sidebar"}`,
						children: n.label
					}, n.code);
				})
			}),
			/* @__PURE__ */ L("p", {
				className: "mt-2 text-[13px] leading-relaxed text-sq-muted",
				children: i ?? /* @__PURE__ */ L(I, { children: "Гість бачить їх під назвою страви, в меню і в картці страви. «Новинку» і «Хіт» ставите й знімаєте ви самі — каса не рахує їх за датою картки чи продажами." })
			})
		]
	});
}
// src/modules/products/lib/guestComposition.ts
function ul(e) {
	let t = String(e.product_name ?? "").split(",")[0].trim();
	if (t === "") return "";
	let n = (e.label ?? "").trim(), r = n ? `${t} ${n}` : t;
	return r.length > 1 && r[1] === r[1].toLocaleUpperCase("uk") && r[1] !== r[1].toLocaleLowerCase("uk") ? r : r.charAt(0).toLocaleLowerCase("uk") + r.slice(1);
}
function dl(e) {
	let t = [], n = /* @__PURE__ */ new Set();
	for (let r of e?.variants ?? []) if (r.is_active !== !1) for (let e of r.components ?? []) {
		let r = ul(e), i = r.toLocaleLowerCase("uk");
		r === "" || n.has(i) || (n.add(i), t.push(r));
	}
	return t;
}
function eu(e, t) {
	return e.toLocaleLowerCase("uk").includes(t.toLocaleLowerCase("uk"));
}
function tu(e, t) {
	let n = e.replace(/\s+$/, "");
	return n === "" ? t.charAt(0).toLocaleUpperCase("uk") + t.slice(1) : /[,;]$/.test(n) ? `${n} ${t}` : `${n}, ${t}`;
}
// src/modules/products/components/DishFactsFields.tsx
function nu({ words: e, text: t, onChange: n }) {
	let r = e.filter((e) => !eu(t, e));
	return e.length === 0 ? null : /* @__PURE__ */ R("div", {
		className: "sm:col-span-2 -mt-2 flex flex-wrap items-center gap-1.5",
		"data-testid": "composition-hint",
		children: [/* @__PURE__ */ L("span", {
			className: "text-[13px] text-sq-muted mr-0.5",
			children: "З рецепта:"
		}), r.length === 0 ? /* @__PURE__ */ L("span", {
			className: "text-[13px] text-sq-muted",
			children: "усе вже в тексті"
		}) : /* @__PURE__ */ R(I, { children: [r.map((e) => /* @__PURE__ */ R("button", {
			type: "button",
			className: "min-h-8 px-2.5 rounded-full bg-sq-sidebar text-[14px] text-sq-text hover:bg-sq-selected",
			onClick: () => n(tu(t, e)),
			"data-testid": "composition-hint-word",
			children: ["+ ", e]
		}, e)), r.length > 1 && /* @__PURE__ */ L("button", {
			type: "button",
			className: "min-h-8 px-2.5 rounded-full text-[14px] font-semibold text-sq-blue hover:bg-sq-blue/10",
			onClick: () => n(function(e, t) {
				return t.filter((t) => !eu(e, t)).reduce(tu, e);
			}(t, r)),
			"data-testid": "composition-hint-all",
			children: "Додати всі"
		})] })]
	});
}
function ru({ composition: e, onComposition: t, allergens: n, onAllergens: r, menuLabels: i, onMenuLabels: a, kcal: o, onKcal: s, strength: c, onStrength: l, prepMinutes: u, onPrepMinutes: d, recipeWords: f = [], allergenHints: p = [] }) {
	return /* @__PURE__ */ R(I, { children: [
		/* @__PURE__ */ R("label", {
			className: "flex flex-col gap-1.5 sm:col-span-2",
			children: [
				/* @__PURE__ */ L("span", {
					className: "text-[13px] font-semibold text-sq-secondary",
					children: "Склад для гостя"
				}),
				/* @__PURE__ */ L("textarea", {
					className: "sq-input min-h-20",
					rows: 2,
					maxLength: 400,
					placeholder: "Еспресо, молоко",
					value: e,
					onChange: (e) => t(e.target.value)
				}),
				/* @__PURE__ */ R("span", {
					className: "text-[13px] text-sq-muted",
					children: [
						"Гість бачить це в QR-меню під назвою страви · до ",
						400,
						" символів. Це не рецепт, а те, що ви самі напишете."
					]
				})
			]
		}),
		/* @__PURE__ */ L(nu, {
			words: f,
			text: e,
			onChange: t
		}),
		/* @__PURE__ */ L(cl, {
			value: n,
			onChange: r,
			hints: p
		}),
		/* @__PURE__ */ L(ll, {
			value: i,
			onChange: a
		}),
		/* @__PURE__ */ R("div", {
			className: "sm:col-span-2 grid gap-3 sm:grid-cols-3",
			children: [
				/* @__PURE__ */ R("label", {
					className: "flex flex-col gap-1.5",
					children: [
						/* @__PURE__ */ L("span", {
							className: "text-[13px] font-semibold text-sq-secondary",
							children: "Калорійність, ккал"
						}),
						/* @__PURE__ */ L("input", {
							className: "sq-input",
							inputMode: "numeric",
							placeholder: "420",
							value: o,
							onChange: (e) => s(e.target.value)
						}),
						/* @__PURE__ */ L("span", {
							className: "text-[13px] text-sq-muted",
							children: "На порцію, як подається. Гість бачить «420 ккал» під ціною."
						})
					]
				}),
				/* @__PURE__ */ R("label", {
					className: "flex flex-col gap-1.5",
					children: [
						/* @__PURE__ */ L("span", {
							className: "text-[13px] font-semibold text-sq-secondary",
							children: "Міцність, %"
						}),
						/* @__PURE__ */ L("input", {
							className: "sq-input",
							inputMode: "decimal",
							placeholder: "4,5",
							value: c,
							onChange: (e) => l(e.target.value)
						}),
						/* @__PURE__ */ L("span", {
							className: "text-[13px] text-sq-muted",
							children: "Для напоїв; 0 — безалкогольне. Гість бачить «міцність 4,5 %»."
						})
					]
				}),
				/* @__PURE__ */ R("label", {
					className: "flex flex-col gap-1.5",
					children: [
						/* @__PURE__ */ L("span", {
							className: "text-[13px] font-semibold text-sq-secondary",
							children: "Готується, хв"
						}),
						/* @__PURE__ */ L("input", {
							className: "sq-input",
							inputMode: "numeric",
							placeholder: "25",
							value: u,
							onChange: (e) => d(e.target.value)
						}),
						/* @__PURE__ */ L("span", {
							className: "text-[13px] text-sq-muted",
							children: "Орієнтовно — гість бачить «готується ≈ 25 хв»."
						})
					]
				})
			]
		})
	] });
}
// src/modules/products/components/ProductFields.tsx
function iu({ photoField: e, value: t, onPatch: r, showShape: i, showDishFacts: a, recipeWords: o, allergenHints: s, online: c = !1 }) {
	let l = n(), u = "text-[13px] text-sq-muted";
	return /* @__PURE__ */ R("div", {
		className: "grid sm:grid-cols-2 gap-x-4 gap-y-4",
		children: [
			e ?? /* @__PURE__ */ L(ta, {
				value: t.imageUrl,
				onChange: (e) => r({ imageUrl: e })
			}),
			/* @__PURE__ */ R("div", {
				className: "flex flex-col gap-4",
				children: [
					/* @__PURE__ */ R("div", {
						className: "flex flex-col gap-1.5",
						children: [/* @__PURE__ */ R("label", {
							className: "flex flex-col gap-1.5",
							children: [/* @__PURE__ */ L("span", {
								className: F,
								children: c ? "Назва на касі" : "Назва"
							}), /* @__PURE__ */ L("input", {
								className: "sq-input",
								placeholder: "Назва",
								value: t.name,
								onChange: (e) => r({ name: e.target.value }),
								"aria-describedby": c ? `${l}-till` : void 0,
								required: !0
							})]
						}), c && /* @__PURE__ */ L("p", {
							id: `${l}-till`,
							className: u,
							children: "Її бачать касир, чек, цінник і пульт ефіру."
						})]
					}),
					c && /* @__PURE__ */ R("div", {
						className: "flex flex-col gap-1.5",
						children: [/* @__PURE__ */ R("label", {
							className: "flex flex-col gap-1.5",
							children: [/* @__PURE__ */ L("span", {
								className: "text-[13px] font-semibold text-sq-secondary",
								children: "Назва на сайті"
							}), /* @__PURE__ */ L("input", {
								className: "sq-input",
								placeholder: t.name.trim() || "Як на касі",
								value: t.onlineName,
								onChange: (e) => r({ onlineName: e.target.value }),
								"aria-describedby": `${l}-site`,
								maxLength: 160
							})]
						}), /* @__PURE__ */ L("p", {
							id: `${l}-site`,
							className: u,
							children: "Її бачать покупці на сайті. Порожньо — на сайті буде назва з каси."
						})]
					}),
					i && /* @__PURE__ */ R("div", {
						className: "flex flex-col gap-1.5",
						children: [/* @__PURE__ */ R("label", {
							className: "flex flex-col gap-1.5",
							children: [/* @__PURE__ */ L("span", {
								className: "text-[13px] font-semibold text-sq-secondary",
								children: "Що це за товар"
							}), /* @__PURE__ */ L("select", {
								className: "sq-input",
								value: t.shape,
								onChange: (e) => r({ shape: e.target.value }),
								children: ot.map((e) => /* @__PURE__ */ L("option", {
									value: e.value,
									children: e.label
								}, e.value))
							})]
						}), t.shape !== "" && /* @__PURE__ */ L("p", {
							className: "text-[13px] text-sq-muted",
							children: z(t.shape)
						})]
					})
				]
			}),
			/* @__PURE__ */ R("div", {
				className: "flex flex-col gap-1.5 sm:col-span-2",
				children: [/* @__PURE__ */ R("label", {
					className: "flex flex-col gap-1.5",
					children: [/* @__PURE__ */ L("span", {
						className: F,
						children: "Опис"
					}), c ? /* @__PURE__ */ L("textarea", {
						className: "sq-input min-h-[96px] py-2 leading-snug",
						placeholder: "Опис",
						rows: 4,
						value: t.description,
						onChange: (e) => r({ description: e.target.value }),
						"aria-describedby": `${l}-about`
					}) : /* @__PURE__ */ L("input", {
						className: "sq-input",
						placeholder: "Опис",
						value: t.description,
						onChange: (e) => r({ description: e.target.value })
					})]
				}), c && /* @__PURE__ */ L("p", {
					id: `${l}-about`,
					className: u,
					children: a ? "Його бачать гості в QR-меню і покупці на сайті." : "Його бачать покупці на сторінці товару на сайті."
				})]
			}),
			a && /* @__PURE__ */ L(ru, {
				composition: t.composition,
				onComposition: (e) => r({ composition: e }),
				allergens: t.allergens,
				onAllergens: (e) => r({ allergens: e }),
				menuLabels: t.menuLabels,
				onMenuLabels: (e) => r({ menuLabels: e }),
				kcal: t.kcal,
				onKcal: (e) => r({ kcal: e }),
				strength: t.strength,
				onStrength: (e) => r({ strength: e }),
				prepMinutes: t.prepMinutes,
				onPrepMinutes: (e) => r({ prepMinutes: e }),
				recipeWords: o,
				allergenHints: s
			})
		]
	});
}
// src/modules/products/components/ModifierPickerDialog.tsx
function au({ group: e, on: t, note: n, onToggle: r }) {
	let i = ai(e, 5);
	return /* @__PURE__ */ L("li", { children: /* @__PURE__ */ R("button", {
		type: "button",
		"aria-pressed": t,
		onClick: r,
		"data-testid": `modifier-option-${e.id}`,
		className: `w-full text-left flex items-start gap-3 p-3 rounded-xl ${t ? "bg-sq-blue/[0.08] ring-2 ring-inset ring-sq-blue" : "ring-1 ring-inset ring-sq-divider hover:bg-sq-sidebar"}`,
		children: [/* @__PURE__ */ L("span", {
			className: `mt-0.5 w-5 h-5 shrink-0 rounded-md grid place-items-center ${t ? "bg-sq-blue text-white" : "ring-1 ring-inset ring-sq-divider bg-sq-surface"}`,
			"aria-hidden": !0,
			children: t && /* @__PURE__ */ L(ee, { size: 14 })
		}), /* @__PURE__ */ R("span", {
			className: "min-w-0 flex-1",
			children: [
				/* @__PURE__ */ R("span", {
					className: "flex flex-wrap items-baseline gap-x-2",
					children: [/* @__PURE__ */ L("span", {
						className: "text-[15px] font-semibold text-sq-text",
						children: e.name
					}), /* @__PURE__ */ L("span", {
						className: "text-[13px] text-sq-muted",
						children: G(e)
					})]
				}),
				/* @__PURE__ */ L("span", {
					className: "block text-[14px] text-sq-secondary leading-snug",
					children: i || "ще без відповідей — каса не спитає"
				}),
				/* @__PURE__ */ L("span", {
					className: "block text-[13px] text-sq-muted",
					children: n
				})
			]
		})]
	}) });
}
function ou({ groups: e, products: t, attached: n, productId: i, tagIds: o, dish: s, onAdd: c, onCreate: l, onClose: u }) {
	let [d, f] = a("groups"), [p, m] = a(""), [h, g] = a([]), _ = W(s), v = ei(p), y = r(() => e.filter((e) => e.is_active && !n.includes(e.id)), [e, n]), b = r(() => ti(e, t, o, {
		productId: i,
		exclude: n
	}), [
		e,
		t,
		o,
		i,
		n
	]), x = (e) => {
		let t = (e.product_ids ?? []).filter((e) => e !== i).length;
		return t === 0 ? "ще ніде не питають" : ci(t, _);
	}, S = y.filter((e) => si(e, v)).sort((e, t) => (t.product_ids?.length ?? 0) - (e.product_ids?.length ?? 0) || e.name.localeCompare(t.name, "uk")), C = new Set(b.map((e) => e.group.id)), w = v.length === 0 && b.length > 0, T = w ? S.filter((e) => !C.has(e.id)) : S, E = r(() => t.filter((e) => e.is_active && e.id !== i && (e.modifier_group_ids?.length ?? 0) > 0).sort((e, t) => e.name.localeCompare(t.name, "uk")), [t, i]), D = r(() => new Map(e.map((e) => [e.id, e])), [e]), k = E.filter((e) => ni(e.name, v)).slice(0, 40);
	function A(e) {
		g((t) => t.includes(e) ? t.filter((t) => t !== e) : [...t, e]);
	}
	return /* @__PURE__ */ L(P, {
		title: "Додати модифікатор",
		description: s ? "Що каса спитає про цю страву: молоко, соус, просмаження, гарнір." : "Що каса спитає про цей товар при продажу.",
		size: "lg",
		onClose: u,
		onSubmit: (e) => {
			e.preventDefault(), d === "groups" && h.length > 0 && c(h);
		},
		testId: "modifier-picker",
		footer: /* @__PURE__ */ R(I, { children: [
			/* @__PURE__ */ R("button", {
				type: "button",
				className: "sq-btn-quiet mr-auto",
				onClick: () => l(d === "groups" ? p.trim() : ""),
				"data-testid": "modifier-picker-create",
				children: [/* @__PURE__ */ L(O, { size: 18 }), "Створити новий"]
			}),
			/* @__PURE__ */ L("button", {
				type: "button",
				className: "sq-btn-quiet",
				onClick: u,
				children: "Скасувати"
			}),
			d === "groups" && /* @__PURE__ */ L("button", {
				type: "submit",
				className: "pos-btn-primary min-h-11 px-6 rounded-sq text-[15px] disabled:opacity-50",
				disabled: h.length === 0,
				"data-testid": "modifier-picker-add",
				children: h.length > 0 ? `Додати (${h.length})` : "Додати"
			})
		] }),
		children: /* @__PURE__ */ R("div", {
			className: "space-y-4 pb-3",
			children: [
				/* @__PURE__ */ R("div", {
					className: "flex flex-wrap items-center gap-3",
					children: [/* @__PURE__ */ R("div", {
						className: "relative flex-1 min-w-[12rem]",
						children: [/* @__PURE__ */ L(ne, {
							size: 18,
							className: "absolute left-3 top-1/2 -translate-y-1/2 text-sq-muted pointer-events-none"
						}), /* @__PURE__ */ L("input", {
							className: "sq-input !pl-9",
							placeholder: d === "groups" ? "Пошук: «молоко», «вівсяне», «соус»…" : `Назва ${s ? "страви" : "товару"}…`,
							"aria-label": "Пошук",
							value: p,
							onChange: (e) => m(e.target.value),
							"data-testid": "modifier-picker-search"
						})]
					}), E.length > 0 && /* @__PURE__ */ L(re, {
						ariaLabel: "Що шукати",
						value: d,
						options: [{
							value: "groups",
							label: "Модифікатори",
							testId: "modifier-picker-mode-groups"
						}, {
							value: "copy",
							label: s ? "Як у страві…" : "Як у товарі…",
							testId: "modifier-picker-mode-copy"
						}],
						onChange: (e) => {
							f(e), m("");
						}
					})]
				}),
				d === "groups" && /* @__PURE__ */ R(I, { children: [
					w && /* @__PURE__ */ R("section", {
						className: "space-y-2",
						"data-testid": "modifier-picker-suggested",
						children: [/* @__PURE__ */ R("p", {
							className: "text-[13px] font-semibold text-sq-secondary",
							children: [
								"Питають схожі ",
								s ? "страви" : "товари",
								" — з тими самими мітками"
							]
						}), /* @__PURE__ */ L("ul", {
							className: "space-y-2",
							children: b.map((e) => /* @__PURE__ */ L(au, {
								group: e.group,
								on: h.includes(e.group.id),
								note: `питають ${e.asking} з ${e.outOf} схожих · ${x(e.group)}`,
								onToggle: () => A(e.group.id)
							}, e.group.id))
						})]
					}),
					T.length > 0 && /* @__PURE__ */ R("section", {
						className: "space-y-2",
						children: [w && /* @__PURE__ */ L("p", {
							className: "text-[13px] font-semibold text-sq-secondary",
							children: "Усі інші"
						}), /* @__PURE__ */ L("ul", {
							className: "space-y-2",
							children: T.map((e) => /* @__PURE__ */ L(au, {
								group: e,
								on: h.includes(e.id),
								note: x(e),
								onToggle: () => A(e.id)
							}, e.id))
						})]
					}),
					S.length === 0 && /* @__PURE__ */ R("div", {
						className: "py-6 text-center space-y-3",
						"data-testid": "modifier-picker-empty",
						children: [/* @__PURE__ */ L("p", {
							className: "text-[15px] text-sq-secondary",
							children: y.length === 0 ? e.length === 0 ? "Ще жодного модифікатора. Створіть перший — потім він знадобиться й іншим позиціям." : "Усі модифікатори вже додано до цієї картки." : `Нічого не знайдено за «${p.trim()}».`
						}), /* @__PURE__ */ R("button", {
							type: "button",
							className: "pos-btn-primary min-h-11 px-5 rounded-sq text-[15px] gap-1.5",
							onClick: () => l(p.trim()),
							"data-testid": "modifier-picker-create-named",
							children: [/* @__PURE__ */ L(O, { size: 18 }), p.trim() ? `Створити «${p.trim()}»` : "Створити модифікатор"]
						})]
					})
				] }),
				d === "copy" && /* @__PURE__ */ R("section", {
					className: "space-y-2",
					"data-testid": "modifier-picker-donors",
					children: [/* @__PURE__ */ R("p", {
						className: "text-[13px] text-sq-muted",
						children: [
							"Оберіть ",
							s ? "страву" : "товар",
							" — ця картка питатиме те саме й у тому самому порядку."
						]
					}), /* @__PURE__ */ R("ul", {
						className: "space-y-2",
						children: [k.map((e) => {
							let t = (e.modifier_group_ids ?? []).map((e) => D.get(e)?.name).filter((e) => !!e), r = (e.modifier_group_ids ?? []).filter((e) => !n.includes(e) && D.has(e));
							return /* @__PURE__ */ L("li", { children: /* @__PURE__ */ R("button", {
								type: "button",
								disabled: r.length === 0,
								onClick: () => c(r),
								"data-testid": `modifier-donor-${e.id}`,
								className: "w-full text-left flex items-center gap-3 p-3 rounded-xl ring-1 ring-inset ring-sq-divider hover:bg-sq-sidebar disabled:opacity-50 disabled:hover:bg-transparent",
								children: [/* @__PURE__ */ R("span", {
									className: "min-w-0 flex-1",
									children: [/* @__PURE__ */ L("span", {
										className: "block text-[15px] font-semibold text-sq-text truncate",
										children: e.name
									}), /* @__PURE__ */ L("span", {
										className: "block text-[14px] text-sq-secondary truncate",
										children: t.join(" · ")
									})]
								}), /* @__PURE__ */ L("span", {
									className: "h-[22px] px-2 rounded-md text-xs font-medium inline-flex items-center whitespace-nowrap shrink-0 bg-sq-blue/10 text-sq-blue-press",
									children: r.length === 0 ? "уже додано" : `+${r.length}`
								})]
							}) }, e.id);
						}), k.length === 0 && /* @__PURE__ */ L("li", {
							className: "py-6 text-center text-[15px] text-sq-secondary",
							children: "Нічого не знайдено."
						})]
					})]
				})
			]
		})
	});
}
// src/modules/products/components/ProductModifiers.tsx
function su({ groups: e, products: t, value: n, onChange: i, productId: o, productName: s, tagIds: c, options: l, dish: u, onGroupSaved: d }) {
	let [f, p] = a(null), m = W(u), h = r(() => new Map(e.map((e) => [e.id, e])), [e]), g = r(() => ti(e, t, c, {
		productId: o,
		exclude: n
	}).slice(0, 4), [
		e,
		t,
		c,
		o,
		n
	]);
	function _(e, t) {
		let r = e + t;
		if (r < 0 || r >= n.length) return;
		let a = [...n];
		[a[e], a[r]] = [a[r], a[e]], i(a);
	}
	function v(e) {
		let n = H(e, t).filter((e) => e.id !== o);
		return {
			count: n.length,
			names: n.map((e) => e.name)
		};
	}
	return /* @__PURE__ */ R("div", {
		className: "space-y-3",
		"data-testid": "product-modifiers",
		children: [
			n.length === 0 && /* @__PURE__ */ L("p", {
				className: "text-[15px] text-sq-muted leading-relaxed",
				children: u ? "Каса нічого не питає про цю страву. Додайте «Молоко», «Соус» чи «Просмаження» — касир обере відповідь одним дотиком." : "Каса нічого не питає про цей товар."
			}),
			/* @__PURE__ */ L("ol", {
				className: "space-y-2",
				children: n.map((e, t) => {
					let r = h.get(e);
					if (!r) return /* @__PURE__ */ R("li", {
						className: "flex items-center justify-between gap-2 p-3 rounded-xl ring-1 ring-inset ring-sq-divider text-[15px] text-sq-muted",
						children: ["Модифікатор видалено", /* @__PURE__ */ L("button", {
							type: "button",
							className: "w-9 h-9 grid place-items-center rounded-full text-sq-secondary hover:bg-sq-empty",
							"aria-label": "Прибрати",
							onClick: () => i(n.filter((t) => t !== e)),
							children: /* @__PURE__ */ L(E, { size: 18 })
						})]
					}, e);
					let a = v(r), o = ai(r, 5);
					return /* @__PURE__ */ R("li", {
						className: "rounded-xl bg-sq-surface ring-1 ring-inset ring-sq-divider p-3 flex flex-wrap items-start gap-x-3 gap-y-1.5",
						"data-testid": `product-modifier-${e}`,
						children: [
							/* @__PURE__ */ L("span", {
								className: "mt-0.5 min-w-5 h-5 px-1 rounded-full bg-sq-blue text-white text-[11px] font-semibold tabular-nums grid place-items-center shrink-0",
								children: t + 1
							}),
							/* @__PURE__ */ R("div", {
								className: "min-w-0 flex-1 basis-52",
								children: [
									/* @__PURE__ */ R("p", {
										className: "flex flex-wrap items-baseline gap-x-2 leading-snug",
										children: [/* @__PURE__ */ L("span", {
											className: "text-[15px] font-semibold text-sq-text",
											children: r.name
										}), /* @__PURE__ */ L("span", {
											className: "text-[13px] text-sq-muted",
											children: G(r)
										})]
									}),
									/* @__PURE__ */ L("p", {
										className: "mt-0.5 text-[14px] text-sq-secondary leading-snug",
										children: o || /* @__PURE__ */ L("span", {
											className: "text-amber-700",
											children: "Немає відповідей — каса не спитає"
										})
									}),
									/* @__PURE__ */ R("p", {
										className: "mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1",
										children: [!r.is_active && /* @__PURE__ */ L("span", {
											className: "h-[22px] px-2 rounded-md text-xs font-medium inline-flex items-center whitespace-nowrap bg-amber-50 text-amber-800",
											children: "вимкнено — каса не питає"
										}), /* @__PURE__ */ L("span", {
											className: "text-[13px] text-sq-muted",
											children: a.count === 0 ? "лише тут" : `ще ${ci(a.count, m)}`
										})]
									})
								]
							}),
							/* @__PURE__ */ R("div", {
								className: "ml-auto flex items-center gap-0.5",
								children: [
									/* @__PURE__ */ R("button", {
										type: "button",
										className: "min-h-9 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-[14px] font-semibold text-sq-blue hover:bg-sq-sidebar",
										onClick: () => p({
											kind: "edit",
											group: r
										}),
										"data-testid": `product-modifier-edit-${e}`,
										children: [/* @__PURE__ */ L(w, { size: 16 }), "Відповіді й ціни"]
									}),
									n.length > 1 && /* @__PURE__ */ R(I, { children: [/* @__PURE__ */ L("button", {
										type: "button",
										className: "w-9 h-9 grid place-items-center rounded-lg text-sq-secondary hover:bg-sq-sidebar disabled:opacity-25",
										"aria-label": `«${r.name}» питати раніше`,
										disabled: t === 0,
										onClick: () => _(t, -1),
										"data-testid": `product-modifier-up-${e}`,
										children: /* @__PURE__ */ L(k, { size: 18 })
									}), /* @__PURE__ */ L("button", {
										type: "button",
										className: "w-9 h-9 grid place-items-center rounded-lg text-sq-secondary hover:bg-sq-sidebar disabled:opacity-25",
										"aria-label": `«${r.name}» питати пізніше`,
										disabled: t === n.length - 1,
										onClick: () => _(t, 1),
										"data-testid": `product-modifier-down-${e}`,
										children: /* @__PURE__ */ L(te, { size: 18 })
									})] }),
									/* @__PURE__ */ L("button", {
										type: "button",
										className: "w-9 h-9 grid place-items-center rounded-lg text-sq-secondary hover:bg-sq-sidebar",
										"aria-label": `Прибрати «${r.name}»`,
										onClick: () => i(n.filter((t) => t !== e)),
										"data-testid": `product-modifier-remove-${e}`,
										children: /* @__PURE__ */ L(E, { size: 18 })
									})
								]
							})
						]
					}, e);
				})
			}),
			g.length > 0 && /* @__PURE__ */ R("div", {
				className: "space-y-1.5",
				"data-testid": "product-modifier-suggestions",
				children: [/* @__PURE__ */ R("p", {
					className: "text-[13px] text-sq-muted",
					children: [
						"Схожі ",
						u ? "страви" : "товари",
						" питають:"
					]
				}), /* @__PURE__ */ L("div", {
					className: "flex flex-wrap gap-2",
					children: g.map((e) => /* @__PURE__ */ R("button", {
						type: "button",
						title: ai(e.group, 6),
						className: "inline-flex items-center gap-1 min-h-9 pl-2 pr-3 rounded-[10px] bg-sq-surface ring-1 ring-inset ring-sq-divider text-[15px] font-medium text-sq-text hover:bg-sq-sidebar",
						onClick: () => i([...n, e.group.id]),
						"data-testid": `product-modifier-suggest-${e.group.id}`,
						children: [/* @__PURE__ */ L(O, {
							size: 16,
							className: "text-sq-blue"
						}), e.group.name]
					}, e.group.id))
				})]
			}),
			/* @__PURE__ */ R("button", {
				type: "button",
				className: "min-h-11 px-4 rounded-[10px] inline-flex items-center justify-center gap-1.5 text-[15px] font-semibold text-sq-blue ring-1 ring-inset ring-sq-divider bg-sq-surface hover:bg-sq-sidebar",
				onClick: () => p(e.length === 0 ? {
					kind: "create",
					name: ""
				} : { kind: "picker" }),
				"data-testid": "product-modifier-add",
				children: [/* @__PURE__ */ L(O, { size: 18 }), e.length === 0 ? "Новий модифікатор" : "Додати модифікатор"]
			}),
			f?.kind === "picker" && /* @__PURE__ */ L(ou, {
				groups: e,
				products: t,
				attached: n,
				productId: o,
				tagIds: c,
				dish: u,
				onAdd: (e) => {
					i([...n, ...e.filter((e) => !n.includes(e))]), p(null);
				},
				onCreate: (e) => p({
					kind: "create",
					name: e
				}),
				onClose: () => p(null)
			}),
			f?.kind === "create" && /* @__PURE__ */ L(dr, {
				group: null,
				initialName: f.name,
				options: l,
				dish: u,
				onSaved: (e) => {
					d(e), i([...n, e.id]), p(null);
				},
				onClose: () => p(null)
			}),
			f?.kind === "edit" && /* @__PURE__ */ L(dr, {
				group: f.group,
				options: l,
				dish: u,
				others: v(f.group),
				fork: { productName: s },
				onSaved: (e, t) => {
					d(e), t === "forked" && i(n.map((t) => t === f.group.id ? e.id : t)), p(null);
				},
				onClose: () => p(null)
			})
		]
	});
}
// src/modules/products/components/RecipeSection.tsx
function cu(e, t) {
	let n = [];
	for (let r of e) if (r.is_active && r.id !== t && r.kind === "composite") for (let e of r.variants) e.is_active && e.components?.length && n.push({
		key: `v${e.id}`,
		title: e.label ? `${r.name} · ${e.label}` : r.name,
		sibling: !1,
		components: e.components.map(nt)
	});
	return n.sort((e, t) => e.title.localeCompare(t.title, "uk"));
}
function lu({ draft: e, productId: n, products: o, options: s, costs: c, units: l, dish: u, onPatchDraft: d, onPatchVariant: f, onProductCreated: p, onSetCost: m }) {
	let [h, g] = a(null), [_] = dn(), v = S((e) => e.auth?.store.name ?? ""), { print: y, portal: b } = un(), C = r(() => cu(o, n), [o, n]), w = u ? "Рецепт" : "Склад", T = i(null);
	if (t(() => {
		window.location.hash === "#recipe" && T.current?.scrollIntoView?.({ block: "start" });
	}, []), e.shape === "") return /* @__PURE__ */ R("section", {
		ref: T,
		id: "recipe",
		className: "space-y-3 scroll-mt-6",
		"data-testid": "recipe-section",
		children: [
			/* @__PURE__ */ L(M, { title: w }),
			/* @__PURE__ */ L("p", {
				className: "text-[15px] text-sq-muted leading-relaxed",
				children: u ? "У страви немає рецепта: продаж нічого не списує зі складу, а собівартість невідома." : "Товар продається як є, без складників."
			}),
			/* @__PURE__ */ R("button", {
				type: "button",
				className: "min-h-11 px-4 rounded-[10px] inline-flex items-center gap-1.5 text-[15px] font-semibold text-sq-blue ring-1 ring-inset ring-sq-divider bg-sq-surface hover:bg-sq-sidebar",
				onClick: () => d({ shape: "derived" }),
				"data-testid": "recipe-start",
				children: [/* @__PURE__ */ L(O, { size: 18 }), u ? "Додати рецепт" : "Додати склад"]
			})
		]
	});
	let E = e.variants, D = E.find((e) => e.id === h) ?? E[0];
	if (!D) return null;
	let k = E.filter((e) => e.id !== D.id && e.components.length > 0).map((e) => ({
		key: `s${e.id}`,
		title: tr(e),
		sibling: !0,
		components: e.components
	})), A = (e) => {
		if (e.components.length === 0) return "немає рецепта";
		let t = tt(at(c, e.components, e.id, ct(e.recipeYield) ?? 1), x(e.price));
		return t == null ? "собівартість невідома" : rt(t);
	};
	return /* @__PURE__ */ R("section", {
		ref: T,
		id: "recipe",
		className: "space-y-3 scroll-mt-6",
		"data-testid": "recipe-section",
		children: [
			/* @__PURE__ */ L(M, { title: w }),
			/* @__PURE__ */ R("div", {
				className: "flex flex-wrap items-center gap-x-4 gap-y-2",
				children: [/* @__PURE__ */ L(re, {
					ariaLabel: "Коли збирається",
					value: e.shape,
					options: [{
						value: "derived",
						label: "Збираємо, коли продаємо",
						testId: "recipe-mode-derived"
					}, {
						value: "own",
						label: "Робимо наперед",
						testId: "recipe-mode-own"
					}],
					onChange: (e) => d({ shape: e })
				}), /* @__PURE__ */ L("span", {
					className: "text-[13px] text-sq-muted",
					children: z(e.shape)
				})]
			}),
			E.length > 1 && /* @__PURE__ */ L("div", {
				className: "flex flex-wrap gap-2",
				role: "tablist",
				"aria-label": "Розмір",
				children: E.map((e) => {
					let t = e.id === D.id;
					return /* @__PURE__ */ R("button", {
						type: "button",
						role: "tab",
						"aria-selected": t,
						onClick: () => g(e.id),
						"data-testid": `recipe-tab-${e.id}`,
						className: `min-h-11 px-3.5 rounded-[10px] text-left ${t ? "bg-sq-blue/[0.08] ring-2 ring-inset ring-sq-blue" : "bg-sq-surface ring-1 ring-inset ring-sq-divider hover:bg-sq-sidebar"}`,
						children: [/* @__PURE__ */ L("span", {
							className: `block text-[15px] ${t ? "font-semibold text-sq-blue" : "font-medium text-sq-text"}`,
							children: tr(e)
						}), /* @__PURE__ */ L("span", {
							className: "block text-[12px] text-sq-muted tabular-nums",
							children: A(e)
						})]
					}, e.id);
				})
			}),
			/* @__PURE__ */ L(et, {
				value: D.components,
				options: s,
				onChange: (e) => f(D.id, { components: e }),
				money: {
					index: c,
					priceCents: x(D.price),
					targetBps: _,
					selfId: D.id,
					onSetCost: m
				},
				create: {
					units: l,
					onCreated: p
				},
				sources: [...k, ...C],
				cardHref: U,
				losses: u,
				batch: u ? {
					value: D.recipeYield ?? "",
					unit: D.unit,
					onChange: (e) => f(D.id, { recipeYield: e })
				} : void 0,
				onPrint: () => y(rn({
					store: v,
					title: e.name.trim(),
					size: D.label,
					components: D.components,
					index: c,
					batch: {
						amount: ct(D.recipeYield) ?? 1,
						unit: D.unit
					}
				})),
				emptyText: u ? "Рецепт порожній. Додайте складники — без них страву не продати." : "Порожньо. Складений товар без складу продати не можна."
			}, D.id),
			b
		]
	});
}
// src/modules/products/components/siteLabels.ts
var uu = [
	"new",
	"hit",
	"recommended"
];
// src/modules/products/components/TechCardLine.tsx
function du({ card: e }) {
	if (!e) return null;
	let t = an(e);
	return /* @__PURE__ */ R("p", {
		className: "text-[13px] text-sq-secondary",
		children: [
			"Собівартість: ",
			/* @__PURE__ */ L("strong", {
				className: "font-semibold text-sq-text tabular-nums",
				children: g(e.cost_cents)
			}),
			" · food cost: ",
			t ? /* @__PURE__ */ R("span", { children: [
				"— (",
				t,
				")"
			] }) : /* @__PURE__ */ L("strong", {
				className: "font-semibold text-sq-text tabular-nums",
				children: rt(e.food_cost_bps)
			}),
			" · за останніми цінами закупівлі"
		]
	});
}
// src/modules/products/components/ProductSide.tsx
function ed({ checked: e, onChange: t }) {
	return /* @__PURE__ */ R("label", {
		className: "flex items-start gap-2.5 text-[15px] text-sq-text cursor-pointer sm:col-span-2",
		children: [/* @__PURE__ */ L("input", {
			type: "checkbox",
			className: `${N} mt-1`,
			checked: e,
			onChange: (e) => t(e.target.checked)
		}), /* @__PURE__ */ R("span", { children: ["Продається на касі", /* @__PURE__ */ L("span", {
			className: "block text-[13px] text-sq-muted",
			children: "Вимкніть для інгредієнта чи заготовки: склад і рецепти його бачать, екран продажу — ні"
		})] })]
	});
}
function td({ checked: e, onChange: t }) {
	return /* @__PURE__ */ R("label", {
		className: "flex items-start gap-2.5 text-[15px] text-sq-text cursor-pointer sm:col-span-2",
		children: [/* @__PURE__ */ L("input", {
			type: "checkbox",
			className: `${N} mt-1`,
			checked: e,
			onChange: (e) => t(e.target.checked),
			"data-testid": "till-home"
		}), /* @__PURE__ */ R("span", { children: ["На головному екрані каси", /* @__PURE__ */ L("span", {
			className: "block text-[13px] text-sq-muted",
			children: "Касир побачить товар одразу, без папок. Поки нічого не позначено, там товари, що продаються найчастіше"
		})] })]
	});
}
function nd({ checked: e, onChange: t }) {
	return /* @__PURE__ */ R("label", {
		className: "flex items-start gap-2.5 text-[15px] text-sq-text cursor-pointer sm:col-span-2",
		children: [/* @__PURE__ */ L("input", {
			type: "checkbox",
			className: `${N} mt-1`,
			checked: e,
			onChange: (e) => t(e.target.checked)
		}), /* @__PURE__ */ R("span", { children: ["Не показувати в QR-меню", /* @__PURE__ */ L("span", {
			className: "block text-[13px] text-sq-muted",
			children: "Для коркового збору, пакета чи депозиту: касир і офіціант додають його в чек, а гість у меню не бачить"
		})] })]
	});
}
function rd({ checked: e, onChange: t }) {
	return /* @__PURE__ */ R("label", {
		className: "flex items-start gap-2.5 text-[15px] text-sq-text cursor-pointer sm:col-span-2",
		children: [/* @__PURE__ */ L("input", {
			type: "checkbox",
			className: `${N} mt-1`,
			checked: e,
			onChange: (e) => t(e.target.checked)
		}), /* @__PURE__ */ R("span", { children: ["Не показувати на сайті", /* @__PURE__ */ L("span", {
			className: "block text-[13px] text-sq-muted",
			children: "Товар продається на касі, але покупці в інтернет-магазині його не бачать"
		})] })]
	});
}
function id({ value: e, onPatch: t }) {
	let n = e.sellable && !e.onlineHidden, r = e.menuLabels.some((e) => uu.includes(e));
	return !n && !r ? null : /* @__PURE__ */ L(ll, {
		value: e.menuLabels,
		onChange: (e) => t({ menuLabels: e }),
		codes: uu,
		title: "Позначки",
		hint: n ? /* @__PURE__ */ L(I, { children: "«Новинка» і «Хіт» — значки на картці товару, «Рекомендуємо» — добірка на головній, коли так позначено щонайменше 4 товари в наявності. Ставите й знімаєте їх ви самі." }) : /* @__PURE__ */ L("span", {
			className: "text-amber-700",
			"data-testid": "site-labels-unseen",
			children: e.sellable ? "Товар не показується на сайті, тож цих позначок ніхто не бачить. Зніміть їх або поверніть товар на сайт." : "Товар не продається на касі, тож на сайті його немає і цих позначок ніхто не бачить. Зніміть їх."
		})
	});
}
function ad({ value: e, choices: t, onChange: n }) {
	let r = t.some((t) => t.registerNo === e);
	return /* @__PURE__ */ R("label", {
		className: "block sm:col-span-2",
		children: [
			/* @__PURE__ */ L("span", {
				className: F,
				children: "Каса"
			}),
			/* @__PURE__ */ R("select", {
				className: "mt-1 w-full min-h-11 rounded-[10px] bg-sq-surface ring-1 ring-inset ring-sq-divider px-3 text-[15px] text-sq-text",
				value: e,
				onChange: (e) => n(Number(e.target.value)),
				"data-testid": "product-fiscal-register",
				children: [t.map((e) => /* @__PURE__ */ L("option", {
					value: e.registerNo,
					children: e.label
				}, e.registerNo)), !r && /* @__PURE__ */ R("option", {
					value: e,
					children: [
						"Каса ",
						e,
						" (вимкнена — продається через касу 1)"
					]
				})]
			}),
			/* @__PURE__ */ L("span", {
				className: "block mt-1 text-[13px] text-sq-muted",
				children: "Через яку касу пробивається: усе підакцизне (алкоголь, пиво) — на касу ФОП, що має ліцензію"
			})
		]
	});
}
function od({ value: e, onPatch: t, fiscalOn: n = !0 }) {
	return /* @__PURE__ */ R("div", {
		className: "space-y-3",
		"data-testid": "product-excise",
		children: [/* @__PURE__ */ R("label", {
			className: "flex items-start gap-2.5 text-[15px] text-sq-text cursor-pointer",
			children: [/* @__PURE__ */ L("input", {
				type: "checkbox",
				className: `${N} mt-1`,
				checked: e.fiscalExcise,
				onChange: (e) => t({ fiscalExcise: e.target.checked }),
				"data-testid": "product-excise-flag"
			}), /* @__PURE__ */ R("span", { children: ["Підакцизний (алкоголь, пиво, тютюн)", /* @__PURE__ */ L("span", {
				className: "block text-[13px] text-sq-muted",
				"data-testid": "product-excise-hint",
				children: n ? "У чеку — рядок акцизу 5 %. Підакцизне пробивається касою ФОП, що має ліцензію" : "Рядок акцизу 5 % з'явиться у фіскальному чеку, коли ввімкнете ПРРО на екрані «Фіскалізація». Марки й розлив каса веде вже зараз"
			})] })]
		}), e.fiscalExcise && /* @__PURE__ */ R(I, { children: [/* @__PURE__ */ R("label", {
			className: "block",
			children: [
				/* @__PURE__ */ L("span", {
					className: "text-[13px] font-semibold text-sq-secondary",
					children: "УКТ ЗЕД"
				}),
				/* @__PURE__ */ L("input", {
					className: "mt-1 w-full min-h-11 rounded-[10px] bg-sq-surface ring-1 ring-inset ring-sq-divider px-3 text-[15px] tabular-nums",
					inputMode: "numeric",
					placeholder: "2208601100",
					value: e.uktzed,
					onChange: (e) => t({ uktzed: e.target.value.replace(/[^\d\s]/g, "") }),
					"data-testid": "product-uktzed"
				}),
				/* @__PURE__ */ L("span", {
					className: "block mt-1 text-[13px] text-sq-muted",
					children: "Від 4 до 10 цифр, з накладної постачальника"
				})
			]
		}), /* @__PURE__ */ R("label", {
			className: "flex items-start gap-2.5 text-[15px] text-sq-text cursor-pointer",
			children: [/* @__PURE__ */ L("input", {
				type: "checkbox",
				className: "w-4 h-4 shrink-0 accent-[rgb(var(--sq-blue-rgb))] mt-1",
				checked: e.excisePerUnit,
				onChange: (e) => t({ excisePerUnit: e.target.checked }),
				"data-testid": "product-excise-per-unit"
			}), /* @__PURE__ */ R("span", { children: ["Марка на кожну одиницю (ціла пляшка)", /* @__PURE__ */ L("span", {
				className: "block text-[13px] text-sq-muted",
				children: "Касир чи офіціант сканує акцизну марку кожної пляшки — її номер іде в чек. Для розливу не ставте"
			})] })]
		})] })]
	});
}
function sd({ value: e, onPatch: t, flatTags: n, groups: r, products: i = [], productId: a, modifierOptions: o = [], dish: s = !0, onGroupSaved: c, showModifiers: l = !0, techCards: u, variants: d, askMenuHidden: f = !1, askOnlineHidden: p = !1, askSiteLabels: m = !1, askTillHome: h = !1, registers: g = [], askExcise: _ = !1, fiscalOn: v = !0, corkage: y = !1 }) {
	let b = (d ?? []).filter((e) => u?.has(e.id)), x = ue();
	return /* @__PURE__ */ R("div", {
		className: "space-y-7",
		children: [
			/* @__PURE__ */ R("section", {
				className: "space-y-3",
				children: [
					/* @__PURE__ */ L(M, { title: x ? "QR-меню" : "На касі" }),
					y && /* @__PURE__ */ R("p", {
						className: "rounded-xl bg-sq-blue/[0.06] px-3.5 py-3 text-[14px] text-sq-secondary leading-snug",
						"data-testid": "corkage-note",
						children: [
							"Це ",
							/* @__PURE__ */ L("strong", {
								className: "font-semibold text-sq-text",
								children: "корковий збір"
							}),
							" закладу. Його ціну гість бачить у QR-меню під назвою закладу — змінюйте тут або на сторінці «QR-меню», це одне число."
						]
					}),
					!x && /* @__PURE__ */ L(ed, {
						checked: e.sellable,
						onChange: (e) => t({ sellable: e })
					}),
					h && e.sellable && /* @__PURE__ */ L(td, {
						checked: e.tillHome,
						onChange: (e) => t({ tillHome: e })
					}),
					f && /* @__PURE__ */ L(nd, {
						checked: e.menuHidden,
						onChange: (e) => t({ menuHidden: e })
					}),
					g.length > 1 && /* @__PURE__ */ L(ad, {
						value: e.fiscalRegister,
						choices: g,
						onChange: (e) => t({ fiscalRegister: e })
					}),
					_ && /* @__PURE__ */ L(od, {
						value: e,
						onPatch: t,
						fiscalOn: v
					})
				]
			}),
			p && /* @__PURE__ */ R("section", {
				className: "space-y-3",
				"data-testid": "product-site",
				children: [
					/* @__PURE__ */ L(M, { title: "На сайті" }),
					/* @__PURE__ */ L(rd, {
						checked: e.onlineHidden,
						onChange: (e) => t({ onlineHidden: e })
					}),
					m && /* @__PURE__ */ L(id, {
						value: e,
						onPatch: t
					})
				]
			}),
			/* @__PURE__ */ R("section", {
				className: "space-y-3",
				children: [/* @__PURE__ */ L(M, {
					title: "Мітки",
					count: e.tagIds.length || void 0
				}), /* @__PURE__ */ R("div", {
					className: "flex flex-wrap gap-2",
					children: [n.map((r) => {
						let i = e.tagIds.includes(r.id);
						return /* @__PURE__ */ R("label", {
							className: `inline-flex items-center gap-2 min-h-9 px-3 rounded-[10px] text-[15px] cursor-pointer transition-colors ${i ? "bg-sq-blue/[0.08] ring-1 ring-inset ring-sq-blue/40 text-sq-text font-medium" : "bg-sq-surface ring-1 ring-inset ring-sq-divider text-sq-text hover:bg-sq-sidebar"}`,
							children: [
								/* @__PURE__ */ L("input", {
									type: "checkbox",
									className: N,
									checked: i,
									onChange: () => function(n) {
										t({ tagIds: e.tagIds.includes(n) ? e.tagIds.filter((e) => e !== n) : [...e.tagIds, n] });
									}(r.id)
								}),
								/* @__PURE__ */ L(le, { color: r.color }),
								ce(n, r)
							]
						}, r.id);
					}), n.length === 0 && /* @__PURE__ */ L("span", {
						className: "text-[15px] text-sq-muted",
						children: "Немає міток"
					})]
				})]
			}),
			l && /* @__PURE__ */ R("section", {
				className: "space-y-3",
				children: [/* @__PURE__ */ L(M, {
					title: "Модифікатори",
					count: e.groupIds.length || void 0
				}), /* @__PURE__ */ L(su, {
					groups: r,
					products: i,
					value: e.groupIds,
					onChange: (e) => t({ groupIds: e }),
					productId: a,
					productName: e.name.trim(),
					tagIds: e.tagIds,
					options: o,
					dish: s,
					onGroupSaved: (e) => c?.(e)
				})]
			}),
			b.length > 0 && /* @__PURE__ */ R("section", {
				className: "space-y-2",
				children: [/* @__PURE__ */ L(M, { title: "Собівартість" }), b.map((e) => /* @__PURE__ */ R("div", {
					className: "space-y-0.5",
					children: [b.length > 1 && /* @__PURE__ */ L("p", {
						className: "text-[13px] font-semibold text-sq-secondary",
						children: tr(e)
					}), /* @__PURE__ */ L(du, { card: u?.get(e.id) })]
				}, e.id))]
			})
		]
	});
}
// src/modules/products/components/ProductHistory.tsx
var cd = 5;
function ld({ productId: e, version: n }) {
	let [r, i] = a(null);
	return t(() => {
		let t = !0;
		return ur({
			entity: "product",
			entityId: e,
			limit: cd
		}).then((e) => {
			t && i(e && Array.isArray(e.changes) ? e : null);
		}).catch(() => {
			t && i(null);
		}), () => {
			t = !1;
		};
	}, [e, n]), !r || r.changes.length === 0 ? null : /* @__PURE__ */ R("section", {
		className: "mt-10 max-w-3xl",
		"data-testid": "product-history",
		children: [/* @__PURE__ */ L(M, {
			title: "Історія змін",
			count: r.total,
			action: r.total > r.changes.length ? /* @__PURE__ */ L(s, {
				to: `/admin/products/history?product=${e}`,
				children: "Уся історія"
			}) : void 0
		}), /* @__PURE__ */ L(cr, {
			rows: r.changes,
			showName: !1
		})]
	});
}
// src/modules/products/components/BottleField.tsx
function ud({ value: e, unit: t, pack: n, excise: r, onChange: i }) {
	let a = Number(n.qty), o = e.trim() === "" && Number.isInteger(a) && a > 0 && /пляш/i.test(n.label) ? a : null, s = e.trim() === "" ? null : t === "мл" ? !r.on || r.uktzed.trim() === "" ? "Позначте товар підакцизним і вкажіть код УКТ ЗЕД — без них картку не збережуть" : r.perUnit ? "Товар із маркою на кожну одиницю продається цілими пляшками і не наливається" : null : "Лише для товару, який рахують у мл";
	return /* @__PURE__ */ R("div", {
		className: "space-y-2",
		"data-testid": "variant-bottle",
		children: [
			/* @__PURE__ */ L("p", {
				className: "sq-section-label",
				children: "Розлив з пляшки за маркою"
			}),
			/* @__PURE__ */ R("label", {
				className: "flex flex-col gap-1.5 sm:max-w-[50%]",
				children: [/* @__PURE__ */ L("span", {
					className: "text-[13px] font-medium text-sq-secondary",
					children: "Пляшка за маркою, мл"
				}), /* @__PURE__ */ L("input", {
					type: "number",
					min: 1,
					max: 1e5,
					inputMode: "numeric",
					placeholder: "500",
					className: "sq-input tabular-nums",
					value: e,
					onChange: (e) => i(e.target.value),
					"data-testid": "variant-bottle-ml"
				})]
			}),
			o != null && /* @__PURE__ */ R("button", {
				type: "button",
				className: "text-[14px] font-semibold text-sq-blue",
				onClick: () => i(String(o)),
				"data-testid": "variant-bottle-from-pack",
				children: [
					"Як у фасуванні: ",
					o,
					" мл"
				]
			}),
			/* @__PURE__ */ L("p", {
				className: `text-[13px] ${s ? "text-amber-700" : "text-sq-muted"}`,
				children: s ?? (e.trim() === "" ? "Заповніть для алкоголю на розлив: каса попросить марку нової пляшки, коли налито стільки, скільки в ній є, і внесе марку в чек першої порції з неї." : "Склад і далі рахується в мл. Марку нової пляшки сканують на касі або в «Пляшках» на барі.")
			})
		]
	});
}
// src/modules/products/components/VariantDiscountEditor.tsx
function dd({ priceCents: e, compareAtCents: t, onChange: n }) {
	let [r, i] = a(""), [o, s] = a("");
	return /* @__PURE__ */ R("div", {
		className: "space-y-2",
		children: [
			/* @__PURE__ */ L("p", {
				className: F,
				children: "Знижка товару"
			}),
			t != null && t > e ? /* @__PURE__ */ R("p", {
				className: "text-[13px] text-sq-secondary tabular-nums",
				children: [
					"Стара: ",
					(t / 100).toFixed(2),
					" ₴ → нова: ",
					(e / 100).toFixed(2),
					" ₴",
					/* @__PURE__ */ L("button", {
						type: "button",
						className: "ml-2 text-sq-blue font-semibold",
						onClick: () => n(t, null),
						children: "Скинути знижку"
					})
				]
			}) : /* @__PURE__ */ L("p", {
				className: "text-[13px] text-sq-muted",
				children: "Без знижки"
			}),
			/* @__PURE__ */ R("div", {
				className: "flex flex-wrap gap-2 items-center",
				children: [
					/* @__PURE__ */ L("div", {
						className: "w-28",
						children: /* @__PURE__ */ L("input", {
							className: "sq-input tabular-nums",
							placeholder: "% знижки",
							"aria-label": "% знижки",
							value: r,
							onChange: (e) => i(e.target.value)
						})
					}),
					/* @__PURE__ */ L("button", {
						type: "button",
						className: "min-h-11 px-2 text-[15px] font-semibold text-sq-blue",
						onClick: () => {
							let a = Number(r);
							if (!Number.isFinite(a) || a <= 0 || a >= 100) return;
							let o = t ?? e;
							n(Math.round(o * (100 - a) / 100), o), i("");
						},
						children: "За %"
					}),
					/* @__PURE__ */ L("div", {
						className: "w-36",
						children: /* @__PURE__ */ L("input", {
							className: "sq-input tabular-nums",
							placeholder: "Нова ціна, грн",
							"aria-label": "Нова ціна, грн",
							value: o,
							onChange: (e) => s(e.target.value)
						})
					}),
					/* @__PURE__ */ L("button", {
						type: "button",
						className: "min-h-11 px-2 text-[15px] font-semibold text-sq-blue",
						onClick: () => {
							let r = x(o);
							r <= 0 || r >= e || (n(r, t ?? e), s(""));
						},
						children: "За новою ціною"
					})
				]
			})
		]
	});
}
// src/modules/products/components/VariantSheet.tsx
function ef({ variant: e, shape: t, vertical: n, colours: r, bottle: i, tagIds: o, onApply: s, onArchive: c, onClose: l }) {
	let u = ue(), [d, f] = a(e), [p, m] = a(null), h = (e) => f((t) => ({
		...t,
		...e
	})), g = oo(n, d.unit), _ = st(d.unit), v = t !== "", y = n.attributes.find((e) => e.key === "color" && e.type === "text"), b = y ? n.attributes.filter((e) => e.key !== "color") : n.attributes, S = d.attributes.color == null ? "" : String(d.attributes.color);
	function C(e) {
		let t = { ...d.attributes };
		e === "" ? delete t.color : t.color = e, h({ attributes: t });
	}
	return /* @__PURE__ */ L(P, {
		title: tr(e),
		description: "Зміни потраплять у картку після «Готово» і збережуться кнопкою «Зберегти».",
		onClose: l,
		onSubmit: function(e) {
			e.preventDefault(), x(d.price) <= 0 ? m("Вкажіть ціну") : s(d);
		},
		testId: "variant-sheet",
		footer: /* @__PURE__ */ R(I, { children: [
			/* @__PURE__ */ L("button", {
				type: "button",
				onClick: () => c(d),
				className: "mr-auto min-h-11 px-2 text-[15px] font-semibold text-red-600 hover:bg-red-50 rounded-lg",
				children: "Архівувати варіант"
			}),
			/* @__PURE__ */ L("button", {
				type: "button",
				onClick: l,
				className: "sq-btn-quiet",
				children: "Скасувати"
			}),
			/* @__PURE__ */ L("button", {
				type: "submit",
				className: "pos-btn-primary min-h-11 px-5 rounded-sq text-[15px]",
				children: "Готово"
			})
		] }),
		children: /* @__PURE__ */ R("div", {
			className: "space-y-5 py-1",
			children: [
				v && !u && /* @__PURE__ */ L("p", {
					className: "text-[13px] text-sq-muted",
					"data-testid": "variant-sheet-recipe-note",
					children: "Склад цього варіанта — у розділі «Рецепт» на картці, з цінами складників і собівартістю."
				}),
				/* @__PURE__ */ R("div", {
					className: "grid gap-3 sm:grid-cols-2",
					children: [y && /* @__PURE__ */ R("label", {
						className: "flex flex-col gap-1.5",
						children: [
							/* @__PURE__ */ L("span", {
								className: "text-[13px] font-semibold text-sq-secondary",
								children: y.label
							}),
							/* @__PURE__ */ L("input", {
								className: "sq-input",
								list: "variant-sheet-colours",
								placeholder: y.placeholder ?? y.label,
								value: S,
								onChange: (e) => C(e.target.value),
								onBlur: (e) => {
									let t = e.target.value.trim();
									t && C(ss(t, r));
								}
							}),
							/* @__PURE__ */ L("datalist", {
								id: "variant-sheet-colours",
								children: r.map((e) => /* @__PURE__ */ L("option", { value: e.name }, e.name))
							})
						]
					}), /* @__PURE__ */ L(ra, {
						className: "contents",
						schema: b,
						value: d.attributes,
						onChange: (e) => h({ attributes: e }),
						unit: u ? void 0 : {
							value: d.unit,
							options: n.units,
							onChange: (e) => h({ unit: e }),
							labels: so(n)
						}
					})]
				}),
				/* @__PURE__ */ R("div", {
					className: "grid gap-3 sm:grid-cols-2",
					children: [/* @__PURE__ */ R("label", {
						className: "flex flex-col gap-1.5",
						children: [
							/* @__PURE__ */ L("span", {
								className: F,
								children: co(g, d.unit)
							}),
							/* @__PURE__ */ L("input", {
								className: "sq-input tabular-nums",
								inputMode: "decimal",
								placeholder: co(g, d.unit),
								value: d.price,
								onChange: (e) => {
									m(null), h({ price: e.target.value });
								}
							}),
							p && /* @__PURE__ */ L("span", {
								className: "text-sm text-red-600",
								children: p
							})
						]
					}), u ? null : /* @__PURE__ */ R("label", {
						className: "flex flex-col gap-1.5",
						children: [/* @__PURE__ */ L("span", {
							className: F,
							"data-testid": "variant-cost-caption",
							children: _.per > 1 ? `Закупівельна ціна за 1 ${_.label}, грн` : "Закупівельна ціна, грн"
						}), /* @__PURE__ */ L("input", {
							className: "sq-input tabular-nums",
							inputMode: "decimal",
							placeholder: "Не вказано",
							value: d.cost,
							onChange: (e) => h({ cost: e.target.value })
						})]
					})]
				}),
				/* @__PURE__ */ L(dd, {
					priceCents: x(d.price),
					compareAtCents: d.compareAtCents,
					onChange: (e, t) => h({
						price: ut(e),
						compareAtCents: t
					})
				}),
				!u && /* @__PURE__ */ R("div", {
					className: "grid gap-3 sm:grid-cols-2",
					children: [/* @__PURE__ */ L(Z, {
						value: d.sku,
						onChange: (e) => h({ sku: e }),
						tagIds: o,
						caption: "Артикул (SKU)",
						captionClass: "text-[13px] font-semibold text-sq-secondary"
					}), /* @__PURE__ */ R("label", {
						className: "flex flex-col gap-1.5",
						children: [/* @__PURE__ */ L("span", {
							className: "text-[13px] font-semibold text-sq-secondary",
							children: "Штрихкод"
						}), /* @__PURE__ */ R("div", {
							className: "flex gap-2",
							children: [/* @__PURE__ */ L("input", {
								className: "sq-input tabular-nums min-w-0",
								inputMode: "numeric",
								value: d.barcode,
								onChange: (e) => h({ barcode: e.target.value })
							}), /* @__PURE__ */ L(io, { onGenerated: (e) => h({ barcode: e }) })]
						})]
					})]
				}),
				!u && /* @__PURE__ */ L(ao, {
					qty: d.pack.qty,
					label: d.pack.label,
					unit: d.unit,
					onChange: (e) => h({ pack: e })
				}),
				!u && (i?.excise.on && d.unit === "мл" || (d.bottleMl ?? "").trim() !== "") && /* @__PURE__ */ L(ud, {
					value: d.bottleMl ?? "",
					unit: d.unit,
					pack: d.pack,
					excise: i?.excise ?? {
						on: !0,
						perUnit: !1,
						uktzed: "-"
					},
					onChange: (e) => h({ bottleMl: e })
				}),
				!u && /* @__PURE__ */ R("p", {
					className: "text-[13px] text-sq-muted",
					children: [
						t === "derived" ? "Можна зібрати" : "Залишок",
						":",
						" ",
						/* @__PURE__ */ L("span", {
							className: "tabular-nums text-sq-secondary",
							children: lo(d.quantity, d.unit, g)
						}),
						t === "derived" ? " — рахується зі складників" : " — змінюється документами складу"
					]
				})
			]
		})
	});
}
// src/modules/products/components/SaleCodeField.tsx
var tf = {
	title: "Наступний код у вашій нумерації кодів продажу",
	group: "Серії кодів продажу",
	empty: "Поки жодного коду з номером — наберіть перший самі (наприклад A1), далі підкажемо наступний.",
	failed: "Не вдалося прочитати коди продажу. Спробуйте ще раз."
};
async function nf(e) {
	let t = e.length > 0 ? `?tag=${e.join(",")}` : "";
	return (await f.posRequest("get", `/variants/sale-code-series${t}`)).series;
}
function rf({ value: e, onChange: t, tagIds: n, caption: r = "Код продажу (ефір)", captionClass: i }) {
	return /* @__PURE__ */ L(Z, {
		value: e,
		onChange: t,
		tagIds: n,
		caption: r,
		captionClass: i,
		loadSeries: nf,
		words: tf
	});
}
// src/modules/products/lib/saleCodeRows.ts
function af(e) {
	return typeof e == "string" && e.trim() !== "" ? e.trim() : null;
}
function of(e) {
	let t = [];
	for (let n of e) {
		let e = af(n.attributes.color);
		e && !t.includes(e) && t.push(e);
	}
	return t;
}
function sf(e, t) {
	let n = Object.keys(e);
	if (n.length === 0) return { kind: "model" };
	if (n.length === 1 && n[0] === "color") return {
		kind: "colour",
		colour: e.color
	};
	let r = t.find((t) => function(e, t) {
		let n = Object.keys(e), r = Object.keys(t).filter((e) => af(t[e]) !== null);
		return n.length === r.length && n.every((n) => af(t[n]) === e[n]);
	}(e, t.attributes));
	return r ? {
		kind: "variant",
		variantId: r.id
	} : {
		kind: "custom",
		filter: e
	};
}
function cf(e, t) {
	switch (e.kind) {
		case "model": return {};
		case "colour": return { color: e.colour };
		case "custom": return e.filter;
		case "variant": {
			let n = t.find((t) => t.id === e.variantId), r = {};
			for (let [e, t] of Object.entries(n?.attributes ?? {})) {
				let n = af(t);
				n !== null && (r[e] = n);
			}
			return r;
		}
	}
}
function lf(e, t) {
	switch (e.kind) {
		case "model": return "Уся модель";
		case "colour": return e.colour;
		case "variant": return t.find((t) => t.id === e.variantId)?.label || "Варіант";
		case "custom": return Object.values(e.filter).join(" · ");
	}
}
function uf(e) {
	switch (e.kind) {
		case "model": return "model";
		case "colour": return `colour:${e.colour}`;
		case "variant": return `variant:${e.variantId}`;
		case "custom": return `custom:${JSON.stringify(e.filter)}`;
	}
}
function df(e, t) {
	let n = e.map((e) => {
		let n = sf(e.filter, t);
		return {
			key: uf(n),
			scope: n,
			code: e.code
		};
	}), r = n.some((e) => e.scope.kind === "model"), i = of(t);
	if (!r) for (let e of i) n.some((t) => t.scope.kind === "colour" && t.scope.colour === e) || n.push({
		key: `colour:${e}`,
		scope: {
			kind: "colour",
			colour: e
		},
		code: ""
	});
	return n.length === 0 && n.push({
		key: "model",
		scope: { kind: "model" },
		code: ""
	}), n;
}
function ep(e, t) {
	return e.filter((e) => e.code.trim() !== "").map((e) => ({
		code: e.code.trim(),
		filter: cf(e.scope, t)
	}));
}
// src/modules/products/components/SaleCodesSection.tsx
function tp(e) {
	let t = e?.response?.data;
	return typeof t?.error == "string" ? t.error : "Не вдалося зберегти коди. Спробуйте ще раз.";
}
function np({ productId: e, variants: n, tagIds: i }) {
	let [o, s] = a(null), [c, l] = a([]), [u, d] = a(!1), [p, m] = a(null), [h, g] = a(!1), _ = r(() => n.filter((e) => e.id > 0), [n]);
	t(() => {
		let t = !0;
		return f.posRequest("get", `/products/${e}/sale-codes`).then((e) => {
			if (!t) return;
			let n = e.codes.map(({ code: e, filter: t }) => ({
				code: e,
				filter: t
			}));
			s(n), l(df(n, _));
		}).catch(() => t && m("Не вдалося прочитати коди продажу.")), () => {
			t = !1;
		};
	}, [e]);
	let v = o !== null && function(e, t, n) {
		let r = (e) => e.map((e) => `${e.code.toUpperCase()}|${JSON.stringify(Object.entries(e.filter).sort())}`).sort().join("\n");
		return r(ep(e, n)) !== r(t);
	}(c, o, _), y = [
		{
			value: "model",
			label: "усієї моделі"
		},
		...of(_).map((e) => ({
			value: `colour:${e}`,
			label: `кольору «${e}»`
		})),
		..._.map((e) => ({
			value: `variant:${e.id}`,
			label: `варіанта «${e.label}»`
		}))
	].filter((e) => !c.some((t) => t.key === e.value));
	async function b() {
		if (!u) {
			d(!0), m(null), g(!1);
			try {
				let t = (await f.posRequest("put", `/products/${e}/sale-codes`, { codes: ep(c, _) })).codes.map(({ code: e, filter: t }) => ({
					code: e,
					filter: t
				}));
				s(t), l(df(t, _)), g(!0);
			} catch (e) {
				m(tp(e));
			} finally {
				d(!1);
			}
		}
	}
	return /* @__PURE__ */ R("section", {
		className: "space-y-3",
		"aria-label": "Коди продажу",
		children: [
			/* @__PURE__ */ L(M, {
				title: "Коди продажу (ефір)",
				count: o?.filter((e) => e.code).length || void 0
			}),
			/* @__PURE__ */ L("p", {
				className: "text-sm text-sq-secondary",
				children: "Код, який ви кажете в ефірі. Покупець пише його в коментарі разом із розміром — «A12 98»; код на колір покриває всі розміри цього кольору."
			}),
			o === null && !p ? /* @__PURE__ */ L("p", {
				className: "text-sm text-sq-muted",
				children: "Завантаження…"
			}) : /* @__PURE__ */ R(I, { children: [
				/* @__PURE__ */ L("ul", {
					className: "space-y-3",
					children: c.map((e) => /* @__PURE__ */ R("li", {
						className: "flex items-end gap-2",
						"data-testid": `sale-code-${e.key}`,
						children: [/* @__PURE__ */ L("div", {
							className: "min-w-0 flex-1",
							children: /* @__PURE__ */ L(rf, {
								value: e.code,
								onChange: (t) => l((n) => n.map((n) => n.key === e.key ? {
									...n,
									code: t
								} : n)),
								tagIds: i,
								caption: lf(e.scope, _),
								captionClass: "text-sm font-medium text-sq-text"
							})
						}), /* @__PURE__ */ L("button", {
							type: "button",
							className: "min-h-9 shrink-0 text-sm text-sq-secondary hover:text-red-600",
							onClick: () => l((t) => t.filter((t) => t.key !== e.key)),
							"aria-label": `Прибрати код · ${lf(e.scope, _)}`,
							children: "Прибрати"
						})]
					}, e.key))
				}),
				/* @__PURE__ */ R("div", {
					className: "flex flex-wrap items-center gap-3",
					children: [y.length > 0 && /* @__PURE__ */ R("label", {
						className: "flex items-center gap-2 text-sm",
						children: [/* @__PURE__ */ L("span", {
							className: "text-sq-secondary",
							children: "Додати код для"
						}), /* @__PURE__ */ R("select", {
							className: "sq-input min-h-9 w-auto",
							value: "",
							"aria-label": "Додати код для",
							onChange: (e) => e.target.value && function(e) {
								let t = e === "model" ? { kind: "model" } : e.startsWith("colour:") ? {
									kind: "colour",
									colour: e.slice(7)
								} : {
									kind: "variant",
									variantId: Number(e.slice(8))
								}, n = function(e, t) {
									let n = uf(t);
									return e.some((e) => e.key === n) ? null : [...e, {
										key: n,
										scope: t,
										code: ""
									}];
								}(c, t);
								n && l(n);
							}(e.target.value),
							children: [/* @__PURE__ */ L("option", {
								value: "",
								children: "…"
							}), y.map((e) => /* @__PURE__ */ L("option", {
								value: e.value,
								children: e.label
							}, e.value))]
						})]
					}), /* @__PURE__ */ L("button", {
						type: "button",
						className: "sq-btn-primary ml-auto min-h-9",
						disabled: !v || u,
						onClick: () => void b(),
						children: u ? "Зберігаю…" : "Зберегти коди"
					})]
				}),
				h && !v && /* @__PURE__ */ L("p", {
					className: "text-sm text-green-700",
					role: "status",
					children: "Коди збережено."
				})
			] }),
			p && /* @__PURE__ */ L("p", {
				className: "text-sm text-red-600",
				role: "alert",
				children: p
			})
		]
	});
}
// src/modules/products/components/VariantsSection.tsx
var rp = "sq-input !min-h-10 !h-10 !py-0 text-[15px] min-w-0";
function ip({ variants: e, weighedUnits: t = [], derived: n, composite: r, rowErrors: i, onPatch: a, onOpen: o, onAdd: s, addLabel: c }) {
	let l = !ue();
	return /* @__PURE__ */ R("section", {
		className: "space-y-3",
		children: [/* @__PURE__ */ L(M, {
			title: "Варіанти",
			count: e.length || void 0,
			action: /* @__PURE__ */ R("button", {
				type: "button",
				onClick: s,
				className: "inline-flex items-center gap-1 min-h-9",
				children: [/* @__PURE__ */ L(O, { size: 18 }), c]
			})
		}), e.length === 0 ? /* @__PURE__ */ L("p", {
			className: "text-[15px] text-sq-muted",
			children: "Варіантів немає — додайте перший."
		}) : /* @__PURE__ */ L("div", {
			className: "overflow-x-auto -mx-1 px-1",
			children: /* @__PURE__ */ R("table", {
				className: "sq-table",
				children: [/* @__PURE__ */ L("thead", { children: /* @__PURE__ */ R("tr", { children: [
					/* @__PURE__ */ L("th", { children: l ? "Варіант" : "Розмір" }),
					/* @__PURE__ */ L("th", { children: "Ціна, грн" }),
					l && /* @__PURE__ */ L("th", {
						className: "!text-right whitespace-nowrap",
						children: n ? "Можна зібрати" : "Залишок"
					}),
					l && /* @__PURE__ */ L("th", { children: "Артикул" }),
					l && /* @__PURE__ */ L("th", { children: "Штрихкод" }),
					/* @__PURE__ */ L("th", {
						className: "!pr-0",
						"aria-label": "Ще"
					})
				] }) }), /* @__PURE__ */ L("tbody", { children: e.map((e) => {
					let s = tr(e), c = i[e.id], u = e.compareAtCents != null && e.compareAtCents > 0;
					return /* @__PURE__ */ L(ap, {
						v: e,
						weighed: t.includes(e.unit),
						name: s,
						error: c,
						marked: u,
						derived: n,
						composite: r,
						stock: l,
						onPatch: a,
						onOpen: o
					}, e.id);
				}) })]
			})
		})]
	});
}
function ap({ v: e, weighed: t, name: n, error: r, marked: i, derived: a, composite: o, stock: s = !0, onPatch: c, onOpen: l }) {
	return /* @__PURE__ */ R(I, { children: [/* @__PURE__ */ R("tr", {
		className: r ? "!border-b-0" : "",
		children: [
			/* @__PURE__ */ R("td", {
				className: "align-middle",
				children: [/* @__PURE__ */ L("button", {
					type: "button",
					onClick: () => l(e.id),
					className: "text-left text-[15px] font-medium text-sq-text hover:text-sq-blue",
					children: n
				}), o && s && /* @__PURE__ */ R("span", {
					className: "block text-[13px] text-sq-muted",
					children: ["Склад · ", e.components.length]
				})]
			}),
			/* @__PURE__ */ R("td", {
				className: "align-middle",
				children: [
					/* @__PURE__ */ L("input", {
						className: `${rp} tabular-nums w-24`,
						inputMode: "decimal",
						"aria-label": `Ціна · ${n}`,
						value: e.price,
						onChange: (t) => c(e.id, { price: t.target.value })
					}),
					t && /* @__PURE__ */ L("span", {
						className: "block text-[11px] text-sq-muted mt-0.5",
						children: "за 1 кг"
					}),
					i && /* @__PURE__ */ R("span", {
						className: "block text-[11px] text-sq-muted tabular-nums mt-0.5",
						children: ["було ", _(e.compareAtCents)]
					})
				]
			}),
			s && /* @__PURE__ */ R("td", {
				className: "align-middle text-right tabular-nums whitespace-nowrap",
				children: [a ? "до " : "", t ? lo(e.quantity, e.unit, !0) : /* @__PURE__ */ R(I, { children: [e.quantity, e.unit ? /* @__PURE__ */ R("span", {
					className: "text-[13px] text-sq-muted",
					children: [" ", e.unit]
				}) : null] })]
			}),
			s && /* @__PURE__ */ L("td", {
				className: "align-middle",
				children: /* @__PURE__ */ L("input", {
					className: `${rp} w-28`,
					"aria-label": `Артикул · ${n}`,
					value: e.sku,
					onChange: (t) => c(e.id, { sku: t.target.value })
				})
			}),
			s && /* @__PURE__ */ L("td", {
				className: "align-middle",
				children: e.barcode === "" ? /* @__PURE__ */ L(io, {
					label: "Згенерувати",
					className: "text-[15px] font-semibold text-sq-blue whitespace-nowrap min-h-10 px-1",
					onGenerated: (t) => c(e.id, { barcode: t })
				}) : /* @__PURE__ */ L("input", {
					className: `${rp} tabular-nums w-36`,
					inputMode: "numeric",
					"aria-label": `Штрихкод · ${n}`,
					value: e.barcode,
					onChange: (t) => c(e.id, { barcode: t.target.value })
				})
			}),
			/* @__PURE__ */ L("td", {
				className: "align-middle !pr-0",
				children: /* @__PURE__ */ L("button", {
					type: "button",
					onClick: () => l(e.id),
					"aria-label": `Ще · ${n}`,
					title: s ? "Усі поля варіанта: знижка, закупівельна ціна, фасування, склад" : "Розмір, ціна, знижка",
					className: "w-9 h-9 grid place-items-center rounded-lg text-sq-secondary hover:bg-sq-sidebar hover:text-sq-text",
					children: /* @__PURE__ */ L(A, { size: 20 })
				})
			})
		]
	}), r && /* @__PURE__ */ L("tr", { children: /* @__PURE__ */ L("td", {
		colSpan: s ? 6 : 3,
		className: "!pt-0 text-sm text-red-600",
		role: "alert",
		children: r
	}) })] });
}
// src/modules/products/lib/allergenHints.ts
var op = {
	gluten: [
		/^борошн/,
		/^хліб/,
		/^лаваш/,
		/^паст[аиу]$/,
		/^макарон/,
		/^спагет/,
		/^локшин/,
		/^лапш/,
		/^панір/,
		/^сухар/,
		/^булк/,
		/^булоч/,
		/^тіст/,
		/^пшениц/,
		/^пшеничн/,
		/^житн/,
		/^ячм/,
		/^манк/,
		/^кускус/,
		/^булгур/,
		/^крутон/,
		/^тортил/,
		/^бриош/,
		/^круасан/,
		/^пиво$/,
		/^пива$/
	],
	crustaceans: [
		/^кревет/,
		/^краб/,
		/^лангуст/,
		/^омар/,
		/^рак(и|ів|ами)?$/
	],
	eggs: [
		/^яйц/,
		/^яєц/,
		/^яєч/,
		/^майонез/,
		/^жовтк/
	],
	fish: [
		/^риб/,
		/^лосос/,
		/^сьомг/,
		/^тун[еє]?ц/,
		/^оселед/,
		/^скумбр/,
		/^форел/,
		/^анчоус/,
		/^дорадо/,
		/^сибас/,
		/^тріск/,
		/^хек/,
		/^судак/,
		/^короп/,
		/^ікр/
	],
	peanuts: [/^арахіс/],
	soy: [
		/^со[яюї]$/,
		/^соєв/,
		/^тофу/,
		/^едамам/,
		/^місо$/
	],
	milk: [
		/^молок/,
		/^молоч/,
		/^вершк/,
		/^сир(?!оп)/,
		/^сметан/,
		/^йогурт/,
		/^кефір/,
		/^моцарел/,
		/^пармезан/,
		/^бринз/,
		/^фета$/,
		/^маскарпоне/,
		/^рікот/,
		/^згущ/,
		/^ряжан/,
		/^пломбір/,
		/^морозив/,
		/^чедер/,
		/^гауд/,
		/^камамбер/,
		/^бри$/,
		/^дорблю/,
		/^вершков/
	],
	nuts: [
		/^горіх/,
		/^горіш/,
		/^мигдал/,
		/^фундук/,
		/^кеш'?ю/,
		/^фісташ/,
		/^пекан/,
		/^макадам/,
		/^песто$/
	],
	celery: [/^селер/],
	mustard: [/^гірчиц/, /^дижонськ/],
	sesame: [
		/^кунжут/,
		/^тахін/,
		/^хумус/
	],
	sulphites: [
		/^вин(о|а|ом|і)$/,
		/^винн/,
		/^сухофрукт/,
		/^родзин/,
		/^курага/,
		/^чорнослив/
	],
	lupin: [/^люпин/],
	molluscs: [
		/^міді/,
		/^кальмар/,
		/^восьмин/,
		/^устриц/,
		/^гребінц/,
		/^равлик/
	]
}, sp = new Set(V.map((e) => e.code));
function cp(e) {
	let t = e.toLocaleLowerCase("uk").replace(/[ʼ’`]/g, "'").split(/[^\p{L}']+/u).filter(Boolean), n = [];
	for (let e of V) {
		let r = op[e.code] ?? [];
		t.some((e) => r.some((t) => t.test(e))) && n.push(e.code);
	}
	return n;
}
var lp = 3;
function up(e, t) {
	let n = /* @__PURE__ */ new Map();
	for (let e of t) e.variants?.forEach((t, r) => n.set(t.id, {
		product: e,
		variantIndex: r
	}));
	let r = /* @__PURE__ */ new Map(), i = (e, t, n) => {
		if (!sp.has(e)) return;
		let i = r.get(e) ?? {
			from: [],
			fromCard: !1
		};
		t && !i.from.includes(t) && i.from.push(t), i.fromCard || (i.fromCard = n), r.set(e, i);
	}, a = (e, t, r, o) => {
		for (let s of e ?? []) {
			let e = ul(s), c = t ?? e;
			for (let e of cp(String(s.product_name ?? ""))) i(e, c, !1);
			let l = Number(s.component_variant_id), u = Number.isFinite(l) ? n.get(l) : void 0;
			if (!u || o.has(l)) continue;
			for (let e of u.product.allergens ?? []) i(e, c, !0);
			if (r + 1 >= lp) continue;
			let d = u.product.variants?.[u.variantIndex]?.components;
			d?.length && a(d, c, r + 1, new Set(o).add(l));
		}
	};
	for (let t of e?.variants ?? []) t.is_active !== !1 && a(t.components, null, 0, /* @__PURE__ */ new Set());
	return V.filter((e) => r.has(e.code)).map((e) => ({
		code: e.code,
		label: e.label,
		from: r.get(e.code).from,
		fromCard: r.get(e.code).fromCard
	}));
}
// src/modules/products/data/guestMenuApi.ts
async function dp() {
	try {
		let e = await f.posRequest("get", "/store/public-menu"), t = e.enabled && typeof e.url == "string" ? e.url : null;
		return t && /^https?:\/\//.test(t) ? t : null;
	} catch {
		return null;
	}
}
async function em() {
	try {
		return (await f.posRequest("get", "/store/profile")).corkage_product?.id ?? null;
	} catch {
		return null;
	}
}
// \0@oxc-project+runtime@0.163.0/helpers/esm/typeof.js
function tm(e) {
	"@babel/helpers - typeof";
	return tm = typeof Symbol == "function" && typeof Symbol.iterator == "symbol" ? function(e) {
		return typeof e;
	} : function(e) {
		return e && typeof Symbol == "function" && e.constructor === Symbol && e !== Symbol.prototype ? "symbol" : typeof e;
	}, tm(e);
}
// \0@oxc-project+runtime@0.163.0/helpers/esm/toPrimitive.js
function nm(e, t) {
	if (tm(e) != "object" || !e) return e;
	var n;
	if (typeof Symbol < "u" && (n = e[Symbol.toPrimitive]) !== void 0) {
		var r = n.call(e, t || "default");
		if (tm(r) != "object") return r;
		throw TypeError("@@toPrimitive must return a primitive value.");
	}
	return (t === "string" ? String : Number)(e);
}
// \0@oxc-project+runtime@0.163.0/helpers/esm/defineProperty.js
function rm(e, t, n) {
	return (t = function(e) {
		var t = nm(e, "string");
		return tm(t) == "symbol" ? t : t + "";
	}(t)) in e ? Object.defineProperty(e, t, {
		value: n,
		enumerable: !0,
		configurable: !0,
		writable: !0
	}) : e[t] = n, e;
}
// src/modules/products/pages/ProductPage.tsx
var im = class extends Error {
	constructor(e, t) {
		super("variant write failed"), rm(this, "row", void 0), rm(this, "cause", void 0), this.row = e, this.cause = t;
	}
};
function am() {
	let { id: e } = u();
	return /* @__PURE__ */ L(om, { id: e }, e ?? "new");
}
function om({ id: n }) {
	let u = n === void 0 ? "create" : "edit", d = u === "edit" ? Number(n) : 0, m = l(), h = c(), g = C(), _ = S((e) => e.auth?.store.fiscal), v = S((e) => Object.prototype.hasOwnProperty.call(e.auth?.store.module_remotes ?? {}, "online-store")), y = S((e) => {
		let t = e.auth?.store.module_remotes ?? {};
		return ["tiktok-live", "online-store"].some((e) => Object.prototype.hasOwnProperty.call(t, e));
	}), b = ue(), w = r(() => b ? [] : li(_), [_, b]), T = h.state ?? null, E = T?.list ?? "", [O, k] = a([]), [A, ee] = a([]), [j, te] = a([]), [ne, re] = a(/* @__PURE__ */ new Map()), [N, ce] = a(null), [P, F] = a(null), [le, I] = a(!1), [et, z] = a(null), [tt, nt] = a(T?.flash ?? null), [rt, at] = a({}), [B, ot] = a(!1), st = S((e) => e.auth?.store.product_gallery), [ct, ut] = a(0), [rn, an] = a(!1), [un, dn] = a(!1), [V, cr] = a(!1), [lr, ur] = a(0), [dr, ei] = a(null), [ti, ni] = a(!1), [H, U] = a(null), [W, ai] = a(null), [si, ci] = a(0), [G, di] = a(() => dc(g.defaultUnit)), ea = r(() => se(A), [A]), ta = r(() => os(O), [O]), na = r(() => il(O.find((e) => e.id === d)), [O, d]), ra = g.maxCompositionDepth ?? 1, K = r(() => oi(O, {
		excludeProductId: d,
		maxDepth: ra
	}), [
		O,
		d,
		ra
	]), ia = r(() => it(O), [O]), aa = e((e) => {
		k((t) => t.some((t) => t.id === e.id) ? t.map((t) => t.id === e.id ? e : t) : [...t, e]);
	}, []), oa = e(async (e, t) => {
		aa(await f.updateVariant(e, { cost_milli: t }));
	}, [aa]), sa = r(() => oi(O), [O]), ca = e((e) => {
		te((t) => t.some((t) => t.id === e.id) ? t.map((t) => t.id === e.id ? e : t) : [...t, e]);
	}, []), q = r(() => N && P ? ln(N, P) : null, [N, P]), J = P ? is(g.attributes) && P.shape === "" : !1, la = J ? (W?.variants.length ?? 0) > 0 : el(G, g.defaultUnit), ua = u === "create" ? P ? er(P, la) : !1 : q ? tn(q) : !1, Y = v && st && !N?.imagesConflict && (u === "create" || N?.hasImages && typeof N.imagesVersion == "number"), da = N?.imagesConflict || !Y && (N?.imagesVersion ?? 0) > 0, eo = u === "create" && J ? W?.colors ?? [] : [...new Set((u === "create" ? [G] : P?.variants ?? []).map((e) => e.attributes.color).filter((e) => typeof e == "string" && !!e))], to = rn ? "Оберіть версію фото" : P && (q?.gallery || u === "create") && P.photos.length ? rr(P.photos, eo) : null, no = !!to || !!q?.gallery && !Y, X = e(async () => {
		let [e, t, n, r] = await Promise.all([
			f.getProducts(),
			f.getTags(),
			f.listModifierGroups(),
			b ? Promise.resolve([]) : cn().catch(() => [])
		]);
		return k(e), ee(t), te(n), re(new Map(r.map((e) => [e.variant_id, e]))), e.find((e) => e.id === d && e.is_active);
	}, [d, b]);
	t(() => {
		let e = !0;
		if (ce(null), F(null), I(!1), u === "create") F(nn()), X().catch(() => z("Не вдалося завантажити"));
		else if (!Number.isInteger(d) || d <= 0) I(!0);
		else return X().then((t) => {
			if (!e) return;
			if (!t) {
				I(!0);
				return;
			}
			let n = sn(t);
			ce(n), F(n);
		}).catch(() => {
			e && z("Не вдалося завантажити");
		}), () => {
			e = !1;
		};
	}, [
		u,
		d,
		X
	]), t(() => {
		if (!V) return;
		let e = window.setTimeout(() => cr(!1), 2500);
		return () => window.clearTimeout(e);
	}, [V]);
	let ro = e((e) => U({
		kind: "leave",
		href: e
	}), []);
	ii(ua, ro);
	let Z = (e) => F((t) => t && {
		...t,
		...e
	}), io = (e, t) => F((n) => n && {
		...n,
		variants: n.variants.map((n) => n.id === e ? {
			...n,
			...t
		} : n)
	});
	function ao(e) {
		let t = e.variants.filter((e) => e.is_active).map(ir);
		ce((e) => e && {
			...e,
			variants: t
		}), F((e) => {
			if (!e) return e;
			let n = new Map(e.variants.map((e) => [e.id, e]));
			return {
				...e,
				variants: t.map((e) => n.get(e.id) ?? e)
			};
		});
	}
	async function so(e, t, n) {
		let r = new Map(n.variants.map((e) => [e.id, e]));
		for (let n of e) try {
			await f.updateVariant(n.id, lt(n, t, b, r.get(n.id)));
		} catch (e) {
			throw new im(n, e);
		}
	}
	async function co(e, t) {
		let n = ln(t, e), r = en(t, e), i = n.variants;
		if (!n.shape) {
			let a = new Set(t.variants.filter((e) => (e.bottleMl ?? "").trim() !== "").map((e) => e.id)), o = i.filter((e) => a.has(e.id) && (e.bottleMl ?? "").trim() === "");
			await so(o, e.shape ? "keep" : "omit", t), n.details && await f.updateProduct(d, r), await so(i.filter((e) => !o.includes(e)), e.shape ? "keep" : "omit", t);
		} else if (e.shape === "") {
			let n = new Set(t.variants.filter((e) => e.components.length > 0).map((e) => e.id));
			await so(e.variants.filter((e) => n.has(e.id) || i.includes(e)), "clear", t), await f.updateProduct(d, {
				...r,
				kind: "simple"
			});
		} else await f.updateProduct(d, {
			...r,
			kind: "composite",
			stock_mode: "own"
		}), await so(i, "keep", t), e.shape === "derived" && await f.updateProduct(d, { stock_mode: "derived" });
	}
	async function lo() {
		if (!P || B || no) return;
		if (z(null), P.name.trim() === "") {
			z("Вкажіть назву");
			return;
		}
		if (J) {
			if (!W || W.problem || W.variants.length === 0) {
				z(W?.problem ?? "Оберіть кольори й розміри");
				return;
			}
		} else if (x(G.price) <= 0) {
			z("Вкажіть ціну");
			return;
		}
		ot(!0);
		let e = !!Y && P.photos.length > 0, t = async () => {
			let e = (await f.getProducts()).filter((e) => e.name === P.name.trim() && !O.some((t) => t.id === e.id) && nr(P.photos, sn(e).photos));
			return e.length === 1 ? e[0] : null;
		};
		try {
			let n = null;
			if (un) {
				let e = await t().catch(() => void 0);
				if (e === void 0) {
					z("Не вдалося перевірити список товарів. Натисніть «Створити» ще раз."), ot(!1);
					return;
				}
				dn(!1), n = e;
			}
			if (n ?? (n = await f.createProduct({
				...dt(P),
				...Y ? {
					image_url: void 0,
					...e && { images: de(P.photos) }
				} : {},
				...P.shape ? {
					kind: "composite",
					stock_mode: P.shape
				} : {},
				variants: J ? W.variants : [tl(G, P.shape, oo(g, G.unit), b)]
			}).catch(async (n) => {
				let r = n?.response?.status;
				if (!e || r && r < 500) throw n;
				return await t().catch(() => null) || (dn(!0), z("Не отримано відповіді. Натисніть «Створити» ще раз: спершу перевіримо, чи товар уже є в списку."), ot(!1), null);
			})), !n) return;
			let r = [];
			P.groupIds.length && await f.setProductModifierGroups(n.id, P.groupIds).catch(() => r.push("модифікатори")), P.tagIds.length && await f.setProductTags(n.id, P.tagIds).catch(() => r.push("мітки"));
			let i = r.length ? `Товар створено, але не збережено: ${r.join(", ")} — оберіть їх ще раз і натисніть «Зберегти»` : void 0;
			m(`/admin/products/${n.id}`, {
				replace: !0,
				state: {
					list: E,
					...i ? { flash: i } : {}
				}
			});
		} catch (e) {
			z(ar(e, sr(e, "Не вдалося створити товар"))), ot(!1);
		}
	}
	async function es(e) {
		e.preventDefault(), u === "create" ? await lo() : await ts(!1);
	}
	async function ts(e) {
		if (!P || !N || !q || B || no || !ua) return;
		if (z(null), nt(null), at({}), P.name.trim() === "") {
			z("Вкажіть назву");
			return;
		}
		let t = P.sellable ? q.variants.filter((e) => x(e.price) <= 0) : [];
		if (t.length > 0) {
			at(Object.fromEntries(t.map((e) => [e.id, "Вкажіть ціну"]))), z("Вкажіть ціну");
			return;
		}
		let n = on(N, P);
		if (!e && n.length > 0) {
			U({
				kind: "clearSku",
				skus: n.map((e) => e.sku)
			});
			return;
		}
		ot(!0);
		let r = !1;
		try {
			await co(P, N), q.gallery && (r = !0, await f.updateProduct(d, {
				images: de(P.photos),
				images_version: P.imagesVersion,
				...P.imagesVersion === 0 ? { expected_cover: P.imageUrl } : {}
			}), r = !1), q.tags && await f.setProductTags(d, P.tagIds), q.groups && await f.setProductModifierGroups(d, P.groupIds);
			let e = await X();
			if (e) {
				let t = sn(e);
				ce(t), F(t);
			}
			ut((e) => e + 1), cr(!0), ur((e) => e + 1);
		} catch (e) {
			if (r) {
				ce({
					...P,
					photos: N.photos,
					tagIds: N.tagIds,
					groupIds: N.groupIds
				});
				let t = q.variants.length ? "Варіанти збережено. " : "";
				z(t + ar(e, "Не вдалося підтвердити збереження фото"));
			} else if (e instanceof im) {
				let t = sr(e.cause, "Не вдалося зберегти варіант");
				at({ [e.row.id]: t }), z(`${tr(e.row)}: ${t}`);
			} else P.imageUrl === N.imageUrl ? z(or(e, "Не вдалося зберегти")) : z(ar(e, "Не вдалося зберегти товар"));
			try {
				let t = await X();
				if (t) {
					let n = sn(t);
					if (ce(n), r && F({
						...n,
						photos: P.photos,
						imageUrl: P.imageUrl,
						imagesVersion: P.imagesVersion,
						tagIds: q.tags ? P.tagIds : n.tagIds,
						groupIds: q.groups ? P.groupIds : n.groupIds
					}), Y || Z({
						photos: n.photos,
						imageUrl: P.imageUrl === N.imageUrl ? n.imageUrl : P.imageUrl
					}), Y) {
						let t = n.hasImages && nr(n.photos, P.photos);
						!q.gallery || t ? (Z({
							photos: n.photos,
							imageUrl: n.imageUrl,
							imagesVersion: n.imagesVersion
						}), ut((e) => e + 1), r && t && (z(null), nt("Фото збережено"), ur((e) => e + 1))) : (n.imagesVersion !== P.imagesVersion || n.imageUrl !== P.imageUrl || r && e?.response?.status === 409) && an(!0);
					}
				}
			} catch {}
		} finally {
			ot(!1);
		}
	}
	async function ns(e) {
		try {
			ao(await f.archiveVariant(e)), ur((e) => e + 1), await X();
		} catch {
			z("Не вдалося архівувати варіант");
		}
	}
	function rs(e) {
		U(null), e.kind === "leave" ? m(e.href) : e.kind === "clearSku" ? ts(!0) : e.kind === "discard" ? (ut((e) => e + 1), an(!1), dn(!1), u === "create" ? (F(nn()), ai(null), ci((e) => e + 1), di(dc(g.defaultUnit))) : N && F(N), at({}), z(null)) : ns(e.id);
	}
	let Q = ri(g), as = !b && (Q.canComposite || (N?.shape ?? "") !== ""), [$, ss] = a(null), [cs, ls] = a(null);
	t(() => {
		if (u !== "edit" || !Q.askDishFacts) return;
		let e = !0;
		return dp().then((t) => e && ss(t)), em().then((t) => e && ls(t)), () => {
			e = !1;
		};
	}, [u, Q.askDishFacts]);
	let us = r(() => u === "edit" ? up(O.find((e) => e.id === d), O) : [], [
		u,
		O,
		d
	]), ds = r(() => b ? dl(O.find((e) => e.id === d)) : [], [
		b,
		O,
		d
	]), ec = v && !Q.askDishFacts, tc = ec ? (N?.menuLabels ?? []).filter((e) => !uu.includes(e)) : N?.menuLabels ?? [], nc = Q.askDishFacts || !!N?.composition || (N?.allergens.length ?? 0) > 0 || tc.length > 0, rc = !b && (g.exciseGoods !== !1 || N?.fiscalExcise === !0), ic = `/admin/products${E}`, ac = i("");
	N && (ac.current = N.name);
	let oc = u === "create" ? "Новий товар" : ac.current || "Товар";
	if (le) return /* @__PURE__ */ R("div", {
		className: "animate-fade-up text-sq-text",
		children: [/* @__PURE__ */ L(ie, {
			glyph: ae,
			title: "Такого товару немає",
			back: {
				to: ic,
				label: b ? "Меню" : "Товари"
			}
		}), /* @__PURE__ */ R("p", {
			className: "text-[15px] text-sq-secondary",
			children: [
				"Картку могли архівувати, або посилання застаріло.",
				" ",
				/* @__PURE__ */ L(s, {
					to: ic,
					className: "sq-link",
					children: "До списку товарів"
				})
			]
		})]
	});
	let sc = dr == null ? void 0 : P?.variants.find((e) => e.id === dr);
	return /* @__PURE__ */ R("div", {
		className: "animate-fade-up text-sq-text",
		children: [
			/* @__PURE__ */ L(ie, {
				glyph: ae,
				title: oc,
				back: {
					to: ic,
					label: b ? "Меню" : "Товари"
				},
				actions: u === "edit" && $ && P && !P.menuHidden ? /* @__PURE__ */ R("a", {
					href: function(e, t) {
						return `${e.replace(/\/+$/, "")}/d/${t}`;
					}($, d),
					target: "_blank",
					rel: "noreferrer",
					className: "sq-btn-quiet",
					"data-testid": "guest-view",
					children: [/* @__PURE__ */ L(D, { size: 20 }), "Як бачить гість"]
				}) : void 0
			}),
			tt && /* @__PURE__ */ L("div", {
				className: "mb-5 rounded-sq bg-amber-50 text-amber-800 px-4 py-3 text-sm",
				role: "status",
				children: tt
			}),
			et && /* @__PURE__ */ L("div", {
				className: "mb-5 rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm",
				role: "alert",
				children: et
			}),
			P ? /* @__PURE__ */ R("form", {
				onSubmit: (e) => void es(e),
				"aria-label": oc,
				children: [/* @__PURE__ */ L("fieldset", {
					disabled: B,
					className: "min-w-0 p-0 m-0 border-0",
					children: /* @__PURE__ */ R("div", {
						className: "grid lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-x-10 gap-y-8 items-start",
						children: [/* @__PURE__ */ R("div", {
							className: "min-w-0 space-y-8",
							children: [
								/* @__PURE__ */ R("section", {
									className: "space-y-4",
									children: [/* @__PURE__ */ L(M, { title: "Основне" }), /* @__PURE__ */ L(iu, {
										photoField: Y ? /* @__PURE__ */ L(sl, {
											photos: P.photos,
											colors: eo,
											change: function(e) {
												F((t) => t && {
													...t,
													photos: e(t.photos)
												}), cr(!1);
											},
											server: rn ? N?.photos : void 0,
											resolve: function(e) {
												N && P && (Z({
													imageUrl: N.imageUrl,
													imagesVersion: N.imagesVersion,
													photos: e ? P.photos : N.photos
												}), e || ut((e) => e + 1), an(!1), z(null));
											}
										}, ct) : da ? /* @__PURE__ */ R("div", {
											className: "sm:col-span-2 space-y-2",
											children: [N?.imageUrl && /* @__PURE__ */ L("img", {
												className: "w-28 rounded-sq",
												alt: "Обкладинка",
												src: p(N.imageUrl) ?? void 0
											}), /* @__PURE__ */ L("p", { children: N?.imagesConflict ? "Обкладинка не збігається з галереєю. Зверніться до підтримки." : "Галерея недоступна. Обкладинка лише для перегляду." })]
										}) : void 0,
										value: P,
										onPatch: Z,
										showShape: as,
										showDishFacts: nc,
										online: v,
										recipeWords: b ? ds : void 0,
										allergenHints: us
									})]
								}),
								u === "create" ? /* @__PURE__ */ R("section", {
									className: "space-y-4",
									children: [/* @__PURE__ */ L(M, { title: "Варіанти" }), J ? /* @__PURE__ */ L(uc, {
										unit: g.defaultUnit,
										vocabulary: ta,
										autoBarcode: g.autoBarcode === !0,
										onChange: ai,
										resetKey: si,
										tagIds: P.tagIds
									}) : /* @__PURE__ */ L(uo, {
										vertical: g,
										value: G,
										onChange: di,
										shape: P.shape,
										partOptions: K,
										tagIds: P.tagIds
									})]
								}) : /* @__PURE__ */ L(ip, {
									variants: P.variants,
									weighedUnits: g.weighedUnits ?? [],
									derived: P.shape === "derived",
									composite: P.shape !== "",
									rowErrors: rt,
									onPatch: io,
									onOpen: ei,
									onAdd: () => ni(!0),
									addLabel: J ? "Додати варіанти" : "Додати варіант"
								}),
								u === "edit" && /* @__PURE__ */ L(rl, {
									variants: na,
									weighedUnits: g.weighedUnits ?? [],
									onRestore: async function(e) {
										z(null);
										try {
											ao(await f.updateVariant(e, { is_active: !0 })), ur((e) => e + 1), await X();
										} catch (e) {
											z(ar(e, "Не вдалося повернути варіант"));
										}
									}
								}),
								u === "edit" && y && !b && /* @__PURE__ */ L(np, {
									productId: d,
									variants: P.variants.map((e) => ({
										id: e.id,
										label: e.label,
										attributes: e.attributes
									})),
									tagIds: P.tagIds
								}),
								u === "edit" && !b && (P.shape !== "" || Q.canComposite && Q.askDishFacts && P.sellable) && /* @__PURE__ */ L(lu, {
									draft: P,
									productId: d,
									products: O,
									options: K,
									costs: ia,
									units: g.units,
									dish: Q.askDishFacts,
									onPatchDraft: Z,
									onPatchVariant: io,
									onProductCreated: aa,
									onSetCost: oa
								}),
								Q.askDishFacts && /* @__PURE__ */ R("section", {
									className: "space-y-3",
									children: [/* @__PURE__ */ L(M, {
										title: "Модифікатори",
										count: P.groupIds.length || void 0
									}), /* @__PURE__ */ L(su, {
										groups: j,
										products: O,
										value: P.groupIds,
										onChange: (e) => Z({ groupIds: e }),
										productId: u === "edit" ? d : void 0,
										productName: P.name.trim(),
										tagIds: P.tagIds,
										options: sa,
										dish: !0,
										onGroupSaved: ca
									})]
								})
							]
						}), /* @__PURE__ */ L(sd, {
							value: P,
							onPatch: Z,
							flatTags: ea,
							groups: j,
							products: O,
							productId: u === "edit" ? d : void 0,
							modifierOptions: sa,
							dish: Q.askDishFacts,
							onGroupSaved: ca,
							showModifiers: !Q.askDishFacts,
							techCards: ne,
							variants: P.variants,
							askMenuHidden: Q.askDishFacts,
							askOnlineHidden: v,
							askSiteLabels: ec,
							askTillHome: ui(g.id),
							registers: w,
							askExcise: rc,
							fiscalOn: _?.enabled === !0,
							corkage: u === "edit" && cs === d
						})]
					})
				}), /* @__PURE__ */ R("div", {
					className: "sticky bottom-0 z-10 mt-10 -mx-5 md:-mx-12 px-5 md:px-12 py-3 bg-sq-bg/95 backdrop-blur border-t border-sq-divider flex items-center gap-3",
					children: [/* @__PURE__ */ L("span", {
						role: "status",
						"aria-live": "polite",
						className: "text-[15px] text-sq-secondary",
						children: to ?? (V ? "Збережено" : ua ? "Зміни не збережено" : "")
					}), /* @__PURE__ */ R("div", {
						className: "ml-auto flex items-center gap-2",
						children: [ua && /* @__PURE__ */ L("button", {
							type: "button",
							disabled: B,
							onClick: () => U({ kind: "discard" }),
							className: "sq-btn-quiet",
							children: "Скасувати"
						}), /* @__PURE__ */ L("button", {
							type: "submit",
							disabled: !ua || B || no,
							className: "pos-btn-primary min-h-11 px-6 rounded-sq text-[15px] disabled:opacity-50",
							children: u === "create" ? B ? "Створюємо…" : "Створити" : B ? "Збереження…" : "Зберегти"
						})]
					})]
				})]
			}) : /* @__PURE__ */ L("p", {
				className: "text-[15px] text-sq-muted",
				children: "Завантаження…"
			}),
			u === "edit" && P && !b && /* @__PURE__ */ L(ld, {
				productId: d,
				version: lr
			}),
			sc && P && /* @__PURE__ */ L(ef, {
				variant: sc,
				shape: P.shape,
				vertical: g,
				colours: ta,
				tagIds: P.tagIds,
				bottle: b ? void 0 : { excise: {
					on: P.fiscalExcise,
					perUnit: P.excisePerUnit,
					uktzed: P.uktzed
				} },
				onApply: (e) => {
					io(e.id, e), ei(null);
				},
				onArchive: (e) => {
					io(e.id, e), ei(null), U({
						kind: "archiveVariant",
						id: e.id
					});
				},
				onClose: () => ei(null)
			}, sc.id),
			ti && P && /* @__PURE__ */ L(nl, {
				productId: d,
				vertical: g,
				colours: ta,
				existing: P.variants,
				archived: na,
				shape: P.shape,
				partOptions: K,
				tagIds: P.tagIds,
				onAdded: (e) => {
					ao(e), ni(!1), ur((e) => e + 1), X();
				},
				onClose: () => ni(!1)
			}),
			H && o(H.kind === "leave" ? /* @__PURE__ */ L(oe, {
				title: "Піти без збереження?",
				message: "Зміни на картці не збережено.",
				confirmLabel: "Піти",
				tone: "danger",
				onConfirm: () => rs(H),
				onCancel: () => U(null)
			}) : H.kind === "discard" ? /* @__PURE__ */ L(oe, {
				title: "Скасувати зміни?",
				message: u === "create" ? "Картка очиститься." : "Картка повернеться до збереженого.",
				confirmLabel: "Скасувати зміни",
				tone: "danger",
				onConfirm: () => rs(H),
				onCancel: () => U(null)
			}) : H.kind === "clearSku" ? /* @__PURE__ */ L(oe, {
				title: H.skus.length === 1 ? "Стерти артикул?" : "Стерти артикули?",
				message: H.skus.length === 1 ? `Артикул ${H.skus[0]} буде стерто. Пошук за ним більше не знайде цей товар.` : `Артикули ${H.skus.join(", ")} буде стерто. Пошук за ними більше не знайде ці товари.`,
				confirmLabel: H.skus.length === 1 ? "Стерти артикул" : "Стерти артикули",
				tone: "danger",
				onConfirm: () => rs(H),
				onCancel: () => U(null)
			}) : /* @__PURE__ */ L(oe, {
				title: "Архівувати варіант?",
				message: al(N?.variants.find((e) => e.id === H.id), {
					stock: !b,
					codes: !b,
					weighed: (g.weighedUnits ?? []).includes(N?.variants.find((e) => e.id === H.id)?.unit ?? "")
				}),
				confirmLabel: "Архівувати",
				tone: "danger",
				onConfirm: () => rs(H),
				onCancel: () => U(null)
			}), document.body)
		]
	});
}
export { am as ProductPage };
