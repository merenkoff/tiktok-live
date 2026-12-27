import { Link as e } from "react-router-dom";
import { jsx as t, jsxs as n } from "react/jsx-runtime";
import { api as r } from "@pos/platform";
// src/lib/money.ts
var i = "\xA0";
function a(e) {
	let t = e < 0 ? "-" : "", [n, r] = (Math.abs(e) / 100).toFixed(2).split(".");
	return `${t}${n.replace(/\B(?=(\d{3})+(?!\d))/g, i)},${r} ₴`;
}
// src/modules/products/components/allergens.ts
var o = [
	{
		code: "gluten",
		label: "Глютен"
	},
	{
		code: "crustaceans",
		label: "Ракоподібні"
	},
	{
		code: "eggs",
		label: "Яйця"
	},
	{
		code: "fish",
		label: "Риба"
	},
	{
		code: "peanuts",
		label: "Арахіс"
	},
	{
		code: "soy",
		label: "Соя"
	},
	{
		code: "milk",
		label: "Молоко"
	},
	{
		code: "nuts",
		label: "Горіхи"
	},
	{
		code: "celery",
		label: "Селера"
	},
	{
		code: "mustard",
		label: "Гірчиця"
	},
	{
		code: "sesame",
		label: "Кунжут"
	},
	{
		code: "sulphites",
		label: "Сульфіти"
	},
	{
		code: "lupin",
		label: "Люпин"
	},
	{
		code: "molluscs",
		label: "Молюски"
	}
], s = [
	{
		code: "spicy",
		label: "Гостре"
	},
	{
		code: "vegetarian",
		label: "Вегетаріанське"
	},
	{
		code: "vegan",
		label: "Веганське"
	},
	{
		code: "new",
		label: "Новинка"
	},
	{
		code: "hit",
		label: "Хіт"
	},
	{
		code: "recommended",
		label: "Рекомендуємо"
	}
], c = {
	name: {
		label: "Назва",
		kind: "text"
	},
	online_name: {
		label: "Назва на сайті",
		kind: "text"
	},
	description: {
		label: "Опис",
		kind: "text"
	},
	composition: {
		label: "Склад",
		kind: "text"
	},
	allergens: {
		label: "Алергени",
		kind: "allergens"
	},
	menu_labels: {
		label: "Позначки",
		kind: "labels"
	},
	kcal: {
		label: "Калорійність, ккал",
		kind: "number"
	},
	strength_tenths: {
		label: "Міцність",
		kind: "tenths"
	},
	prep_minutes: {
		label: "Готується, хв",
		kind: "number"
	},
	image_url: {
		label: "Фото",
		kind: "text"
	},
	menu_hidden: {
		label: "Не показувати в QR-меню",
		kind: "bool"
	},
	online_hidden: {
		label: "Не показувати на сайті",
		kind: "bool"
	},
	till_home: {
		label: "На головному екрані каси",
		kind: "bool"
	},
	sellable: {
		label: "Продається на касі",
		kind: "bool"
	},
	kind: {
		label: "Тип товару",
		kind: "kind"
	},
	stock_mode: {
		label: "Склад складеного товару",
		kind: "mode"
	},
	fiscal_register: {
		label: "Каса",
		kind: "register"
	},
	fiscal_excise: {
		label: "Підакцизний",
		kind: "bool"
	},
	excise_per_unit: {
		label: "Марка на кожну одиницю",
		kind: "bool"
	},
	fiscal_uktzed: {
		label: "УКТ ЗЕД",
		kind: "text"
	},
	tags: {
		label: "Мітки",
		kind: "list"
	},
	modifier_groups: {
		label: "Модифікатори",
		kind: "list"
	},
	sale_codes: {
		label: "Коди продажу",
		kind: "list"
	},
	"variant.label": {
		label: "Назва варіанта",
		kind: "text"
	},
	"variant.unit": {
		label: "Одиниця",
		kind: "text"
	},
	"variant.price_cents": {
		label: "Ціна",
		kind: "money"
	},
	"variant.compare_at_cents": {
		label: "Стара ціна",
		kind: "money"
	},
	"variant.cost_cents": {
		label: "Закупівельна ціна",
		kind: "money"
	},
	"variant.cost": {
		label: "Закупівельна ціна",
		kind: "text"
	},
	"variant.prep_loss": {
		label: "Відходи при обробці",
		kind: "text"
	},
	"variant.sku": {
		label: "Артикул",
		kind: "text"
	},
	"variant.barcode": {
		label: "Штрихкод",
		kind: "text"
	},
	"variant.sale_code": {
		label: "Код продажу",
		kind: "text"
	},
	"variant.pack_qty": {
		label: "Фасування, кількість",
		kind: "number"
	},
	"variant.pack_label": {
		label: "Фасування",
		kind: "text"
	},
	"variant.bottle_ml": {
		label: "Пляшка за маркою, мл",
		kind: "number"
	},
	"variant.recipe_yield": {
		label: "Вихід техкарти",
		kind: "number"
	},
	"variant.is_active": {
		label: "Варіант у продажу",
		kind: "bool"
	},
	"variant.recipe": {
		label: "Техкарта",
		kind: "list"
	},
	"group.name": {
		label: "Назва групи",
		kind: "text"
	},
	"group.min_select": {
		label: "Обрати щонайменше",
		kind: "number"
	},
	"group.max_select": {
		label: "Обрати щонайбільше",
		kind: "number"
	},
	"group.is_active": {
		label: "Група діє",
		kind: "bool"
	},
	"modifier.name": {
		label: "Назва відповіді",
		kind: "text"
	},
	"modifier.price_delta_cents": {
		label: "Доплата",
		kind: "money"
	},
	"modifier.label_deltas": {
		label: "Доплата за розміром",
		kind: "text"
	},
	"modifier.is_default": {
		label: "За замовчуванням",
		kind: "bool"
	},
	"modifier.is_active": {
		label: "Відповідь діє",
		kind: "bool"
	},
	"modifier.component": {
		label: "Що списує",
		kind: "text"
	}
}, l = {
	create: "створено",
	update: "змінено",
	archive: "в архіві",
	restore: "повернуто з архіву",
	delete: "видалено"
}, u = {
	owner: "власник",
	seller: "продавець",
	marketer: "маркетолог"
};
function d(e, t) {
	return !Array.isArray(t) || t.length === 0 ? "—" : t.map((t) => e.find((e) => e.code === t)?.label ?? String(t)).join(", ");
}
function f(e, t) {
	if (t == null || t === "") return "—";
	switch (e) {
		case "money": return typeof t == "number" ? a(t) : String(t);
		case "bool": return t === !0 ? "так" : "ні";
		case "list": return Array.isArray(t) && t.length > 0 ? t.map(String).join(", ") : "—";
		case "allergens": return d(o, t);
		case "labels": return d(s, t);
		case "kind": return t === "composite" ? "складений" : "простий";
		case "mode": return t === "derived" ? "збираємо при продажу" : "збираємо заздалегідь";
		case "register": return `каса ${String(t)}`;
		case "tenths": return typeof t == "number" ? `${(t / 10).toLocaleString("uk-UA")} %` : String(t);
		case "number": return String(t);
		default: return typeof t == "object" ? JSON.stringify(t) : String(t);
	}
}
function p(e) {
	let t = e.variant ? ` (${e.variant})` : "";
	if (e.field === "variant_added") return `Новий варіант${e.variant ? ` «${e.variant}»` : ""}: ${f("money", e.to)}`;
	if (e.field === "modifier_added") return `Нова відповідь «${e.variant ?? ""}»: доплата ${f("money", e.to)}`;
	if (e.field === "modifier_removed") return `Прибрано відповідь «${e.variant ?? ""}»`;
	let n = c[e.field] ?? {
		label: e.field,
		kind: "text"
	};
	if (n.kind === "text" && (e.field === "description" || e.field === "composition")) return `${n.label}${t}: ${f("text", e.to)}`;
	if (e.field === "images") {
		let t = Array.isArray(e.from) ? e.from : [], n = Array.isArray(e.to) ? e.to : [];
		if (t.length !== n.length) return `Фото товару: ${t.length} → ${n.length}`;
		if (t.some((e, t) => e?.url !== n[t]?.url)) {
			let e = new Set(t.map((e) => e?.url));
			return n.every((t) => e.has(t?.url)) ? "Змінено порядок фото" : "Замінено фото товару";
		}
		return "Змінено кольори фото";
	}
	return e.field === "image_url" ? e.to ? `Фото${t} замінено` : `Фото${t} прибрано` : `${n.label}${t}: ${f(n.kind, e.from)} → ${f(n.kind, e.to)}`;
}
// src/modules/products/components/MenuChangesList.tsx
function m({ rows: r, showName: i }) {
	return /* @__PURE__ */ t("ul", { children: r.map((r) => {
		var a;
		return /* @__PURE__ */ n("li", {
			className: "sq-row py-2.5 block",
			"data-testid": "menu-change",
			children: [
				/* @__PURE__ */ n("div", {
					className: "text-[13px] text-sq-muted tabular-nums",
					children: [
						function(e) {
							let t = new Date(e);
							return Number.isNaN(t.getTime()) ? e : t.toLocaleString("uk-UA", {
								day: "2-digit",
								month: "2-digit",
								year: "numeric",
								hour: "2-digit",
								minute: "2-digit"
							});
						}(r.created_at),
						" · ",
						function(e) {
							let t = u[e.staff_role];
							return t ? `${e.staff_name} (${t})` : e.staff_name;
						}(r)
					]
				}),
				/* @__PURE__ */ n("div", {
					className: "text-base text-sq-text",
					children: [
						i && (r.entity === "product" ? /* @__PURE__ */ t(e, {
							to: `/admin/products/${r.entity_id}`,
							className: "font-medium text-sq-blue",
							children: r.entity_name
						}) : /* @__PURE__ */ n(e, {
							to: "/admin/modifiers",
							className: "font-medium text-sq-blue",
							children: [
								"Модифікатор «",
								r.entity_name,
								"»"
							]
						})),
						i && " — ",
						/* @__PURE__ */ t("span", {
							className: "font-medium",
							children: (a = r.action, l[a] ?? a)
						})
					]
				}),
				r.changes.length > 0 && /* @__PURE__ */ t("ul", {
					className: "mt-0.5 text-[14px] text-sq-secondary list-disc pl-5",
					children: r.changes.map((e, n) => /* @__PURE__ */ t("li", {
						className: "break-words",
						children: p(e)
					}, n))
				})
			]
		}, r.id);
	}) });
}
// src/modules/products/data/menuChangesApi.ts
async function h(e = {}) {
	let t = new URLSearchParams();
	e.entity && t.set("entity", e.entity), e.entityId != null && t.set("entity_id", String(e.entityId)), e.limit != null && t.set("limit", String(e.limit)), e.offset != null && t.set("offset", String(e.offset));
	let n = t.toString();
	return r.posRequest("get", `/menu-changes${n ? `?${n}` : ""}`);
}
export { o as i, m as n, s as r, h as t };
