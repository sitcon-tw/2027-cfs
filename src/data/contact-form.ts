// Google Form that receives the sponsor inquiry form (#sponsor-form in
// src/components/section/Form.astro). See docs/contact-form.md.
//
// This is the 贊助洽談表單 the marketing team (行銷組) reuses every year, and its
// response notifications are set up on it. Do not replace it with a new form for
// each year. When editing the form's fields, update the IDs here (they are listed
// in the viewform page).
export const contactForm = {
	/** `https://docs.google.com/forms/d/e/<form id>/formResponse` */
	endpoint: "https://docs.google.com/forms/d/e/1FAIpQLSftAam5nJJQU925yOzuMoome-XY3MEs7idtbd56eqMDRrPKGw/formResponse",
	/** Google Form `entry.*` field IDs for each website field. */
	entries: {
		organization: "entry.1867519928",
		name: "entry.1660888396",
		contact: "entry.1209239304",
		message: "entry.65159086"
	},
	/** Shown when we cannot confirm the submission. */
	email: "contact@sitcon.org"
} as const;
