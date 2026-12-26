/**
 * Utility functions for linkifying venue codes (R0, R1, R2, R3, lounge) in text
 */

/**
 * List of venue codes to detect and linkify
 */
const VENUE_CODES = ["R0", "R1", "R2", "R3", "lounge"];

/**
 * Linkifies venue codes in text by wrapping them in clickable links
 * @param text - The text to process
 * @returns HTML string with venue codes wrapped in links
 */
export function linkifyVenueCodes(text: string): string {
	if (!text) return text;

	let result = text;

	// Create a regex pattern that matches venue codes as whole words
	// This ensures we don't match R0 inside other words
	const venuePattern = `\\b(${VENUE_CODES.join("|")})\\b`;
	const regex = new RegExp(venuePattern, "gi");
	result = result.replace(regex, match => {
		return `<a href="#" class="venue-link" data-venue-code="${match.toUpperCase()}" onclick="event.preventDefault(); event.stopPropagation(); window.openVenueDetails && window.openVenueDetails('${match.toUpperCase()}');">${match}</a>`;
	});

	return result;
}

/**
 * Client-side function to open venue details popup and scroll to specific venue
 * This function should be attached to window object
 */
export function openVenueDetails(venueCode?: string) {
	// Close any currently open popup first
	if (window.popupCtrl) {
		// Find all open popups and close them
		const openPopups = document.querySelectorAll(".popup-bg.show");
		openPopups.forEach(popupBg => {
			const popup = popupBg.previousElementSibling as HTMLElement;
			if (popup && popup.id && popup.id !== "place-staff-popup") {
				window.popupCtrl(popup.id, "close", false, popupBg as HTMLElement);
			}
		});

		// Wait for close animation, then open the venue details popup
		const openDelay = openPopups.length > 0 ? 350 : 0;

		setTimeout(() => {
			// Open the place-staff popup
			window.popupCtrl("place-staff-popup", "open");

			// Wait for popup to open and DOM to update
			setTimeout(() => {
				// Find the venue details section
				const venueSection = document.querySelector("#venue-details-section");
				const placeSectionTitle = document.querySelector(".place-section-title");

				// Scroll to the place detail section title first
				if (placeSectionTitle) {
					placeSectionTitle.scrollIntoView({ behavior: "smooth", block: "start" });
				} else if (venueSection) {
					venueSection.scrollIntoView({ behavior: "smooth", block: "start" });
				}

				// If a specific venue code is provided, scroll to it
				if (venueCode) {
					setTimeout(() => {
						const venueElement = document.querySelector(`.venue[data-venue-code="${venueCode}"]`);
						if (venueElement) {
							// Scroll to the specific venue
							venueElement.scrollIntoView({ behavior: "smooth", block: "center" });
						}
					}, 400);
				}
			}, 150);
		}, openDelay);
	}
}

/** Turns the sheet's "see here" note about account audiences into a link to those statistics. */
export function linkifyAudienceNote(html: string): string {
	return html.replace(
		"帳號受眾分布詳見此",
		note => `<a href="#stat-popup" onclick="event.preventDefault(); event.stopPropagation(); window.openAudienceStats && window.openAudienceStats();">${note}</a>`
	);
}

/** Client-side function to switch from an item to the social media section of the statistics popup. */
export function openAudienceStats() {
	document.querySelectorAll(".popup-bg.show").forEach(popupBg => window.popupCtrl("", "close", false, popupBg));
	window.popupCtrl("stat-popup", "open");
	// Runs after the popup has been reset to its top. Layout offsets ignore the slide-up transition, unlike scrollIntoView.
	setTimeout(() => {
		const popupBg = document.querySelector<HTMLElement>("#stat-popup + .popup-bg");
		let top = -32;
		for (let el = document.getElementById("social-media-title"); el && el !== popupBg; el = el.offsetParent as HTMLElement | null) top += el.offsetTop;
		popupBg?.scrollTo({ top });
	}, 0);
}

// Export types for TypeScript
declare global {
	interface Window {
		openAudienceStats?: () => void;
		openVenueDetails?: (venueCode?: string) => void;
	}
}
