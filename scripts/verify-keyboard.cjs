// Keyboard, focus and exception-state checks for the dialogs, menu, saved list, form and quotation.
// Set CHROMIUM_PATH (or CDP_URL), PLAYWRIGHT_MODULE and REVIEW_BASE_URL as for the other verify scripts.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const base = process.env.REVIEW_BASE_URL || "http://127.0.0.1:4321/2027/cfs/";
const items = require("../src/data/item.json");
// An item whose deadline we can put on either side of "now", and one that stays open.
const [datedId, dated] = Object.entries(items).find(([, item]) => item.deadline && !item.sub.length && item.price);
const [, month, day] = dated.deadline.split(/[/-]/).map(Number);
const year = Number(dated.deadline.slice(0, 4));
const beforeDeadline = new Date(year, month - 1, day - 1, 12);
const afterDeadline = new Date(year, month - 1, day + 1, 12);

(async () => {
	const browser = process.env.CDP_URL
		? await chromium.connectOverCDP(process.env.CDP_URL)
		: await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ["--no-sandbox"] });
	const errors = [];
	async function open(path, { width = 1440, height = 900, now = beforeDeadline, saved = [], fail = false } = {}) {
		const context = await browser.newContext({ viewport: { width, height } });
		await context.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, async route => {
			// Never submit test leads to the real Google Form.
			if (route.request().url().startsWith("https://docs.google.com/forms/") && !fail) return route.fulfill({ status: 200, body: "mock response" });
			return route.abort("failed");
		});
		await context.addInitScript(saved => {
			window.print = () => (window.printed = (window.printed || 0) + 1);
			if (!sessionStorage.getItem("seeded")) localStorage.setItem("interestItems", JSON.stringify(saved));
			sessionStorage.setItem("seeded", "1");
		}, saved);
		const page = await context.newPage();
		page.setDefaultTimeout(8000);
		page.on("pageerror", error => errors.push(String(error)));
		await page.clock.setFixedTime(now);
		await page.goto(base + path, { waitUntil: "load" });
		return page;
	}
	const focused = (page, selector) => page.waitForFunction(selector => document.activeElement?.matches(selector), selector);
	const plan = { id: "tier-visionary", title: "", category: "plan", image: "", deadline: "", price: "" };
	const datedItem = { id: datedId, title: "<b>old title</b>", category: "all", image: "", deadline: dated.deadline, price: dated.price };

	const checks = {
		async "dialogs open from the keyboard, hold focus and give it back"(path) {
			const page = await open(path);
			for (const id of ["place-staff-popup", "stat-popup", "news-popup", "opendream-popup"]) {
				await page.locator(`#${id}`).focus();
				await page.keyboard.press("Enter");
				await focused(page, `#${id} + .popup-bg.show .close-btn`);
				for (const key of ["Shift+Tab", "Tab", "Tab", "Tab"]) {
					await page.keyboard.press(key);
					assert.ok(await page.evaluate(() => !!document.activeElement.closest('.popup-bg.show [role="dialog"]')), `${id}: ${key} left the dialog`);
				}
				await page.keyboard.press("Escape");
				await focused(page, `#${id}`);
			}
			await page.locator("#plans .row-open").first().focus();
			await page.keyboard.press("Enter");
			await page.waitForSelector(".item-popup-bg.show");
			await page.keyboard.press("Escape");
			await focused(page, "#plans .row-open");
			await page.context().close();
		},
		async "tabbing into the clipped catalog expands it"(path) {
			const page = await open(path);
			assert.equal(await page.locator("#expandButton").getAttribute("aria-expanded"), "false");
			await page.locator("#item-catalog .card-open").nth(12).focus();
			assert.equal(await page.locator("#expandButton").getAttribute("aria-expanded"), "true");
			await page.waitForFunction(() => {
				const { top, bottom } = document.activeElement.getBoundingClientRect();
				return top >= 0 && bottom <= innerHeight;
			});
			await page.context().close();
		},
		async "the closed mobile menu is out of the tab order; Escape and leaving close it"(path) {
			const page = await open(path, { width: 390, height: 844 });
			await page.locator(".hamburger").focus();
			await page.keyboard.press("Tab");
			assert.equal(await page.evaluate(() => !!document.activeElement.closest("#nav-menu")), false);
			await page.locator(".hamburger").click();
			await page.waitForSelector("#nav-menu.active");
			await page.keyboard.press("Tab");
			assert.equal(await page.evaluate(() => !!document.activeElement.closest("#nav-menu")), true);
			await page.keyboard.press("Escape");
			await focused(page, ".hamburger");
			assert.equal(await page.locator(".hamburger").getAttribute("aria-expanded"), "false");
			await page.locator(".hamburger").click();
			await page.setViewportSize({ width: 1440, height: 900 });
			await page.waitForFunction(() => getComputedStyle(document.body).overflow !== "hidden");
			await page.context().close();
		},
		async "Escape closes the saved list before the item under it, and removing keeps focus"(path) {
			const page = await open(`${path}item/${datedId}/`, { saved: [plan, datedItem] });
			await page.waitForSelector(".item-popup-bg.show");
			await page.locator("#interestButton").click();
			await page.waitForSelector("#interestPopover.active");
			await page.keyboard.press("Escape");
			await page.waitForSelector("#interestPopover:not(.active)", { state: "attached" });
			assert.equal(await page.locator(".item-popup-bg.show").count(), 1);
			await page.locator("#interestButton").click();
			await page.locator("#interestPopover .remove-item").first().click();
			await focused(page, "#interestPopover .remove-item");
			await page.locator("#interestPopover .remove-item").first().click();
			await focused(page, "#interestButton");
			assert.equal(await page.locator("#interestPopover .empty-hint").isVisible(), true);
			assert.equal(await page.locator("#interestPopover .download-quote-btn").isVisible(), false);
			await page.context().close();
		},
		async "a list that opened by itself leaves focus on the plan, and its button follows the selection"(path) {
			const page = await open(path);
			const plan = page.locator("#plans .tier-interest-button").first();
			await plan.focus();
			await page.keyboard.press("Enter");
			await page.waitForSelector("#interestPopover.active");
			const contact = await page.locator("#viewPlanBtnText").innerText();
			await page.keyboard.press("Escape");
			assert.equal(await plan.evaluate(el => el === document.activeElement), true);
			await page.locator("#interestButton").click();
			await page.locator("#interestPopover .remove-item").click();
			assert.notEqual(await page.locator("#viewPlanBtnText").innerText(), contact, "The label changes with the destination");
			await page.context().close();
		},
		async "closing a deep-linked item keeps the page still, and late focus is not stolen"(path) {
			const page = await open(`${path}item/12/`);
			await page.waitForSelector("#item-popup-12 + .popup-bg.show");
			const before = await page.evaluate(() => scrollY);
			await page.keyboard.press("Escape");
			await page.waitForTimeout(500);
			assert.equal(await page.locator("#expandButton").getAttribute("aria-expanded"), "false");
			assert.equal(await page.evaluate(() => scrollY), before);
			await page.locator("#news-popup").focus();
			await page.keyboard.press("Enter");
			await page.waitForSelector("#news-popup + .popup-bg.show");
			await page.keyboard.press("Escape");
			await page.evaluate(() => document.getElementById("organization").focus());
			await page.waitForTimeout(500);
			await focused(page, "#organization");
			await page.context().close();
		},
		async "a scrolled dialog has a solid title bar over its content"(path) {
			const page = await open(`${path}item/12/`, { width: 390, height: 844 });
			await page.waitForSelector("#item-popup-12 + .popup-bg.show");
			const popup = page.locator("#item-popup-12 + .popup-bg");
			await popup.evaluate(el => (el.scrollTop = 300));
			await page.waitForSelector("#item-popup-12 + .popup-bg.is-scrolled");
			// Wait out the opening animation, then the bar has to sit at the very top.
			await page.waitForFunction(() => Math.abs(document.querySelector("#item-popup-12 + .popup-bg .popup-bar").getBoundingClientRect().top) <= 1);
			const color = await popup.locator(".popup-bar").evaluate(el => getComputedStyle(el).backgroundColor);
			assert.notEqual(color, "rgba(0, 0, 0, 0)");
			await page.context().close();
		},
		async "on phones the saved bar appears with a selection, shows the amount and leaves the form clear"(path) {
			const page = await open(path, { width: 390, height: 844 });
			const bar = page.locator("#interestButton");
			await page.evaluate(() => window.scrollPageTo(document.getElementById("plans")));
			await page.waitForTimeout(200);
			assert.equal(await bar.isVisible(), false);
			await page.locator("#plans .tier-interest-button").first().click();
			await bar.waitFor({ state: "visible" });
			assert.match(await bar.innerText(), /1.*179,000/);
			await page.locator("#interestPopover .remove-item").click();
			await focused(page, "#interestPopover .popover-close");
			assert.equal(await bar.isVisible(), false);
			await page.keyboard.press("Escape");
			await focused(page, "#plans .tier-interest-button");
			await page.locator("#plans .tier-interest-button").first().click();
			await page.locator("#submit").evaluate(el => window.scrollPageTo(el, { offset: -740 }));
			await bar.waitFor({ state: "hidden" });
			await page.waitForSelector("#interestPopover:not(.active)", { state: "attached" });
			await page.context().close();
		},
		async "the saved list stays on screen in a short viewport"(path) {
			const page = await open(path, { width: 844, height: 390, saved: [plan, datedItem, ...[0, 1, 2, 3, 4].map(i => ({ ...plan, id: `12-sub-${i}` }))] });
			await page.evaluate(() => window.scrollPageTo(document.getElementById("items")));
			await page.locator("#interestButton").click();
			const box = await page.locator("#interestPopover").boundingBox();
			assert.ok(box.y >= 0 && box.y + box.height <= 390, JSON.stringify(box));
			await page.context().close();
		},
		async "passed deadlines are marked on cards, in the list and on the quotation"(path) {
			const tag = `[data-card-id="${datedId}"] [data-deadline-tag]`;
			let page = await open(path);
			assert.equal(await page.locator(`${tag}.is-expired`).count(), 0);
			await page.context().close();
			page = await open(path, { now: afterDeadline, saved: [datedItem] });
			assert.equal(await page.locator(`${tag}.is-expired`).count(), 1);
			assert.equal(await page.locator(`#item-popup-${datedId} + .popup-bg .add-button`).isDisabled(), true);
			await page.evaluate(() => window.scrollPageTo(document.getElementById("items")));
			await page.locator("#interestButton").click();
			assert.equal(await page.locator("#interestPopover .item-expired").count(), 1);
			await page.goto(`${base}${path}quotation/`);
			assert.equal(await page.locator(".item-expired").count(), 1);
			await page.context().close();
		},
		async "an empty quotation does not print; a filled one does and can be printed again"(path) {
			let page = await open(`${path}quotation/`);
			await page.waitForTimeout(800);
			assert.equal(await page.evaluate(() => window.printed || 0), 0);
			assert.equal(await page.locator("#print").isVisible(), false);
			await page.context().close();
			page = await open(`${path}quotation/`, { saved: [plan] });
			await page.waitForFunction(() => window.printed === 1);
			await page.locator("#print").click();
			assert.equal(await page.evaluate(() => window.printed), 2);
			assert.ok((await page.locator(".item-benefits").innerText()).length > 40, "The quotation lists what the plan includes");
			await page.locator(".toolbar > a").click();
			await page.waitForSelector("#plans");
			assert.equal(new URL(page.url()).pathname, new URL(base + path).pathname);
			await page.context().close();
		},
		async "form errors sit next to their fields, clear on input, and a failed request keeps the answers"(path) {
			const page = await open(path, { fail: true, saved: [plan] });
			await page.locator("#submit").click();
			assert.equal(await page.locator("#sponsor-form [aria-invalid]").count(), 3);
			await focused(page, "#organization");
			await page.locator("#organization").fill("Example");
			assert.equal(await page.locator("#organization-error").isVisible(), false);
			await page.locator("#contact-name").fill("Test");
			await page.locator("#contact").fill("test@example.invalid");
			assert.equal(await page.locator("#form-message").textContent(), "");
			await page.locator("#submit").click();
			const href = decodeURIComponent(await page.locator("#form-message a").getAttribute("href"));
			for (const part of ["mailto:contact@sitcon.org", "Example", "test@example.invalid", "79,000"]) assert.ok(href.includes(part), part);
			assert.equal(await page.locator("#contact").inputValue(), "test@example.invalid");
			await page.context().close();
		},
		async "the language switch keeps the open item"(path) {
			const page = await open(`${path}item/${datedId}/`);
			await page.waitForSelector(".item-popup-bg.show");
			// The dialog covers the link for a pointer; browser extensions and assistive technology can still follow it.
			await page.locator(".lang-switch").dispatchEvent("click");
			await page.waitForURL(url => url.pathname === new URL(`${base}${path ? "" : "en/"}item/${datedId}/`).pathname);
			await page.waitForSelector(`#item-popup-${datedId} + .popup-bg.show`);
			await page.context().close();
		},
		async "the FAQ reports and hides closed answers"(path) {
			const page = await open(path, { width: 320, height: 640 });
			const last = page.locator(".faq-question").last();
			await last.click();
			assert.equal(await last.getAttribute("aria-expanded"), "true");
			await page.locator(".faq-question").nth(1).click();
			assert.equal(await last.getAttribute("aria-expanded"), "false");
			await page.waitForFunction(() => {
				const answer = document.getElementById("faq-answer-2");
				const body = answer.querySelector(".answer-body");
				return Math.abs(answer.clientHeight - body.scrollHeight) <= 1 && getComputedStyle(document.getElementById("faq-answer-6")).visibility === "hidden";
			});
			await page.context().close();
		}
	};
	// Independent checks, a few at a time.
	const queue = Object.entries(checks).flatMap(([name, run]) => ["", "en/"].map(path => ({ name, run, path })));
	const failures = [];
	await Promise.all(
		Array.from({ length: 4 }, async () => {
			for (let job; (job = queue.shift()); ) {
				try {
					await job.run(job.path);
					console.log(`PASS ${job.path || "zh/"} ${job.name}`);
				} catch (error) {
					failures.push(job.name);
					console.error(`FAIL ${job.path || "zh/"} ${job.name}\n${String(error.stack || error)}`);
				}
			}
		})
	);
	assert.deepEqual(errors, []);
	await browser.close();
	if (failures.length) process.exit(1);
})().catch(error => {
	console.error(error);
	process.exit(1);
});
