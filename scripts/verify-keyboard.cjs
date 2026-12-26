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
	async function open(path, { width = 1440, height = 900, now = beforeDeadline, saved = [], fail = false, failAfter = 0 } = {}) {
		const context = await browser.newContext({ viewport: { width, height } });
		await context.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, async route => {
			// Never submit test leads to the real Google Form.
			if (route.request().url().startsWith("https://docs.google.com/forms/") && !fail) return route.fulfill({ status: 200, body: "mock response" });
			if (failAfter) await new Promise(resolve => setTimeout(resolve, failAfter));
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
		async "the fallback email follows edits made while sending and after a failure"(path) {
			const page = await open(path, { fail: true, failAfter: 700, saved: [plan] });
			const sprout = { ...plan, id: "tier-new_sprout" };
			const choose = items =>
				page.evaluate(items => {
					localStorage.setItem("interestItems", JSON.stringify(items));
					window.dispatchEvent(new CustomEvent("itemsChange", { detail: { items } }));
				}, items);
			const mail = async () => decodeURIComponent(await page.locator("#form-message a").getAttribute("href"));
			await page.locator("#organization").fill("Example");
			await page.locator("#contact-name").fill("Test");
			await page.locator("#contact").fill("first@example.invalid");
			await page.locator("#inquiry-text").fill("first message");
			await page.locator("#submit").click();
			// Still waiting for the request.
			await page.locator("#contact").fill("second@example.invalid");
			await choose([sprout]);
			await page.locator("#form-message a").waitFor();
			let href = await mail();
			for (const part of ["second@example.invalid", "first message", "35,000"]) assert.ok(href.includes(part), `while sending: ${part}`);
			for (const part of ["first@example.invalid", "79,000"]) assert.ok(!href.includes(part), `while sending, stale: ${part}`);
			// After the failure.
			await page.locator("#organization").fill("Example Two");
			await page.locator("#contact").fill("third@example.invalid");
			await page.locator("#inquiry-text").fill("second message");
			await choose([plan]);
			href = await mail();
			for (const part of ["Example Two", "third@example.invalid", "second message", "79,000"]) assert.ok(href.includes(part), `after failure: ${part}`);
			for (const part of ["second@example.invalid", "first message", "35,000"]) assert.ok(!href.includes(part), `after failure, stale: ${part}`);
			await choose([]);
			assert.ok(!(await mail()).includes("79,000"), "Removed selections leave the email");
			await page.context().close();
		},
		async "the open menu is not covered by the saved bar, which returns afterwards"(path) {
			for (const height of [390, 500]) {
				const page = await open(path, { width: 844, height, saved: [plan] });
				await page.evaluate(() => window.scrollPageTo(document.getElementById("plans")));
				const bar = page.locator("#interestButton");
				await bar.waitFor({ state: "visible" });
				await page.locator(".hamburger").click();
				await page.waitForSelector("#nav-menu.active");
				await page.waitForTimeout(350);
				await page.mouse.move(420, 200);
				await page.mouse.wheel(0, 1200);
				await page.waitForFunction(() => {
					const link = document.querySelector(".export-btn").getBoundingClientRect();
					return [0.1, 0.5, 0.9].every(x => [0.2, 0.5, 0.8].every(y => document.elementFromPoint(link.left + link.width * x, link.top + link.height * y)?.closest(".export-btn")));
				});
				assert.equal(await bar.isVisible(), false);
				await page.keyboard.press("Escape");
				await bar.waitFor({ state: "visible" });
				await page.context().close();
			}
		},
		async "contacting from the saved list over an item reaches the form"(path) {
			for (const size of [
				{ width: 1440, height: 900 },
				{ width: 390, height: 844 }
			]) {
				const page = await open(path, { ...size, saved: [plan] });
				const arrived = async () => {
					await page.waitForFunction(() => {
						const { top } = document.getElementById("form").getBoundingClientRect();
						return top > -5 && top < 80;
					});
					await page.keyboard.press("Tab");
					await focused(page, "#organization");
				};
				await page.locator('#plans [data-popup-item-id="28"] .row-open').focus();
				await page.keyboard.press("Enter");
				await page.waitForSelector("#item-popup-28 + .popup-bg.show");
				await page.locator("#interestButton").click();
				await page.locator("#viewPlanBtn").waitFor();
				await page.locator("#viewPlanBtn").focus();
				await page.keyboard.press("Enter");
				await page.waitForSelector(".popup-bg.show", { state: "detached" });
				await arrived();
				assert.equal(new URL(page.url()).pathname, new URL(base + path).pathname);
				const before = await page.evaluate(() => scrollY);
				await page.mouse.move(size.width / 2, 300);
				await page.mouse.wheel(0, 400);
				await page.waitForFunction(before => scrollY > before + 100, before);
				// The same button without a dialog in between.
				await page.evaluate(() => window.scrollPageTo(document.getElementById("plans")));
				await page.locator("#interestButton").click();
				await page.locator("#viewPlanBtn").click();
				await arrived();
				await page.context().close();
			}
		},
		async "pressing contact twice, or going back at once, leaves no stray or stuck dialog"(path) {
			const start = async size => {
				const page = await open(path, { ...size, saved: [plan] });
				await page.locator('#plans [data-popup-item-id="28"] .row-open').click();
				await page.waitForSelector("#item-popup-28 + .popup-bg.show");
				await page.locator("#interestButton").click();
				await page.locator("#viewPlanBtn").waitFor();
				await page.waitForTimeout(300);
				return page;
			};
			for (const gap of [60, 220, 250, 280]) {
				const page = await start({ width: 390, height: 844 });
				const box = await page.locator("#viewPlanBtn").boundingBox();
				await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
				// Timed inside the page, so a busy machine does not stretch the gap.
				await page.evaluate(
					([x, y, gap]) => {
						const press = () => document.elementFromPoint(x, y).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: x, clientY: y }));
						press();
						setTimeout(press, gap);
					},
					[box.x + box.width / 2, box.y + box.height / 2, gap]
				);
				await page.waitForTimeout(800);
				assert.equal(await page.locator(".popup-bg.show").count(), 0, `${gap}ms apart`);
				assert.ok(Math.abs(await page.evaluate(() => document.getElementById("form").getBoundingClientRect().top - 32)) <= 2, `${gap}ms apart reaches the form`);
				await page.context().close();
			}
			const page = await start({ width: 1440, height: 900 });
			await page.evaluate(() => {
				document.getElementById("viewPlanBtn").click();
				setTimeout(() => history.back(), 60);
			});
			await page.waitForTimeout(900);
			assert.equal(await page.locator("#item-popup-28 + .popup-bg.show").isVisible(), true, "Back shows the item again");
			await page.keyboard.press("Escape");
			await page.waitForSelector(".popup-bg.show", { state: "detached" });
			await page.waitForTimeout(400);
			assert.notEqual(await page.evaluate(() => document.activeElement.tagName), "BODY");
			await page.context().close();
			// Going back once the form is reached, then closing, keeps focus as well.
			const later = await start({ width: 1440, height: 900 });
			await later.locator("#viewPlanBtn").click();
			await focused(later, "#form");
			await later.goBack();
			await later.waitForSelector("#item-popup-28 + .popup-bg.show");
			await later.keyboard.press("Escape");
			await later.waitForSelector(".popup-bg.show", { state: "detached" });
			await later.waitForTimeout(400);
			assert.notEqual(await later.evaluate(() => document.activeElement.tagName), "BODY");
			await later.context().close();
		},
		async "tabbing through the plans on phones keeps the whole column in view"(path) {
			for (const width of [320, 390, 430]) {
				const page = await open(path, { width, height: 844 });
				await page.evaluate(() => window.scrollPageTo(document.getElementById("plans")));
				const buttons = page.locator("#plans .tier-interest-button");
				const check = async index => {
					assert.equal(await buttons.nth(index).evaluate(el => el === document.activeElement), true, `plan ${index + 1} has focus`);
					await page.waitForFunction(() => {
						const column = document.activeElement.closest(".tier-column").getBoundingClientRect();
						const label = document.querySelector("#plans .header-label").getBoundingClientRect();
						const table = document.querySelector("#plans .plans-table");
						return (
							column.left >= label.right - 1 &&
							column.right <= table.getBoundingClientRect().right + 1 &&
							Math.abs(table.scrollLeft - document.querySelector("#plans .plans-header-scroll").scrollLeft) <= 1
						);
					});
				};
				await page.locator("#plans").evaluate(el => {
					el.tabIndex = -1;
					el.focus({ preventScroll: true });
				});
				await page.keyboard.press("Tab");
				// Chromium also stops at the scrollable heading itself.
				if (!(await buttons.first().evaluate(el => el === document.activeElement))) await page.keyboard.press("Tab");
				await check(0);
				for (const index of [1, 2, 3]) {
					await page.keyboard.press("Tab");
					await check(index);
				}
				for (const index of [2, 1, 0]) {
					await page.keyboard.press("Shift+Tab");
					await check(index);
				}
				await page.context().close();
			}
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
	const only = process.env.VERIFY_ONLY && new RegExp(process.env.VERIFY_ONLY);
	if (only) queue.splice(0, queue.length, ...queue.filter(job => only.test(job.name)));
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
