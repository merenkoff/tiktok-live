import { useCallback as e, useEffect as t, useId as n, useMemo as r, useRef as i, useState as a } from "react";
import { createPortal as o } from "react-dom";
import { Link as s, useLocation as c, useNavigate as l, useParams as u } from "react-router-dom";
import { WEIGHED_PRICE_PER as d, api as f, assetUrl as p, displayUnit as m, formatQuantity as h, formatUah as g, formatUahCompact as _, packHint as v, packOf as y, parseWeightInput as b, uahInputToCents as x, useAuthStore as S, useVertical as C } from "@pos/platform";
import { C as w, M as T, N as E, O as D, T as O, a as k, b as A, c as ee, h as j, i as te, k as ne, n as M, r as re, t as ie, x as ae } from "./Page-B1f_23x0.js";
import { t as oe } from "./ConfirmSheet-ZNySQYJR.js";
import { a as se, n as N, o as ce, s as P, t as F } from "./formStyles-D6WRE0RY.js";
import { n as le, t as ue } from "./menuOnly-BqoABokY.js";
import { Fragment as I, jsx as L, jsxs as R } from "react/jsx-runtime";
import { C as de, D as fe, E as z, F as pe, M as me, O as he, P as ge, R as _e, S as B, T as ve, V as ye, _ as be, b as xe, c as Se, d as Ce, f as we, g as Te, h as Ee, i as De, k as Oe, l as ke, m as Ae, n as je, p as Me, r as Ne, s as Pe, u as Fe, v as Ie, w as Le, x as Re, y as ze } from "./techCardsApi-L_20tbbW.js";
import { n as Be, r as Ve, t as He } from "./saveErrors-CKv8J4xz.js";
import { i as V, n as Ue, r as We, t as Ge } from "./menuChangesApi-PgalDpWQ.js";
import { t as Ke } from "./ModifierGroupDialog-C4Pne-P8.js";
import { _ as qe, b as Je, f as Ye, g as H, i as U, m as W, n as Xe, r as Ze, s as Qe, t as $e, u as et, x as tt, y as G } from "./ingredientOptions-TPpkaEgu.js";
import { r as nt, t as rt } from "./tillHomeOffer-BpzZ76p6.js";
// src/lib/downscaleImage.ts
var it = {
	maxEdge: 1600,
	quality: .85
};
async function at(e, t) {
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
function ot({ value: e, onChange: t, label: n = "Фото" }) {
	let r = i(null), [o, s] = a(!1), [c, l] = a(null);
	async function u(e) {
		if (e) {
			l(null), s(!0);
			try {
				let { url: n } = await f.uploadProductImage(await at(e, it));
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
var st = "sq-input";
function ct({ schema: e, value: t, onChange: n, unit: r, disabled: i, className: a = "grid gap-3 sm:grid-cols-2" }) {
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
					className: st,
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
					className: st,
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
				className: st,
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
], lt = K[K.length - 1].to, ut = 50, dt = 170;
function ft(e) {
	return K.find((t) => t.cm === e) ?? null;
}
function pt(e) {
	return e >= 0 ? e >= lt ? K[K.length - 1] : K.find((t) => e >= t.from && e < t.to) ?? null : null;
}
function q(e) {
	return !(e >= 0) || e > lt ? null : K.find((t) => t.to >= e) ?? null;
}
function mt(e, t, n, r) {
	let i = Math.abs(e), a = i % 100, o = i % 10;
	return a >= 11 && a <= 14 ? r : o === 1 ? t : o >= 2 && o <= 4 ? n : r;
}
var ht = (e) => mt(e, "рік", "роки", "років");
function gt(e, t) {
	return `${e}–${t} міс`;
}
function J(e, t) {
	return `${e}–${t} ${ht(t)}`;
}
function _t(e, t) {
	if (t <= 24) return gt(e, t);
	let n = e % 12 == 0 ? String(e / 12) : `${e} міс`, r = t / 12;
	return `${n}–${r} ${ht(r)}`;
}
function vt(e) {
	return e.trim().toLowerCase().replace(/[–—/]/g, "-").replace(/\s*-\s*/g, "-").replace(/\s+/g, " ");
}
var yt = /^(\d{2,3})(?:-(\d{2,3}))?(?: ?см)?$/, bt = /^(\d{1,2})(?:-(\d{1,2}))? ?(?:міс|місяць|місяці|місяців)\.?$/, Y = /^(\d{1,2})-(\d{1,2}) ?(?:р|рік|роки|років|рр)\.?$/;
function xt(e) {
	let t = vt(e), n = yt.exec(t);
	if (n) {
		let e = Number(n[1]), t = n[2] === void 0 ? e : Number(n[2]);
		return e < ut || t > dt || e > t || n[2] !== void 0 && e === t ? null : {
			kind: "height",
			low: e,
			high: t
		};
	}
	if (n = bt.exec(t)) {
		let e = Number(n[1]), t = n[2] === void 0 ? e : Number(n[2]);
		if (e > t) return null;
		let r = pt(e), i = q(t);
		return !r || !i ? null : {
			kind: "months",
			low: Math.min(r.cm, i.cm),
			high: i.cm
		};
	}
	if (n = Y.exec(t)) {
		let e = Number(n[1]), t = Number(n[2]);
		if (e >= t) return null;
		let r = pt(e * 12), i = q(t * 12);
		return !r || !i ? null : {
			kind: "years",
			low: Math.min(r.cm, i.cm),
			high: i.cm
		};
	}
	return null;
}
function X(e, t) {
	return e === t ? `≈ ${e} см` : `≈ ${e}–${t} см`;
}
function St(e) {
	let t = xt(e);
	if (!t) return null;
	if (t.kind === "height") {
		let e = ft(t.low), n = ft(t.high);
		return !e || !n ? null : _t(e.from, n.to);
	}
	return X(t.low, t.high);
}
// src/modules/products/components/SkuField.tsx
var Ct = {
	title: "Наступний номер у вашій нумерації артикулів",
	group: "Серії артикулів",
	empty: "Поки жодного артикула з номером — наберіть перший самі, далі підкажемо наступний.",
	failed: "Не вдалося прочитати нумерацію. Спробуйте ще раз."
};
function Z({ value: e, onChange: t, tagIds: n, caption: r, captionClass: o, loadSeries: s = (e) => f.skuSeries(e), words: c = Ct }) {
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
	function v(e) {
		t(e), p(null), g.current = !1;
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
					onClick: () => v(e.next),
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
function wt({ onGenerated: e, label: t = "Згенерувати", className: n = "sq-btn-quiet shrink-0 whitespace-nowrap" }) {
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
function Tt({ qty: e, label: t, unit: n, onChange: r, className: i = "" }) {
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
function Et(e, t) {
	return (e.weighedUnits ?? []).includes(t);
}
function Dt(e) {
	return Object.fromEntries((e.weighedUnits ?? []).map((e) => [e, `${m(e, d)} — на вагу`]));
}
function Ot(e, t) {
	return e ? `Ціна за 1 ${m(t, d)}, грн` : "Ціна, грн";
}
function kt(e, t, n) {
	return n ? h(Math.max(0, e), t, d) : t ? `${e} ${t}` : String(e);
}
function At(e, t) {
	return t ? b(e) ?? 0 : Number(e) || 0;
}
// src/modules/products/components/NewVariantFields.tsx
function jt({ vertical: e, value: t, onChange: n, shape: r, partOptions: i, compact: a, tagIds: o }) {
	let s = ue(), c = a ? "grid gap-3" : "grid gap-3 sm:grid-cols-2", l = (e) => n({
		...t,
		...e
	}), u = Et(e, t.unit);
	return /* @__PURE__ */ R("div", {
		className: `${c} sm:col-span-2`,
		children: [
			/* @__PURE__ */ L(ct, {
				className: `${c} sm:col-span-2`,
				schema: e.attributes,
				value: t.attributes,
				onChange: (e) => l({ attributes: e }),
				unit: s ? void 0 : {
					value: t.unit,
					options: e.units,
					onChange: (e) => l({ unit: e }),
					labels: Dt(e)
				}
			}),
			/* @__PURE__ */ R("label", {
				className: "flex flex-col gap-1.5",
				children: [/* @__PURE__ */ L("span", {
					className: F,
					children: Ot(u, t.unit)
				}), /* @__PURE__ */ L("input", {
					className: "sq-input tabular-nums",
					placeholder: Ot(u, t.unit),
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
					/* @__PURE__ */ L(fe, {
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
					}), /* @__PURE__ */ L(wt, { onGenerated: (e) => l({ barcode: e }) })]
				})]
			}),
			!s && /* @__PURE__ */ L(Tt, {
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
function Mt(e, t, n = 1) {
	let r = [];
	for (let i = e; i <= t; i += n) r.push(String(i));
	return r;
}
function Nt(e, t, n) {
	let r = [];
	for (let i = e; i + n <= t; i += n) r.push(`${i}-${i + n}`);
	return r;
}
var Pt = [
	[0, 3],
	[3, 6],
	[6, 9],
	[9, 12],
	[12, 18],
	[18, 24]
];
function Q(e, t) {
	let n = [];
	for (let r = e; r < t; r++) n.push(J(r, r + 1));
	return n;
}
var Ft = [
	{
		id: "baby-height",
		label: "Малюки · зріст, см",
		sizes: Mt(56, 92, 6)
	},
	{
		id: "kid-height",
		label: "Діти · зріст, см",
		sizes: Mt(92, 164, 6)
	},
	{
		id: "months",
		label: "Вік · місяці",
		sizes: Pt.map(([e, t]) => gt(e, t))
	},
	{
		id: "years",
		label: "Вік · роки",
		sizes: Q(1, 14)
	},
	{
		id: "height-pairs",
		label: "Зріст від–до, см",
		sizes: Nt(56, 164, 6)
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
		sizes: Mt(26, 34)
	},
	{
		id: "kids-shoes",
		label: "Взуття дитяче",
		sizes: Mt(16, 35)
	},
	{
		id: "shoes",
		label: "Взуття",
		sizes: Mt(36, 45)
	},
	{
		id: "one",
		label: "Без розміру",
		sizes: ["Універсальний"]
	}
], It = Ft[0].id, Lt = { "year-pairs": "years" };
function Rt(e) {
	let t = e == null ? e : Lt[e] ?? e;
	return Ft.find((e) => e.id === t) ?? Ft[0];
}
function zt(e) {
	if (!e) return !1;
	let t = new Set(e.map((e) => e.key));
	return t.has("color") && t.has("size");
}
function Bt(e) {
	return e.trim().replace(/\s+/g, " ");
}
function $(e) {
	return Bt(e).toLowerCase().replace(/[–—/]/g, "-");
}
function Vt(e) {
	let t = /* @__PURE__ */ new Map();
	for (let n of e) if (n.is_active !== !1) for (let e of n.variants) {
		if (e.is_active === !1) continue;
		let n = e.attributes?.color, r = typeof n == "string" ? Bt(n) : "";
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
function Ht(e, t) {
	let n = Bt(e);
	if (!n) return "";
	let r = $(n);
	return t.find((e) => $(e.name) === r)?.name ?? n;
}
function Ut(e) {
	return `${$(e.color)}|${$(e.size)}`;
}
function Wt(e, t) {
	let n = e.length ? e : [""], r = t.length ? t : [""];
	return n.flatMap((e) => r.map((t) => ({
		color: e,
		size: t
	})));
}
function Gt(e) {
	let t = /* @__PURE__ */ new Set();
	for (let n of e) {
		if (n.is_active === !1) continue;
		let e = n.attributes?.color, r = n.attributes?.size;
		t.add(Ut({
			color: e == null ? "" : String(e),
			size: r == null ? "" : String(r)
		}));
	}
	return t;
}
function Kt(e) {
	let t = null, n = 0;
	for (let r of Ft) {
		let i = new Set(r.sizes.map($)), a = e.filter((e) => i.has($(e))).length;
		a > n && (t = r, n = a);
	}
	return t ?? Rt(It);
}
function qt(e, t) {
	let n = /^(.*?)([0-9]+)$/.exec(e.trim());
	if (!n) return null;
	let [, r, i] = n;
	return r + String(BigInt(i) + BigInt(t)).padStart(i.length, "0");
}
function Jt(e, t) {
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
	if (qt(r, 0) == null) return o > 1 ? {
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
			let t = qt(r, s);
			for (; a.has(t);) s += 1, t = qt(r, s);
			return s += 1, t;
		}),
		problem: null
	};
}
// src/modules/products/lib/useMatrixAxes.ts
var Yt = "pos.variantMatrix.scale";
function Xt() {
	try {
		return window.localStorage.getItem(Yt);
	} catch {
		return null;
	}
}
function Zt(e) {
	try {
		window.localStorage.setItem(Yt, e);
	} catch {}
}
var Qt = "text-[13px] font-semibold text-sq-secondary";
function $t({ vocabulary: e, resetKey: n = 0, initial: i }) {
	let [o, s] = a(() => i && i.sizes.length > 0 ? Kt(i.sizes).id : Rt(Xt()).id), [c, l] = a(() => i ? [...i.colours] : []), [u, d] = a(() => i ? [...i.sizes] : []), [f, p] = a(() => {
		if (!i || i.sizes.length === 0) return [];
		let e = new Set(Kt(i.sizes).sizes.map($));
		return i.sizes.filter((t) => !e.has($(t)));
	}), m = Rt(o);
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
	function _(t) {
		let n = Ht(t, e);
		n && l((e) => e.some((e) => $(e) === $(n)) ? e : [...e, n]);
	}
	function v(e) {
		l((t) => t.some((t) => $(t) === $(e)) ? t.filter((t) => $(t) !== $(e)) : [...t, e]);
	}
	function y(e) {
		d((t) => t.some((t) => $(t) === $(e)) ? t.filter((t) => $(t) !== $(e)) : [...t, e]);
	}
	function b(e) {
		let t = Bt(e);
		t && (!m.sizes.some((e) => $(e) === $(t)) && !f.some((e) => $(e) === $(t)) && p((e) => [...e, t]), d((e) => e.some((e) => $(e) === $(t)) ? e : [...e, t]));
	}
	function x(e) {
		s(e), Zt(e), d([]), p([]);
	}
	return {
		scale: m,
		scaleId: o,
		changeScale: x,
		colours: c,
		addColour: _,
		toggleColour: v,
		sizes: h,
		shownSizes: g,
		isPicked: (e) => u.some((t) => $(t) === $(e)),
		toggleSize: y,
		addSize: b,
		pickAll: () => d(g),
		pickNone: () => d([])
	};
}
// src/modules/products/components/MatrixAxes.tsx
var en = "inline-flex items-center gap-1 min-h-9 px-3 rounded-[10px] text-[15px] transition-colors bg-sq-blue/[0.08] ring-2 ring-inset ring-sq-blue text-sq-blue font-semibold", tn = "inline-flex items-center gap-1 min-h-9 px-3 rounded-[10px] text-[15px] transition-colors bg-sq-surface ring-1 ring-inset ring-sq-divider text-sq-text font-medium hover:bg-sq-sidebar";
function nn({ size: e, pressed: t, onClick: n }) {
	let r = St(e);
	return /* @__PURE__ */ R("button", {
		type: "button",
		"aria-label": e,
		"aria-pressed": t,
		title: r ?? void 0,
		className: `${t ? en : tn} ${r ? "!flex-col !gap-0 !py-1 leading-tight" : ""}`,
		onClick: n,
		children: [/* @__PURE__ */ L("span", { children: e }), r && /* @__PURE__ */ L("span", {
			"aria-hidden": "true",
			className: `text-[11px] font-normal ${t ? "text-sq-blue/80" : "text-sq-muted"}`,
			children: r
		})]
	});
}
function rn({ axes: e, vocabulary: n, resetKey: r = 0 }) {
	let [i, o] = a("");
	t(() => {
		r !== 0 && o("");
	}, [r]);
	let s = n.filter((t) => !e.colours.some((e) => $(e) === $(t.name))).slice(0, 14);
	return /* @__PURE__ */ R("div", {
		className: "space-y-2",
		children: [
			/* @__PURE__ */ L("p", {
				className: Qt,
				children: "Кольори"
			}),
			e.colours.length > 0 && /* @__PURE__ */ L("div", {
				className: "flex flex-wrap gap-2",
				role: "group",
				"aria-label": "Обрані кольори",
				children: e.colours.map((t) => /* @__PURE__ */ R("button", {
					type: "button",
					className: en,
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
					className: tn,
					onClick: () => e.toggleColour(t.name),
					children: ["+ ", t.name]
				}, t.name))
			})
		]
	});
}
function an({ axes: e, resetKey: n = 0 }) {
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
						className: Qt,
						children: "Розміри — яка сітка"
					}), /* @__PURE__ */ L("select", {
						className: "sq-input",
						"aria-label": "Сітка розмірів",
						value: e.scaleId,
						onChange: (t) => e.changeScale(t.target.value),
						children: Ft.map((e) => /* @__PURE__ */ L("option", {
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
				children: e.shownSizes.map((t) => /* @__PURE__ */ L(nn, {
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
function on(e) {
	let t = e.replace(/\s/g, "").replace(",", ".");
	if (t === "") return null;
	let n = Number(t);
	return !Number.isFinite(n) || n < 0 ? null : Math.round(n * 100);
}
function sn({ unit: e, vocabulary: n, existing: o, archived: s, autoBarcode: c, onChange: l, resetKey: u = 0, tagIds: d }) {
	let f = $t({
		vocabulary: n,
		resetKey: u
	}), { colours: p, sizes: m } = f, [h, g] = a(""), [_, v] = a(""), [y, b] = a("0"), [x, S] = a(""), [C, w] = a({});
	t(() => {
		u !== 0 && (w({}), S(""));
	}, [u]);
	let T = r(() => Gt(o ?? []), [o]), E = r(() => Gt((s ?? []).map((e) => ({ attributes: e.attributes }))), [s]), D = r(() => Wt(p, m), [p, m]), O = r(() => D.map((e) => {
		let t = Ut(e), n = T.has(t) && (o?.length ?? 0) > 0, r = !n && (s?.length ?? 0) > 0 && E.has(t);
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
		let e = O.filter((e) => !e.exists && !e.edit.removed), t = Jt(x, e.map((e) => e.edit.sku));
		return {
			byKey: new Map(e.map((e, n) => [e.key, t.skus[n] ?? ""])),
			problem: t.problem
		};
	}, [O, x]), A = r(() => {
		let t = O.filter((e) => !e.exists && !e.edit.removed), n = O.filter((e) => e.exists && !e.inArchive).length, r = O.filter((e) => e.inArchive).length, i = on(h), a = on(_), s = y.trim() === "" ? 0 : Number(y), c = null, l = [];
		O.length > 200 ? c = "Забагато варіантів (найбільше 200) — оберіть менше кольорів чи розмірів" : (o?.length ?? 0) > 0 && p.length === 0 && m.length === 0 ? c = "Оберіть кольори й розміри" : t.length === 0 && ((o?.length ?? 0) > 0 || r > 0) ? c = r > 0 && n > 0 ? "Ці варіанти вже є або в архіві — архівні поверніть на картці («Архівні варіанти»)" : r > 0 ? "Ці варіанти в архіві — поверніть їх на картці («Архівні варіанти»)" : n > 0 ? "Усі ці варіанти вже є" : "Оберіть кольори й розміри" : _.trim() !== "" && a == null ? c = "Закупівельна ціна — число" : (!Number.isInteger(s) || s < 0) && (c = "Залишок — ціле число, не менше нуля");
		for (let n of t) {
			let t = n.edit.price != null && n.edit.price.trim() !== "" ? on(n.edit.price) : i;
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
			/* @__PURE__ */ L(rn, {
				axes: f,
				vocabulary: n,
				resetKey: u
			}),
			/* @__PURE__ */ L(an, {
				axes: f,
				resetKey: u
			}),
			/* @__PURE__ */ R("div", {
				className: "grid gap-3 sm:grid-cols-3",
				children: [
					/* @__PURE__ */ R("label", {
						className: "flex flex-col gap-1.5",
						children: [/* @__PURE__ */ L("span", {
							className: Qt,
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
							className: Qt,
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
							className: Qt,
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
						captionClass: Qt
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
function cn(e) {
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
function ln(e, t) {
	return Object.keys(e.attributes).length > 0 || e.unit !== t || e.price.trim() !== "" || e.qty.trim() !== "1" || e.sku.trim() !== "" || e.barcode.trim() !== "" || e.pack.qty.trim() !== "" || e.pack.label.trim() !== "" || e.components.length > 0 || (e.recipeYield ?? "").trim() !== "";
}
function un(e, t, n = !1, r = !1) {
	return {
		attributes: e.attributes,
		unit: e.unit,
		sku: e.sku.trim() || void 0,
		barcode: e.barcode.trim() || void 0,
		price_cents: x(e.price),
		quantity: t === "derived" || r ? 0 : At(e.qty, n),
		pack_qty: e.pack.qty.trim() === "" ? null : Number(e.pack.qty),
		pack_label: e.pack.label.trim() === "" ? null : e.pack.label,
		...t ? {
			components: e.components,
			recipe_yield: be(e.recipeYield)
		} : {}
	};
}
// src/modules/products/components/AddVariantsDialog.tsx
function dn({ productId: e, vertical: t, colours: n, existing: r, archived: i, shape: o, partOptions: s, tagIds: c, onAdded: l, onClose: u }) {
	let d = zt(t.attributes) && o === "", [p, m] = a(null), [h, g] = a(() => cn(t.defaultUnit)), _ = ue(), [v, y] = a(null), [b, S] = a(!1), C = d ? p?.variants.length ?? 0 : 0, w = d ? C > 0 ? `Додати варіантів: ${C}` : "Додати варіанти" : "Додати варіант";
	async function T(n) {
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
				l(d ? await f.addVariants(e, p.variants) : await f.addVariant(e, un(h, o, Et(t, h.unit), _)));
			} catch (e) {
				y(He(e, d ? "Не вдалося додати варіанти" : "Не вдалося додати варіант"));
			} finally {
				S(!1);
			}
		}
	}
	return /* @__PURE__ */ L(P, {
		title: "Додати варіанти",
		description: d ? "Оберіть кольори й розміри — кожна комбінація стане варіантом. Те, що вже є на картці, не дублюється." : void 0,
		size: d ? "lg" : "md",
		onClose: u,
		onSubmit: T,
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
			children: d ? /* @__PURE__ */ L(sn, {
				unit: t.defaultUnit,
				vocabulary: n,
				existing: r,
				archived: i,
				autoBarcode: t.autoBarcode === !0,
				onChange: m,
				tagIds: c
			}) : /* @__PURE__ */ L(jt, {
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
function fn({ variants: e, weighedUnits: t = [], onRestore: n }) {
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
								r && e.quantity !== 0 ? ` · залишок ${kt(e.quantity, e.unit, t.includes(e.unit))}` : ""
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
function pn(e) {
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
function mn(e, t) {
	let n = ["Зникне з каси. Історія продажів збережеться."];
	return e && t.stock && e.quantity > 0 && n.push(`На залишку ${kt(e.quantity, e.unit, t.weighed)} — вони лишаться за варіантом в архіві.`), e && t.codes && e.sku.trim() !== "" && n.push(`Артикул ${e.sku.trim()} лишиться зайнятим.`), n.push("Повернути можна тут же — «Архівні варіанти»."), n.join(" ");
}
// src/modules/products/components/ProductGallery.tsx
function hn({ photo: e }) {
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
function gn({ photos: e, colors: n, change: r, server: o, resolve: s }) {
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
				let r = await at(t, it);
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
	function C() {
		let { photo: e, index: t } = u[u.length - 1], n = {
			...e,
			key: "local-" + g.current++
		};
		d(u.slice(0, -1)), r((e) => [
			...e.slice(0, t),
			n,
			...e.slice(t)
		]), n.file && !n.error && b(n.key, n.file);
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
						children: o.map((e) => /* @__PURE__ */ R("div", { children: [/* @__PURE__ */ L(hn, { photo: e }), e.color ?? "Для всіх"] }, e.key))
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
						/* @__PURE__ */ L(hn, { photo: t }),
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
						onClick: C,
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
function _n({ value: e, onChange: t, hints: n = [] }) {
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
function vn({ value: e, onChange: t, codes: n, title: r = "Позначки в QR-меню", hint: i }) {
	let a = n ? We.filter((e) => n.includes(e.code)) : We;
	function o(n) {
		let r = new Set(e);
		r.has(n) ? r.delete(n) : r.add(n), t(We.map((e) => e.code).filter((e) => r.has(e)));
	}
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
				children: a.map((t) => {
					let n = e.includes(t.code);
					return /* @__PURE__ */ L("button", {
						type: "button",
						onClick: () => o(t.code),
						"aria-pressed": n,
						"data-testid": `menu-label-chip-${t.code}`,
						className: `inline-flex items-center min-h-9 px-3 rounded-[10px] text-[15px] transition-colors ${n ? "bg-sq-blue/[0.08] ring-2 ring-inset ring-sq-blue text-sq-blue font-semibold" : "bg-sq-surface ring-1 ring-inset ring-sq-divider text-sq-text font-medium hover:bg-sq-sidebar"}`,
						children: t.label
					}, t.code);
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
function yn(e) {
	let t = String(e.product_name ?? "").split(",")[0].trim();
	if (t === "") return "";
	let n = (e.label ?? "").trim(), r = n ? `${t} ${n}` : t;
	return r.length > 1 && r[1] === r[1].toLocaleUpperCase("uk") && r[1] !== r[1].toLocaleLowerCase("uk") ? r : r.charAt(0).toLocaleLowerCase("uk") + r.slice(1);
}
function bn(e) {
	let t = [], n = /* @__PURE__ */ new Set();
	for (let r of e?.variants ?? []) if (r.is_active !== !1) for (let e of r.components ?? []) {
		let r = yn(e), i = r.toLocaleLowerCase("uk");
		r === "" || n.has(i) || (n.add(i), t.push(r));
	}
	return t;
}
function xn(e, t) {
	return e.toLocaleLowerCase("uk").includes(t.toLocaleLowerCase("uk"));
}
function Sn(e, t) {
	let n = e.replace(/\s+$/, "");
	return n === "" ? t.charAt(0).toLocaleUpperCase("uk") + t.slice(1) : /[,;]$/.test(n) ? `${n} ${t}` : `${n}, ${t}`;
}
function Cn(e, t) {
	return t.filter((t) => !xn(e, t)).reduce(Sn, e);
}
// src/modules/products/components/DishFactsFields.tsx
function wn({ words: e, text: t, onChange: n }) {
	let r = e.filter((e) => !xn(t, e));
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
			onClick: () => n(Sn(t, e)),
			"data-testid": "composition-hint-word",
			children: ["+ ", e]
		}, e)), r.length > 1 && /* @__PURE__ */ L("button", {
			type: "button",
			className: "min-h-8 px-2.5 rounded-full text-[14px] font-semibold text-sq-blue hover:bg-sq-blue/10",
			onClick: () => n(Cn(t, r)),
			"data-testid": "composition-hint-all",
			children: "Додати всі"
		})] })]
	});
}
function Tn({ composition: e, onComposition: t, allergens: n, onAllergens: r, menuLabels: i, onMenuLabels: a, kcal: o, onKcal: s, strength: c, onStrength: l, prepMinutes: u, onPrepMinutes: d, recipeWords: f = [], allergenHints: p = [] }) {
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
		/* @__PURE__ */ L(wn, {
			words: f,
			text: e,
			onChange: t
		}),
		/* @__PURE__ */ L(_n, {
			value: n,
			onChange: r,
			hints: p
		}),
		/* @__PURE__ */ L(vn, {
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
function En({ photoField: e, value: t, onPatch: r, showShape: i, showDishFacts: a, recipeWords: o, allergenHints: s, online: c = !1 }) {
	let l = n(), u = "text-[13px] text-sq-muted";
	return /* @__PURE__ */ R("div", {
		className: "grid sm:grid-cols-2 gap-x-4 gap-y-4",
		children: [
			e ?? /* @__PURE__ */ L(ot, {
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
								children: ve.map((e) => /* @__PURE__ */ L("option", {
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
			a && /* @__PURE__ */ L(Tn, {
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
function Dn({ group: e, on: t, note: n, onToggle: r }) {
	let i = Qe(e, 5);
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
function On({ groups: e, products: t, attached: n, productId: i, tagIds: o, dish: s, onAdd: c, onCreate: l, onClose: u }) {
	let [d, f] = a("groups"), [p, m] = a(""), [h, g] = a([]), _ = W(s), v = qe(p), y = r(() => e.filter((e) => e.is_active && !n.includes(e.id)), [e, n]), b = r(() => Je(e, t, o, {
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
		return t === 0 ? "ще ніде не питають" : tt(t, _);
	}, S = y.filter((e) => et(e, v)).sort((e, t) => (t.product_ids?.length ?? 0) - (e.product_ids?.length ?? 0) || e.name.localeCompare(t.name, "uk")), C = new Set(b.map((e) => e.group.id)), w = v.length === 0 && b.length > 0, T = w ? S.filter((e) => !C.has(e.id)) : S, E = r(() => t.filter((e) => e.is_active && e.id !== i && (e.modifier_group_ids?.length ?? 0) > 0).sort((e, t) => e.name.localeCompare(t.name, "uk")), [t, i]), D = r(() => new Map(e.map((e) => [e.id, e])), [e]), k = E.filter((e) => Ye(e.name, v)).slice(0, 40);
	function A(e) {
		g((t) => t.includes(e) ? t.filter((t) => t !== e) : [...t, e]);
	}
	function ee(e) {
		return `питають ${e.asking} з ${e.outOf} схожих · ${x(e.group)}`;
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
							children: b.map((e) => /* @__PURE__ */ L(Dn, {
								group: e.group,
								on: h.includes(e.group.id),
								note: ee(e),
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
							children: T.map((e) => /* @__PURE__ */ L(Dn, {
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
function kn({ groups: e, products: t, value: n, onChange: i, productId: o, productName: s, tagIds: c, options: l, dish: u, onGroupSaved: d }) {
	let [f, p] = a(null), m = W(u), h = r(() => new Map(e.map((e) => [e.id, e])), [e]), g = r(() => Je(e, t, c, {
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
					let a = v(r), o = Qe(r, 5);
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
											children: a.count === 0 ? "лише тут" : `ще ${tt(a.count, m)}`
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
						title: Qe(e.group, 6),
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
			f?.kind === "picker" && /* @__PURE__ */ L(On, {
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
			f?.kind === "create" && /* @__PURE__ */ L(Ke, {
				group: null,
				initialName: f.name,
				options: l,
				dish: u,
				onSaved: (e) => {
					d(e), i([...n, e.id]), p(null);
				},
				onClose: () => p(null)
			}),
			f?.kind === "edit" && /* @__PURE__ */ L(Ke, {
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
function An(e, t) {
	let n = [];
	for (let r of e) if (r.is_active && r.id !== t && r.kind === "composite") for (let e of r.variants) e.is_active && e.components?.length && n.push({
		key: `v${e.id}`,
		title: e.label ? `${r.name} · ${e.label}` : r.name,
		sibling: !1,
		components: e.components.map(me)
	});
	return n.sort((e, t) => e.title.localeCompare(t.title, "uk"));
}
function jn({ draft: e, productId: n, products: o, options: s, costs: c, units: l, dish: u, onPatchDraft: d, onPatchVariant: f, onProductCreated: p, onSetCost: m }) {
	let [h, g] = a(null), [_] = Pe(), v = S((e) => e.auth?.store.name ?? ""), { print: y, portal: b } = Ne(), C = r(() => An(o, n), [o, n]), w = u ? "Рецепт" : "Склад", T = i(null);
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
		title: Ie(e),
		sibling: !0,
		components: e.components
	})), A = (e) => {
		if (e.components.length === 0) return "немає рецепта";
		let t = pe(_e(c, e.components, e.id, be(e.recipeYield) ?? 1), x(e.price));
		return t == null ? "собівартість невідома" : he(t);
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
							children: Ie(e)
						}), /* @__PURE__ */ L("span", {
							className: "block text-[12px] text-sq-muted tabular-nums",
							children: A(e)
						})]
					}, e.id);
				})
			}),
			/* @__PURE__ */ L(fe, {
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
				onPrint: () => y(De({
					store: v,
					title: e.name.trim(),
					size: D.label,
					components: D.components,
					index: c,
					batch: {
						amount: be(D.recipeYield) ?? 1,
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
var Mn = [
	"new",
	"hit",
	"recommended"
];
// src/modules/products/components/TechCardLine.tsx
function Nn({ card: e }) {
	if (!e) return null;
	let t = Oe(e);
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
				children: he(e.food_cost_bps)
			}),
			" · за останніми цінами закупівлі"
		]
	});
}
// src/modules/products/components/ProductSide.tsx
function Pn({ checked: e, onChange: t }) {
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
function Fn({ checked: e, onChange: t }) {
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
function In({ checked: e, onChange: t }) {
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
function Ln({ checked: e, onChange: t }) {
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
function Rn({ value: e, onPatch: t }) {
	let n = e.sellable && !e.onlineHidden, r = e.menuLabels.some((e) => Mn.includes(e));
	return !n && !r ? null : /* @__PURE__ */ L(vn, {
		value: e.menuLabels,
		onChange: (e) => t({ menuLabels: e }),
		codes: Mn,
		title: "Позначки",
		hint: n ? /* @__PURE__ */ L(I, { children: "«Новинка» і «Хіт» — значки на картці товару, «Рекомендуємо» — добірка на головній, коли так позначено щонайменше 4 товари в наявності. Ставите й знімаєте їх ви самі." }) : /* @__PURE__ */ L("span", {
			className: "text-amber-700",
			"data-testid": "site-labels-unseen",
			children: e.sellable ? "Товар не показується на сайті, тож цих позначок ніхто не бачить. Зніміть їх або поверніть товар на сайт." : "Товар не продається на касі, тож на сайті його немає і цих позначок ніхто не бачить. Зніміть їх."
		})
	});
}
function zn({ value: e, choices: t, onChange: n }) {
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
function Bn({ value: e, onPatch: t, fiscalOn: n = !0 }) {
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
function Vn({ value: e, onPatch: t, flatTags: n, groups: r, products: i = [], productId: a, modifierOptions: o = [], dish: s = !0, onGroupSaved: c, showModifiers: l = !0, techCards: u, variants: d, askMenuHidden: f = !1, askOnlineHidden: p = !1, askSiteLabels: m = !1, askTillHome: h = !1, registers: g = [], askExcise: _ = !1, fiscalOn: v = !0, corkage: y = !1 }) {
	function b(n) {
		t({ tagIds: e.tagIds.includes(n) ? e.tagIds.filter((e) => e !== n) : [...e.tagIds, n] });
	}
	let x = (d ?? []).filter((e) => u?.has(e.id)), S = ue();
	return /* @__PURE__ */ R("div", {
		className: "space-y-7",
		children: [
			/* @__PURE__ */ R("section", {
				className: "space-y-3",
				children: [
					/* @__PURE__ */ L(M, { title: S ? "QR-меню" : "На касі" }),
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
					!S && /* @__PURE__ */ L(Pn, {
						checked: e.sellable,
						onChange: (e) => t({ sellable: e })
					}),
					h && e.sellable && /* @__PURE__ */ L(Fn, {
						checked: e.tillHome,
						onChange: (e) => t({ tillHome: e })
					}),
					f && /* @__PURE__ */ L(In, {
						checked: e.menuHidden,
						onChange: (e) => t({ menuHidden: e })
					}),
					g.length > 1 && /* @__PURE__ */ L(zn, {
						value: e.fiscalRegister,
						choices: g,
						onChange: (e) => t({ fiscalRegister: e })
					}),
					_ && /* @__PURE__ */ L(Bn, {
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
					/* @__PURE__ */ L(Ln, {
						checked: e.onlineHidden,
						onChange: (e) => t({ onlineHidden: e })
					}),
					m && /* @__PURE__ */ L(Rn, {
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
					children: [n.map((t) => {
						let r = e.tagIds.includes(t.id);
						return /* @__PURE__ */ R("label", {
							className: `inline-flex items-center gap-2 min-h-9 px-3 rounded-[10px] text-[15px] cursor-pointer transition-colors ${r ? "bg-sq-blue/[0.08] ring-1 ring-inset ring-sq-blue/40 text-sq-text font-medium" : "bg-sq-surface ring-1 ring-inset ring-sq-divider text-sq-text hover:bg-sq-sidebar"}`,
							children: [
								/* @__PURE__ */ L("input", {
									type: "checkbox",
									className: N,
									checked: r,
									onChange: () => b(t.id)
								}),
								/* @__PURE__ */ L(le, { color: t.color }),
								ce(n, t)
							]
						}, t.id);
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
				}), /* @__PURE__ */ L(kn, {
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
			x.length > 0 && /* @__PURE__ */ R("section", {
				className: "space-y-2",
				children: [/* @__PURE__ */ L(M, { title: "Собівартість" }), x.map((e) => /* @__PURE__ */ R("div", {
					className: "space-y-0.5",
					children: [x.length > 1 && /* @__PURE__ */ L("p", {
						className: "text-[13px] font-semibold text-sq-secondary",
						children: Ie(e)
					}), /* @__PURE__ */ L(Nn, { card: u?.get(e.id) })]
				}, e.id))]
			})
		]
	});
}
// src/modules/products/components/ProductHistory.tsx
var Hn = 5;
function Un({ productId: e, version: n }) {
	let [r, i] = a(null);
	return t(() => {
		let t = !0;
		return Ge({
			entity: "product",
			entityId: e,
			limit: Hn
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
		}), /* @__PURE__ */ L(Ue, {
			rows: r.changes,
			showName: !1
		})]
	});
}
// src/modules/products/components/BottleField.tsx
function Wn({ value: e, unit: t, pack: n, excise: r, onChange: i }) {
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
function Gn({ priceCents: e, compareAtCents: t, onChange: n }) {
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
function Kn({ variant: e, shape: t, vertical: n, colours: r, bottle: i, tagIds: o, onApply: s, onArchive: c, onClose: l }) {
	let u = ue(), [d, f] = a(e), [p, m] = a(null), h = (e) => f((t) => ({
		...t,
		...e
	})), g = Et(n, d.unit), _ = ye(d.unit), v = t !== "", y = n.attributes.find((e) => e.key === "color" && e.type === "text"), b = y ? n.attributes.filter((e) => e.key !== "color") : n.attributes, S = d.attributes.color == null ? "" : String(d.attributes.color);
	function C(e) {
		let t = { ...d.attributes };
		e === "" ? delete t.color : t.color = e, h({ attributes: t });
	}
	function w(e) {
		e.preventDefault(), x(d.price) <= 0 ? m("Вкажіть ціну") : s(d);
	}
	return /* @__PURE__ */ L(P, {
		title: Ie(e),
		description: "Зміни потраплять у картку після «Готово» і збережуться кнопкою «Зберегти».",
		onClose: l,
		onSubmit: w,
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
									t && C(Ht(t, r));
								}
							}),
							/* @__PURE__ */ L("datalist", {
								id: "variant-sheet-colours",
								children: r.map((e) => /* @__PURE__ */ L("option", { value: e.name }, e.name))
							})
						]
					}), /* @__PURE__ */ L(ct, {
						className: "contents",
						schema: b,
						value: d.attributes,
						onChange: (e) => h({ attributes: e }),
						unit: u ? void 0 : {
							value: d.unit,
							options: n.units,
							onChange: (e) => h({ unit: e }),
							labels: Dt(n)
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
								children: Ot(g, d.unit)
							}),
							/* @__PURE__ */ L("input", {
								className: "sq-input tabular-nums",
								inputMode: "decimal",
								placeholder: Ot(g, d.unit),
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
				/* @__PURE__ */ L(Gn, {
					priceCents: x(d.price),
					compareAtCents: d.compareAtCents,
					onChange: (e, t) => h({
						price: Se(e),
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
							}), /* @__PURE__ */ L(wt, { onGenerated: (e) => h({ barcode: e }) })]
						})]
					})]
				}),
				!u && /* @__PURE__ */ L(Tt, {
					qty: d.pack.qty,
					label: d.pack.label,
					unit: d.unit,
					onChange: (e) => h({ pack: e })
				}),
				!u && (i?.excise.on && d.unit === "мл" || (d.bottleMl ?? "").trim() !== "") && /* @__PURE__ */ L(Wn, {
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
							children: kt(d.quantity, d.unit, g)
						}),
						t === "derived" ? " — рахується зі складників" : " — змінюється документами складу"
					]
				})
			]
		})
	});
}
// src/modules/products/components/SaleCodeField.tsx
var qn = {
	title: "Наступний код у вашій нумерації кодів продажу",
	group: "Серії кодів продажу",
	empty: "Поки жодного коду з номером — наберіть перший самі (наприклад A1), далі підкажемо наступний.",
	failed: "Не вдалося прочитати коди продажу. Спробуйте ще раз."
};
async function Jn(e) {
	let t = e.length > 0 ? `?tag=${e.join(",")}` : "";
	return (await f.posRequest("get", `/variants/sale-code-series${t}`)).series;
}
function Yn({ value: e, onChange: t, tagIds: n, caption: r = "Код продажу (ефір)", captionClass: i }) {
	return /* @__PURE__ */ L(Z, {
		value: e,
		onChange: t,
		tagIds: n,
		caption: r,
		captionClass: i,
		loadSeries: Jn,
		words: qn
	});
}
// src/modules/products/lib/saleCodeRows.ts
function Xn(e) {
	return typeof e == "string" && e.trim() !== "" ? e.trim() : null;
}
function Zn(e) {
	let t = [];
	for (let n of e) {
		let e = Xn(n.attributes.color);
		e && !t.includes(e) && t.push(e);
	}
	return t;
}
function Qn(e, t) {
	let n = Object.keys(e), r = Object.keys(t).filter((e) => Xn(t[e]) !== null);
	return n.length === r.length && n.every((n) => Xn(t[n]) === e[n]);
}
function $n(e, t) {
	let n = Object.keys(e);
	if (n.length === 0) return { kind: "model" };
	if (n.length === 1 && n[0] === "color") return {
		kind: "colour",
		colour: e.color
	};
	let r = t.find((t) => Qn(e, t.attributes));
	return r ? {
		kind: "variant",
		variantId: r.id
	} : {
		kind: "custom",
		filter: e
	};
}
function er(e, t) {
	switch (e.kind) {
		case "model": return {};
		case "colour": return { color: e.colour };
		case "custom": return e.filter;
		case "variant": {
			let n = t.find((t) => t.id === e.variantId), r = {};
			for (let [e, t] of Object.entries(n?.attributes ?? {})) {
				let n = Xn(t);
				n !== null && (r[e] = n);
			}
			return r;
		}
	}
}
function tr(e, t) {
	switch (e.kind) {
		case "model": return "Уся модель";
		case "colour": return e.colour;
		case "variant": return t.find((t) => t.id === e.variantId)?.label || "Варіант";
		case "custom": return Object.values(e.filter).join(" · ");
	}
}
function nr(e) {
	switch (e.kind) {
		case "model": return "model";
		case "colour": return `colour:${e.colour}`;
		case "variant": return `variant:${e.variantId}`;
		case "custom": return `custom:${JSON.stringify(e.filter)}`;
	}
}
function rr(e, t) {
	let n = e.map((e) => {
		let n = $n(e.filter, t);
		return {
			key: nr(n),
			scope: n,
			code: e.code
		};
	}), r = n.some((e) => e.scope.kind === "model"), i = Zn(t);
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
function ir(e, t) {
	let n = nr(t);
	return e.some((e) => e.key === n) ? null : [...e, {
		key: n,
		scope: t,
		code: ""
	}];
}
function ar(e, t) {
	return e.filter((e) => e.code.trim() !== "").map((e) => ({
		code: e.code.trim(),
		filter: er(e.scope, t)
	}));
}
function or(e, t, n) {
	let r = (e) => e.map((e) => `${e.code.toUpperCase()}|${JSON.stringify(Object.entries(e.filter).sort())}`).sort().join("\n");
	return r(ar(e, n)) !== r(t);
}
// src/modules/products/components/SaleCodesSection.tsx
function sr(e) {
	let t = e?.response?.data;
	return typeof t?.error == "string" ? t.error : "Не вдалося зберегти коди. Спробуйте ще раз.";
}
function cr({ productId: e, variants: n, tagIds: i }) {
	let [o, s] = a(null), [c, l] = a([]), [u, d] = a(!1), [p, m] = a(null), [h, g] = a(!1), _ = r(() => n.filter((e) => e.id > 0), [n]);
	t(() => {
		let t = !0;
		return f.posRequest("get", `/products/${e}/sale-codes`).then((e) => {
			if (!t) return;
			let n = e.codes.map(({ code: e, filter: t }) => ({
				code: e,
				filter: t
			}));
			s(n), l(rr(n, _));
		}).catch(() => t && m("Не вдалося прочитати коди продажу.")), () => {
			t = !1;
		};
	}, [e]);
	let v = o !== null && or(c, o, _), y = [
		{
			value: "model",
			label: "усієї моделі"
		},
		...Zn(_).map((e) => ({
			value: `colour:${e}`,
			label: `кольору «${e}»`
		})),
		..._.map((e) => ({
			value: `variant:${e.id}`,
			label: `варіанта «${e.label}»`
		}))
	].filter((e) => !c.some((t) => t.key === e.value));
	function b(e) {
		let t = e === "model" ? { kind: "model" } : e.startsWith("colour:") ? {
			kind: "colour",
			colour: e.slice(7)
		} : {
			kind: "variant",
			variantId: Number(e.slice(8))
		}, n = ir(c, t);
		n && l(n);
	}
	async function x() {
		if (!u) {
			d(!0), m(null), g(!1);
			try {
				let t = (await f.posRequest("put", `/products/${e}/sale-codes`, { codes: ar(c, _) })).codes.map(({ code: e, filter: t }) => ({
					code: e,
					filter: t
				}));
				s(t), l(rr(t, _)), g(!0);
			} catch (e) {
				m(sr(e));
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
							children: /* @__PURE__ */ L(Yn, {
								value: e.code,
								onChange: (t) => l((n) => n.map((n) => n.key === e.key ? {
									...n,
									code: t
								} : n)),
								tagIds: i,
								caption: tr(e.scope, _),
								captionClass: "text-sm font-medium text-sq-text"
							})
						}), /* @__PURE__ */ L("button", {
							type: "button",
							className: "min-h-9 shrink-0 text-sm text-sq-secondary hover:text-red-600",
							onClick: () => l((t) => t.filter((t) => t.key !== e.key)),
							"aria-label": `Прибрати код · ${tr(e.scope, _)}`,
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
							onChange: (e) => e.target.value && b(e.target.value),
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
						onClick: () => void x(),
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
var lr = "sq-input !min-h-10 !h-10 !py-0 text-[15px] min-w-0";
function ur({ variants: e, weighedUnits: t = [], derived: n, composite: r, rowErrors: i, onPatch: a, onOpen: o, onAdd: s, addLabel: c }) {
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
					let s = Ie(e), c = i[e.id], u = e.compareAtCents != null && e.compareAtCents > 0;
					return /* @__PURE__ */ L(dr, {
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
function dr({ v: e, weighed: t, name: n, error: r, marked: i, derived: a, composite: o, stock: s = !0, onPatch: c, onOpen: l }) {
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
						className: `${lr} tabular-nums w-24`,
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
				children: [a ? "до " : "", t ? kt(e.quantity, e.unit, !0) : /* @__PURE__ */ R(I, { children: [e.quantity, e.unit ? /* @__PURE__ */ R("span", {
					className: "text-[13px] text-sq-muted",
					children: [" ", e.unit]
				}) : null] })]
			}),
			s && /* @__PURE__ */ L("td", {
				className: "align-middle",
				children: /* @__PURE__ */ L("input", {
					className: `${lr} w-28`,
					"aria-label": `Артикул · ${n}`,
					value: e.sku,
					onChange: (t) => c(e.id, { sku: t.target.value })
				})
			}),
			s && /* @__PURE__ */ L("td", {
				className: "align-middle",
				children: e.barcode === "" ? /* @__PURE__ */ L(wt, {
					label: "Згенерувати",
					className: "text-[15px] font-semibold text-sq-blue whitespace-nowrap min-h-10 px-1",
					onGenerated: (t) => c(e.id, { barcode: t })
				}) : /* @__PURE__ */ L("input", {
					className: `${lr} tabular-nums w-36`,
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
var fr = {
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
}, pr = new Set(V.map((e) => e.code));
function mr(e) {
	let t = e.toLocaleLowerCase("uk").replace(/[ʼ’`]/g, "'").split(/[^\p{L}']+/u).filter(Boolean), n = [];
	for (let e of V) {
		let r = fr[e.code] ?? [];
		t.some((e) => r.some((t) => t.test(e))) && n.push(e.code);
	}
	return n;
}
var hr = 3;
function gr(e, t) {
	let n = /* @__PURE__ */ new Map();
	for (let e of t) e.variants?.forEach((t, r) => n.set(t.id, {
		product: e,
		variantIndex: r
	}));
	let r = /* @__PURE__ */ new Map(), i = (e, t, n) => {
		if (!pr.has(e)) return;
		let i = r.get(e) ?? {
			from: [],
			fromCard: !1
		};
		t && !i.from.includes(t) && i.from.push(t), i.fromCard || (i.fromCard = n), r.set(e, i);
	}, a = (e, t, r, o) => {
		for (let s of e ?? []) {
			let e = yn(s), c = t ?? e;
			for (let e of mr(String(s.product_name ?? ""))) i(e, c, !1);
			let l = Number(s.component_variant_id), u = Number.isFinite(l) ? n.get(l) : void 0;
			if (!u || o.has(l)) continue;
			for (let e of u.product.allergens ?? []) i(e, c, !0);
			if (r + 1 >= hr) continue;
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
async function _r() {
	try {
		let e = await f.posRequest("get", "/store/public-menu"), t = e.enabled && typeof e.url == "string" ? e.url : null;
		return t && /^https?:\/\//.test(t) ? t : null;
	} catch {
		return null;
	}
}
function vr(e, t) {
	return `${e.replace(/\/+$/, "")}/d/${t}`;
}
async function yr() {
	try {
		return (await f.posRequest("get", "/store/profile")).corkage_product?.id ?? null;
	} catch {
		return null;
	}
}
// \0@oxc-project+runtime@0.161.0/helpers/esm/typeof.js
function br(e) {
	"@babel/helpers - typeof";
	return br = typeof Symbol == "function" && typeof Symbol.iterator == "symbol" ? function(e) {
		return typeof e;
	} : function(e) {
		return e && typeof Symbol == "function" && e.constructor === Symbol && e !== Symbol.prototype ? "symbol" : typeof e;
	}, br(e);
}
// \0@oxc-project+runtime@0.161.0/helpers/esm/toPrimitive.js
function xr(e, t) {
	if (br(e) != "object" || !e) return e;
	var n;
	if (typeof Symbol < "u" && (n = e[Symbol.toPrimitive]) !== void 0) {
		var r = n.call(e, t || "default");
		if (br(r) != "object") return r;
		throw TypeError("@@toPrimitive must return a primitive value.");
	}
	return (t === "string" ? String : Number)(e);
}
// \0@oxc-project+runtime@0.161.0/helpers/esm/toPropertyKey.js
function Sr(e) {
	var t = xr(e, "string");
	return br(t) == "symbol" ? t : t + "";
}
// \0@oxc-project+runtime@0.161.0/helpers/esm/defineProperty.js
function Cr(e, t, n) {
	return (t = Sr(t)) in e ? Object.defineProperty(e, t, {
		value: n,
		enumerable: !0,
		configurable: !0,
		writable: !0
	}) : e[t] = n, e;
}
// src/modules/products/pages/ProductPage.tsx
var wr = class extends Error {
	constructor(e, t) {
		super("variant write failed"), Cr(this, "row", void 0), Cr(this, "cause", void 0), this.row = e, this.cause = t;
	}
};
function Tr() {
	let { id: e } = u();
	return /* @__PURE__ */ L(Er, { id: e }, e ?? "new");
}
function Er({ id: n }) {
	let u = n === void 0 ? "create" : "edit", d = u === "edit" ? Number(n) : 0, m = l(), h = c(), g = C(), _ = S((e) => e.auth?.store.fiscal), v = S((e) => Object.prototype.hasOwnProperty.call(e.auth?.store.module_remotes ?? {}, "online-store")), y = S((e) => {
		let t = e.auth?.store.module_remotes ?? {};
		return ["tiktok-live", "online-store"].some((e) => Object.prototype.hasOwnProperty.call(t, e));
	}), b = ue(), w = r(() => b ? [] : nt(_), [_, b]), T = h.state ?? null, E = T?.list ?? "", [O, k] = a([]), [A, ee] = a([]), [j, te] = a([]), [ne, re] = a(/* @__PURE__ */ new Map()), [N, ce] = a(null), [P, F] = a(null), [le, I] = a(!1), [fe, z] = a(null), [pe, me] = a(T?.flash ?? null), [he, _e] = a({}), [B, ve] = a(!1), ye = S((e) => e.auth?.store.product_gallery), [be, Se] = a(0), [De, Oe] = a(!1), [Ne, Pe] = a(!1), [V, Ue] = a(!1), [We, Ge] = a(0), [Ke, qe] = a(null), [Je, Ye] = a(!1), [H, U] = a(null), [W, Qe] = a(null), [et, tt] = a(0), [G, it] = a(() => cn(g.defaultUnit)), at = r(() => se(A), [A]), ot = r(() => Vt(O), [O]), st = r(() => pn(O.find((e) => e.id === d)), [O, d]), ct = g.maxCompositionDepth ?? 1, K = r(() => $e(O, {
		excludeProductId: d,
		maxDepth: ct
	}), [
		O,
		d,
		ct
	]), lt = r(() => ge(O), [O]), ut = e((e) => {
		k((t) => t.some((t) => t.id === e.id) ? t.map((t) => t.id === e.id ? e : t) : [...t, e]);
	}, []), dt = e(async (e, t) => {
		ut(await f.updateVariant(e, { cost_milli: t }));
	}, [ut]), ft = r(() => $e(O), [O]), pt = e((e) => {
		te((t) => t.some((t) => t.id === e.id) ? t.map((t) => t.id === e.id ? e : t) : [...t, e]);
	}, []), q = r(() => N && P ? Me(N, P) : null, [N, P]), mt = P ? zt(g.attributes) && P.shape === "" : !1, ht = mt ? (W?.variants.length ?? 0) > 0 : ln(G, g.defaultUnit), gt = u === "create" ? P ? Fe(P, ht) : !1 : q ? Te(q) : !1, J = v && ye && !N?.imagesConflict && (u === "create" || N?.hasImages && typeof N.imagesVersion == "number"), _t = N?.imagesConflict || !J && (N?.imagesVersion ?? 0) > 0, vt = u === "create" && mt ? W?.colors ?? [] : [...new Set((u === "create" ? [G] : P?.variants ?? []).map((e) => e.attributes.color).filter((e) => typeof e == "string" && !!e))], yt = De ? "Оберіть версію фото" : P && (q?.gallery || u === "create") && P.photos.length ? Re(P.photos, vt) : null, bt = !!yt || Ne || !!q?.gallery && !J, Y = e(async () => {
		let [e, t, n, r] = await Promise.all([
			f.getProducts(),
			f.getTags(),
			f.listModifierGroups(),
			b ? Promise.resolve([]) : je().catch(() => [])
		]);
		return k(e), ee(t), te(n), re(new Map(r.map((e) => [e.variant_id, e]))), e.find((e) => e.id === d && e.is_active);
	}, [d, b]);
	t(() => {
		let e = !0;
		if (ce(null), F(null), I(!1), u === "create") F(Ee()), Y().catch(() => z("Не вдалося завантажити"));
		else if (!Number.isInteger(d) || d <= 0) I(!0);
		else return Y().then((t) => {
			if (!e) return;
			if (!t) {
				I(!0);
				return;
			}
			let n = Ae(t);
			ce(n), F(n);
		}).catch(() => {
			e && z("Не вдалося завантажити");
		}), () => {
			e = !1;
		};
	}, [
		u,
		d,
		Y
	]), t(() => {
		if (!V) return;
		let e = window.setTimeout(() => Ue(!1), 2500);
		return () => window.clearTimeout(e);
	}, [V]);
	let xt = e((e) => U({
		kind: "leave",
		href: e
	}), []);
	Ze(gt, xt);
	let X = (e) => F((t) => t && {
		...t,
		...e
	});
	function St(e) {
		F((t) => t && {
			...t,
			photos: e(t.photos)
		}), Ue(!1);
	}
	function Ct(e) {
		N && P && (X({
			imageUrl: N.imageUrl,
			imagesVersion: N.imagesVersion,
			photos: e ? P.photos : N.photos
		}), e || Se((e) => e + 1), Oe(!1), z(null));
	}
	let Z = (e, t) => F((n) => n && {
		...n,
		variants: n.variants.map((n) => n.id === e ? {
			...n,
			...t
		} : n)
	});
	function wt(e) {
		let t = e.variants.filter((e) => e.is_active).map(ze);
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
	async function Tt(e, t, n) {
		let r = new Map(n.variants.map((e) => [e.id, e]));
		for (let n of e) try {
			await f.updateVariant(n.id, xe(n, t, b, r.get(n.id)));
		} catch (e) {
			throw new wr(n, e);
		}
	}
	async function Dt(e, t) {
		let n = Me(t, e), r = we(t, e), i = n.variants;
		if (!n.shape) {
			let a = new Set(t.variants.filter((e) => (e.bottleMl ?? "").trim() !== "").map((e) => e.id)), o = i.filter((e) => a.has(e.id) && (e.bottleMl ?? "").trim() === "");
			await Tt(o, e.shape ? "keep" : "omit", t), n.details && await f.updateProduct(d, r), await Tt(i.filter((e) => !o.includes(e)), e.shape ? "keep" : "omit", t);
		} else if (e.shape === "") {
			let n = new Set(t.variants.filter((e) => e.components.length > 0).map((e) => e.id));
			await Tt(e.variants.filter((e) => n.has(e.id) || i.includes(e)), "clear", t), await f.updateProduct(d, {
				...r,
				kind: "simple"
			});
		} else await f.updateProduct(d, {
			...r,
			kind: "composite",
			stock_mode: "own"
		}), await Tt(i, "keep", t), e.shape === "derived" && await f.updateProduct(d, { stock_mode: "derived" });
	}
	async function Ot() {
		if (!(!P || B || bt)) {
			if (z(null), P.name.trim() === "") z("Вкажіть назву");
			else {
				if (mt) {
					if (!W || W.problem || W.variants.length === 0) {
						z(W?.problem ?? "Оберіть кольори й розміри");
						return;
					}
				} else if (x(G.price) <= 0) {
					z("Вкажіть ціну");
					return;
				}
				ve(!0);
				try {
					let e = await f.createProduct({
						...Ce(P),
						...J ? {
							image_url: void 0,
							images: de(P.photos)
						} : {},
						...P.shape ? {
							kind: "composite",
							stock_mode: P.shape
						} : {},
						variants: mt ? W.variants : [un(G, P.shape, Et(g, G.unit), b)]
					}).catch(async (e) => {
						let t = e?.response?.status;
						if (!J || t && t < 500) throw e;
						let n = (await f.getProducts().catch(() => [])).filter((e) => P.photos.length && e.name === P.name.trim() && !O.some((t) => t.id === e.id) && Le(P.photos, Ae(e).photos));
						return n.length === 1 ? n[0] : (Pe(!0), z("Не отримано відповіді. Перевірте список товарів перед повторним створенням."), ve(!1), null);
					});
					if (!e) return;
					let t = [];
					P.groupIds.length && await f.setProductModifierGroups(e.id, P.groupIds).catch(() => t.push("модифікатори")), P.tagIds.length && await f.setProductTags(e.id, P.tagIds).catch(() => t.push("мітки"));
					let n = t.length ? `Товар створено, але не збережено: ${t.join(", ")} — оберіть їх ще раз і натисніть «Зберегти»` : void 0;
					m(`/admin/products/${e.id}`, {
						replace: !0,
						state: {
							list: E,
							...n ? { flash: n } : {}
						}
					});
				} catch (e) {
					z(Be(e, He(e, "Не вдалося створити товар"))), ve(!1);
				}
			}
		}
	}
	async function kt(e) {
		e.preventDefault(), u === "create" ? await Ot() : await At(!1);
	}
	async function At(e) {
		if (!P || !N || !q || B || bt || !gt) return;
		if (z(null), me(null), _e({}), P.name.trim() === "") {
			z("Вкажіть назву");
			return;
		}
		let t = P.sellable ? q.variants.filter((e) => x(e.price) <= 0) : [];
		if (t.length > 0) {
			_e(Object.fromEntries(t.map((e) => [e.id, "Вкажіть ціну"]))), z("Вкажіть ціну");
			return;
		}
		let n = ke(N, P);
		if (!e && n.length > 0) {
			U({
				kind: "clearSku",
				skus: n.map((e) => e.sku)
			});
			return;
		}
		ve(!0);
		let r = !1;
		try {
			await Dt(P, N), q.gallery && (r = !0, await f.updateProduct(d, {
				images: de(P.photos),
				images_version: P.imagesVersion,
				...P.imagesVersion === 0 ? { expected_cover: P.imageUrl } : {}
			}), r = !1), q.tags && await f.setProductTags(d, P.tagIds), q.groups && await f.setProductModifierGroups(d, P.groupIds);
			let e = await Y();
			if (e) {
				let t = Ae(e);
				ce(t), F(t);
			}
			Se((e) => e + 1), Ue(!0), Ge((e) => e + 1);
		} catch (e) {
			if (r) {
				ce({
					...P,
					photos: N.photos,
					tagIds: N.tagIds,
					groupIds: N.groupIds
				});
				let t = q.variants.length ? "Варіанти збережено. " : "";
				z(t + Be(e, "Не вдалося підтвердити збереження фото"));
			} else if (e instanceof wr) {
				let t = He(e.cause, "Не вдалося зберегти варіант");
				_e({ [e.row.id]: t }), z(`${Ie(e.row)}: ${t}`);
			} else P.imageUrl === N.imageUrl ? z(Ve(e, "Не вдалося зберегти")) : z(Be(e, "Не вдалося зберегти товар"));
			try {
				let t = await Y();
				if (t) {
					let n = Ae(t);
					if (ce(n), r && F({
						...n,
						photos: P.photos,
						imageUrl: P.imageUrl,
						imagesVersion: P.imagesVersion,
						tagIds: q.tags ? P.tagIds : n.tagIds,
						groupIds: q.groups ? P.groupIds : n.groupIds
					}), J || X({
						photos: n.photos,
						imageUrl: P.imageUrl === N.imageUrl ? n.imageUrl : P.imageUrl
					}), J) {
						let t = n.hasImages && Le(n.photos, P.photos);
						!q.gallery || t ? (X({
							photos: n.photos,
							imageUrl: n.imageUrl,
							imagesVersion: n.imagesVersion
						}), Se((e) => e + 1), r && t && (z(null), me("Фото збережено"), Ge((e) => e + 1))) : (n.imagesVersion !== P.imagesVersion || n.imageUrl !== P.imageUrl || r && e?.response?.status === 409) && Oe(!0);
					}
				}
			} catch {}
		} finally {
			ve(!1);
		}
	}
	async function Mt(e) {
		try {
			wt(await f.archiveVariant(e)), Ge((e) => e + 1), await Y();
		} catch {
			z("Не вдалося архівувати варіант");
		}
	}
	async function Nt(e) {
		z(null);
		try {
			wt(await f.updateVariant(e, { is_active: !0 })), Ge((e) => e + 1), await Y();
		} catch (e) {
			z(Be(e, "Не вдалося повернути варіант"));
		}
	}
	function Pt(e) {
		U(null), e.kind === "leave" ? m(e.href) : e.kind === "clearSku" ? At(!0) : e.kind === "discard" ? (Se((e) => e + 1), Oe(!1), Pe(!1), u === "create" ? (F(Ee()), Qe(null), tt((e) => e + 1), it(cn(g.defaultUnit))) : N && F(N), _e({}), z(null)) : Mt(e.id);
	}
	let Q = Xe(g), Ft = !b && (Q.canComposite || (N?.shape ?? "") !== ""), [It, Lt] = a(null), [Rt, Bt] = a(null);
	t(() => {
		if (u !== "edit" || !Q.askDishFacts) return;
		let e = !0;
		return _r().then((t) => e && Lt(t)), yr().then((t) => e && Bt(t)), () => {
			e = !1;
		};
	}, [u, Q.askDishFacts]);
	let $ = r(() => u === "edit" ? gr(O.find((e) => e.id === d), O) : [], [
		u,
		O,
		d
	]), Ht = r(() => b ? bn(O.find((e) => e.id === d)) : [], [
		b,
		O,
		d
	]), Ut = v && !Q.askDishFacts, Wt = Ut ? (N?.menuLabels ?? []).filter((e) => !Mn.includes(e)) : N?.menuLabels ?? [], Gt = Q.askDishFacts || !!N?.composition || (N?.allergens.length ?? 0) > 0 || Wt.length > 0, Kt = !b && (g.exciseGoods !== !1 || N?.fiscalExcise === !0), qt = `/admin/products${E}`, Jt = i("");
	N && (Jt.current = N.name);
	let Yt = u === "create" ? "Новий товар" : Jt.current || "Товар";
	if (le) return /* @__PURE__ */ R("div", {
		className: "animate-fade-up text-sq-text",
		children: [/* @__PURE__ */ L(ie, {
			glyph: ae,
			title: "Такого товару немає",
			back: {
				to: qt,
				label: b ? "Меню" : "Товари"
			}
		}), /* @__PURE__ */ R("p", {
			className: "text-[15px] text-sq-secondary",
			children: [
				"Картку могли архівувати, або посилання застаріло.",
				" ",
				/* @__PURE__ */ L(s, {
					to: qt,
					className: "sq-link",
					children: "До списку товарів"
				})
			]
		})]
	});
	let Xt = Ke == null ? void 0 : P?.variants.find((e) => e.id === Ke);
	return /* @__PURE__ */ R("div", {
		className: "animate-fade-up text-sq-text",
		children: [
			/* @__PURE__ */ L(ie, {
				glyph: ae,
				title: Yt,
				back: {
					to: qt,
					label: b ? "Меню" : "Товари"
				},
				actions: u === "edit" && It && P && !P.menuHidden ? /* @__PURE__ */ R("a", {
					href: vr(It, d),
					target: "_blank",
					rel: "noreferrer",
					className: "sq-btn-quiet",
					"data-testid": "guest-view",
					children: [/* @__PURE__ */ L(D, { size: 20 }), "Як бачить гість"]
				}) : void 0
			}),
			pe && /* @__PURE__ */ L("div", {
				className: "mb-5 rounded-sq bg-amber-50 text-amber-800 px-4 py-3 text-sm",
				role: "status",
				children: pe
			}),
			fe && /* @__PURE__ */ L("div", {
				className: "mb-5 rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm",
				role: "alert",
				children: fe
			}),
			P ? /* @__PURE__ */ R("form", {
				onSubmit: (e) => void kt(e),
				"aria-label": Yt,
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
									children: [/* @__PURE__ */ L(M, { title: "Основне" }), /* @__PURE__ */ L(En, {
										photoField: J ? /* @__PURE__ */ L(gn, {
											photos: P.photos,
											colors: vt,
											change: St,
											server: De ? N?.photos : void 0,
											resolve: Ct
										}, be) : _t ? /* @__PURE__ */ R("div", {
											className: "sm:col-span-2 space-y-2",
											children: [N?.imageUrl && /* @__PURE__ */ L("img", {
												className: "w-28 rounded-sq",
												alt: "Обкладинка",
												src: p(N.imageUrl) ?? void 0
											}), /* @__PURE__ */ L("p", { children: N?.imagesConflict ? "Обкладинка не збігається з галереєю. Зверніться до підтримки." : "Галерея недоступна. Обкладинка лише для перегляду." })]
										}) : void 0,
										value: P,
										onPatch: X,
										showShape: Ft,
										showDishFacts: Gt,
										online: v,
										recipeWords: b ? Ht : void 0,
										allergenHints: $
									})]
								}),
								u === "create" ? /* @__PURE__ */ R("section", {
									className: "space-y-4",
									children: [/* @__PURE__ */ L(M, { title: "Варіанти" }), mt ? /* @__PURE__ */ L(sn, {
										unit: g.defaultUnit,
										vocabulary: ot,
										autoBarcode: g.autoBarcode === !0,
										onChange: Qe,
										resetKey: et,
										tagIds: P.tagIds
									}) : /* @__PURE__ */ L(jt, {
										vertical: g,
										value: G,
										onChange: it,
										shape: P.shape,
										partOptions: K,
										tagIds: P.tagIds
									})]
								}) : /* @__PURE__ */ L(ur, {
									variants: P.variants,
									weighedUnits: g.weighedUnits ?? [],
									derived: P.shape === "derived",
									composite: P.shape !== "",
									rowErrors: he,
									onPatch: Z,
									onOpen: qe,
									onAdd: () => Ye(!0),
									addLabel: mt ? "Додати варіанти" : "Додати варіант"
								}),
								u === "edit" && /* @__PURE__ */ L(fn, {
									variants: st,
									weighedUnits: g.weighedUnits ?? [],
									onRestore: Nt
								}),
								u === "edit" && y && !b && /* @__PURE__ */ L(cr, {
									productId: d,
									variants: P.variants.map((e) => ({
										id: e.id,
										label: e.label,
										attributes: e.attributes
									})),
									tagIds: P.tagIds
								}),
								u === "edit" && !b && (P.shape !== "" || Q.canComposite && Q.askDishFacts && P.sellable) && /* @__PURE__ */ L(jn, {
									draft: P,
									productId: d,
									products: O,
									options: K,
									costs: lt,
									units: g.units,
									dish: Q.askDishFacts,
									onPatchDraft: X,
									onPatchVariant: Z,
									onProductCreated: ut,
									onSetCost: dt
								}),
								Q.askDishFacts && /* @__PURE__ */ R("section", {
									className: "space-y-3",
									children: [/* @__PURE__ */ L(M, {
										title: "Модифікатори",
										count: P.groupIds.length || void 0
									}), /* @__PURE__ */ L(kn, {
										groups: j,
										products: O,
										value: P.groupIds,
										onChange: (e) => X({ groupIds: e }),
										productId: u === "edit" ? d : void 0,
										productName: P.name.trim(),
										tagIds: P.tagIds,
										options: ft,
										dish: !0,
										onGroupSaved: pt
									})]
								})
							]
						}), /* @__PURE__ */ L(Vn, {
							value: P,
							onPatch: X,
							flatTags: at,
							groups: j,
							products: O,
							productId: u === "edit" ? d : void 0,
							modifierOptions: ft,
							dish: Q.askDishFacts,
							onGroupSaved: pt,
							showModifiers: !Q.askDishFacts,
							techCards: ne,
							variants: P.variants,
							askMenuHidden: Q.askDishFacts,
							askOnlineHidden: v,
							askSiteLabels: Ut,
							askTillHome: rt(g.id),
							registers: w,
							askExcise: Kt,
							fiscalOn: _?.enabled === !0,
							corkage: u === "edit" && Rt === d
						})]
					})
				}), /* @__PURE__ */ R("div", {
					className: "sticky bottom-0 z-10 mt-10 -mx-5 md:-mx-12 px-5 md:px-12 py-3 bg-sq-bg/95 backdrop-blur border-t border-sq-divider flex items-center gap-3",
					children: [/* @__PURE__ */ L("span", {
						role: "status",
						"aria-live": "polite",
						className: "text-[15px] text-sq-secondary",
						children: yt ?? (V ? "Збережено" : gt ? "Зміни не збережено" : "")
					}), /* @__PURE__ */ R("div", {
						className: "ml-auto flex items-center gap-2",
						children: [gt && /* @__PURE__ */ L("button", {
							type: "button",
							disabled: B,
							onClick: () => U({ kind: "discard" }),
							className: "sq-btn-quiet",
							children: "Скасувати"
						}), /* @__PURE__ */ L("button", {
							type: "submit",
							disabled: !gt || B || bt,
							className: "pos-btn-primary min-h-11 px-6 rounded-sq text-[15px] disabled:opacity-50",
							children: u === "create" ? B ? "Створюємо…" : "Створити" : B ? "Збереження…" : "Зберегти"
						})]
					})]
				})]
			}) : /* @__PURE__ */ L("p", {
				className: "text-[15px] text-sq-muted",
				children: "Завантаження…"
			}),
			u === "edit" && P && !b && /* @__PURE__ */ L(Un, {
				productId: d,
				version: We
			}),
			Xt && P && /* @__PURE__ */ L(Kn, {
				variant: Xt,
				shape: P.shape,
				vertical: g,
				colours: ot,
				tagIds: P.tagIds,
				bottle: b ? void 0 : { excise: {
					on: P.fiscalExcise,
					perUnit: P.excisePerUnit,
					uktzed: P.uktzed
				} },
				onApply: (e) => {
					Z(e.id, e), qe(null);
				},
				onArchive: (e) => {
					Z(e.id, e), qe(null), U({
						kind: "archiveVariant",
						id: e.id
					});
				},
				onClose: () => qe(null)
			}, Xt.id),
			Je && P && /* @__PURE__ */ L(dn, {
				productId: d,
				vertical: g,
				colours: ot,
				existing: P.variants,
				archived: st,
				shape: P.shape,
				partOptions: K,
				tagIds: P.tagIds,
				onAdded: (e) => {
					wt(e), Ye(!1), Ge((e) => e + 1), Y();
				},
				onClose: () => Ye(!1)
			}),
			H && o(H.kind === "leave" ? /* @__PURE__ */ L(oe, {
				title: "Піти без збереження?",
				message: "Зміни на картці не збережено.",
				confirmLabel: "Піти",
				tone: "danger",
				onConfirm: () => Pt(H),
				onCancel: () => U(null)
			}) : H.kind === "discard" ? /* @__PURE__ */ L(oe, {
				title: "Скасувати зміни?",
				message: u === "create" ? "Картка очиститься." : "Картка повернеться до збереженого.",
				confirmLabel: "Скасувати зміни",
				tone: "danger",
				onConfirm: () => Pt(H),
				onCancel: () => U(null)
			}) : H.kind === "clearSku" ? /* @__PURE__ */ L(oe, {
				title: H.skus.length === 1 ? "Стерти артикул?" : "Стерти артикули?",
				message: H.skus.length === 1 ? `Артикул ${H.skus[0]} буде стерто. Пошук за ним більше не знайде цей товар.` : `Артикули ${H.skus.join(", ")} буде стерто. Пошук за ними більше не знайде ці товари.`,
				confirmLabel: H.skus.length === 1 ? "Стерти артикул" : "Стерти артикули",
				tone: "danger",
				onConfirm: () => Pt(H),
				onCancel: () => U(null)
			}) : /* @__PURE__ */ L(oe, {
				title: "Архівувати варіант?",
				message: mn(N?.variants.find((e) => e.id === H.id), {
					stock: !b,
					codes: !b,
					weighed: (g.weighedUnits ?? []).includes(N?.variants.find((e) => e.id === H.id)?.unit ?? "")
				}),
				confirmLabel: "Архівувати",
				tone: "danger",
				onConfirm: () => Pt(H),
				onCancel: () => U(null)
			}), document.body)
		]
	});
}
export { Tr as ProductPage };
