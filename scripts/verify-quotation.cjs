const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const itemData = require("../src/data/item.json");
const planData = require("../src/data/plan.json");
const zh = require("../src/i18n/zh-Hant.json");
const en = require("../src/i18n/en.json");
const base = (process.env.REVIEW_BASE_URL || "http://127.0.0.1:4321/").replace(/\/?$/, "/");
const output = process.env.REVIEW_OUTPUT;
const numericPrice = price => Number(price.replace(/[^0-9]/g, ""));

// Keep the selection and its independent expectations together in each case.
function pricedCase(id, source) {
	assert.ok(source, `Missing fixture source for ${id}`);
	return {
		id,
		title: english => source[english ? "name_en" : "name_zh"],
		amount: numericPrice(source.price),
		deadline: source.deadline || "",
		includedInPlan: false
	};
}

function itemCase(id, { includedInPlan = false } = {}) {
	const [parentId, subIndex] = id.split("-sub-");
	const parent = itemData[parentId];
	assert.ok(parent, `Missing item fixture ${parentId}`);
	const source = subIndex === undefined ? parent : parent.sub[Number(subIndex)];
	return {
		...pricedCase(id, source),
		deadline: parent.deadline,
		includedInPlan,
		amount: includedInPlan ? 0 : numericPrice(source.price)
	};
}

function tierCase(id) {
	return pricedCase(`tier-${id}`, planData[id]);
}

function openDreamCase(id) {
	const resolvePlan = translations => {
		const program = translations.opendream;
		const plan = program.plans.find(plan => plan.id === id);
		assert.ok(plan, `Missing Open Dream fixture ${id}`);
		return { title: `${program.title}｜${plan.name}`, price: plan.price };
	};
	const localized = { zh: resolvePlan(zh), en: resolvePlan(en) };
	return {
		...pricedCase(id, localized.zh),
		title: english => localized[english ? "en" : "zh"].title
	};
}

const cases = [
	itemCase("23"), // Exclusive guided tour
	itemCase("5-sub-0"), // Canvas bag option
	tierCase("navigator"),
	openDreamCase("opendream-5"),
	itemCase("28", { includedInPlan: true }), // Booth included in a sponsorship plan
	itemCase("22-sub-0"), // R0 chair covers
	itemCase("22-sub-1"), // R1 chair covers
	tierCase("visionary"),
	openDreamCase("opendream-10")
];
const expectedTotal = cases.reduce((total, testCase) => total + testCase.amount, 0);

(async () => {
	const browser = process.env.CDP_URL
		? await chromium.connectOverCDP(process.env.CDP_URL)
		: await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ["--no-sandbox"] });
	const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
	await context.route(/googletagmanager|google-analytics/, route => route.abort());
	await context.addInitScript(() => {
		window.print = () => {
			window.quotationPrinted = true;
		};
	});
	if (output) fs.mkdirSync(output, { recursive: true });
	const errors = [];
	context.on("page", page => page.on("pageerror", error => errors.push(String(error))));
	const page = await context.newPage();

	for (const languagePath of ["", "en/"]) {
		const english = languagePath === "en/";
		const lang = english ? "en" : "zh-Hant";
		const translations = english ? en : zh;
		const t = translations.quotation;
		const selectedItems = cases.map(testCase => ({
			id: testCase.id,
			title: english ? "舊的中文收藏名稱" : "Old English selection",
			category: "all",
			image: "",
			deadline: "NaN/NaN 截止",
			price: english ? "方案包含項目" : "Plan Included Item"
		}));
		const expectedTitles = cases.map(testCase => testCase.title(english));
		const expectedPrices = cases.map(testCase => (testCase.includedInPlan ? (english ? "Plan Included Item" : "方案包含項目") : `NT$${testCase.amount.toLocaleString(english ? "en-US" : "zh-TW")}`));

		await page.goto(base + languagePath, { waitUntil: "networkidle" });
		await page.evaluate(items => {
			localStorage.setItem("interestItems", JSON.stringify(items));
			window.dispatchEvent(new CustomEvent("itemsChange"));
		}, selectedItems);
		await page.waitForFunction(count => document.querySelector(".interest-count")?.textContent === String(count), cases.length);
		if (!(await page.locator("#interestPopover").evaluate(el => el.classList.contains("active")))) {
			await page.locator("#interestButton").click();
		}
		assert.deepEqual(await page.locator("#interestPopover .item-price-tag").allTextContents(), expectedPrices, "The floating selection list must use NT$ and preserve plan-included labels");
		const [quotation] = await Promise.all([page.waitForEvent("popup"), page.locator(".download-quote-btn").click()]);
		await quotation.waitForLoadState("networkidle");
		await quotation.locator(".items-table").waitFor();
		assert.equal(new URL(quotation.url()).pathname.replace(/\/$/, ""), new URL(base + languagePath + "quotation").pathname);
		assert.equal(await quotation.locator("html").getAttribute("lang"), lang);
		assert.equal(await quotation.title(), t.title);
		assert.equal(await quotation.locator(".quotation-container h1").innerText(), t.title);
		assert.deepEqual(await quotation.locator(".items-table th").allTextContents(), [t.number, t.item_name, t.quantity, t.unit_price, t.subtotal]);
		assert.deepEqual(await quotation.locator(".item-title").allTextContents(), expectedTitles);
		assert.deepEqual(await quotation.locator(".price-cell").allTextContents(), expectedPrices);
		assert.deepEqual(await quotation.locator(".subtotal-cell").allTextContents(), expectedPrices);
		assert.ok((await quotation.locator(".summary-note").innerText()).includes(`NT$${Math.round(expectedTotal * 0.05).toLocaleString(english ? "en-US" : "zh-TW")}`));
		assert.ok((await quotation.locator(".summary-row.total").innerText()).includes(`NT$${expectedTotal.toLocaleString(english ? "en-US" : "zh-TW")}`));
		assert.equal(await quotation.locator(".item-deadline").count(), cases.filter(testCase => testCase.deadline).length);
		for (const deadline of await quotation.locator(".item-deadline").allTextContents()) assert.ok(deadline.startsWith(t.deadline));
		assert.equal(await quotation.locator(".notes li").count(), t.notes.length + 1);
		const text = await quotation.locator(".quotation-container").innerText();
		assert.ok(text.includes(t.non_numeric_note));
		assert.ok(!text.includes("NaN"));
		assert.ok(!text.includes("{count}") && !text.includes("{amount}") && !text.includes("{date}"));
		if (english) assert.ok(!/[\u3400-\u9fff]/.test(text), "The English quotation must not retain Chinese labels or saved titles");
		await quotation.waitForFunction(() => window.quotationPrinted === true);
		assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("interestItems"))), selectedItems, "Rendering a quotation must not modify the selections");
		if (output) {
			await quotation.screenshot({ path: `${output}/quotation-${english ? "en" : "zh"}.png`, fullPage: true });
			await quotation.pdf({ path: `${output}/quotation-${english ? "en" : "zh"}.pdf`, printBackground: true, preferCSSPageSize: true });
		}
		await quotation.close();
		console.log(`PASS ${lang}: download route, localized legacy selections, item/sub-item/plan/Open Dream names, totals, notes, deadlines and automatic print`);

		await page.evaluate(() => localStorage.removeItem("interestItems"));
		await page.goto(base + languagePath + "quotation", { waitUntil: "networkidle" });
		assert.equal(await page.locator(".empty-state h2").innerText(), t.empty_title);
		assert.equal(await page.locator(".empty-state p").innerText(), t.empty_description);
		assert.equal(await page.locator(".items-table").count(), 0);
		// Longer than the delay before the automatic print of a filled quotation.
		await page.waitForTimeout(800);
		assert.equal(await page.evaluate(() => window.quotationPrinted), undefined, "An empty quotation must not open the print dialog");
		console.log(`PASS ${lang}: localized empty quotation`);
	}
	// Every plan, with an option it includes, fits the screen at any width; print keeps all five columns.
	for (const languagePath of ["", "en/"]) {
		await page.goto(base + languagePath + "quotation", { waitUntil: "domcontentloaded" });
		for (const planId of ["navigator", "deep_cultivation", "visionary", "new_sprout"]) {
			await page.evaluate(id => localStorage.setItem("interestItems", JSON.stringify([{ id: `tier-${id}` }, { id: "12-sub-0" }, { id: "2" }])), planId);
			await page.reload({ waitUntil: "load" });
			await page.locator(".items-table").waitFor();
			for (const width of [320, 390, 480, 481, 540, 600, 640, 641, 700, 768, 769, 820, 1024]) {
				await page.setViewportSize({ width, height: 844 });
				const { overflow, clipped } = await page.evaluate(() => ({
					overflow: document.documentElement.scrollWidth - innerWidth,
					clipped: [...document.querySelectorAll(".subtotal-cell, .summary-row.total span")].filter(el => el.getBoundingClientRect().right > innerWidth).length
				}));
				assert.ok(overflow <= 0 && clipped === 0, `${languagePath || "zh/"} ${planId} ${width}px: ${overflow}px over, ${clipped} amounts cut off`);
			}
			await page.emulateMedia({ media: "print" });
			await page.setViewportSize({ width: 540, height: 844 });
			assert.equal(await page.locator(".items-table th:visible").count(), 5, "Print keeps every column");
			await page.emulateMedia({ media: null });
		}
		console.log(`PASS ${languagePath || "zh/"} quotation fits 320-1024px for all four plans and prints five columns`);
	}
	assert.deepEqual(errors, []);
	await context.close();
	await browser.close();
})().catch(error => {
	console.error(error);
	process.exit(1);
});
