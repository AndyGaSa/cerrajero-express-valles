# García Llaves · Min-UI design and copy principles

Keep the interface compact, clear, and focused on the user’s immediate task. Preserve accepted geometry, hierarchy, and content unless a change is required. Reuse existing UI primitives and patterns. Keep controls close to the content they affect. Show the effective state clearly.

Use concise labels and direct instructions. Prefer verbs over nouns. Use one consistent term for each concept. State what happened and what the user should do next. Avoid marketing language, vague claims, unnecessary explanation, and rotating synonyms. Every sentence should make one clear claim.

Design for real product use. Inspect the existing surface, states, and widths before changing it. Verify the result in the relevant workflow and report visual checks honestly.

## Site conventions

- Keep the phone number and WhatsApp visible. Use native links for both, including when JavaScript fails. Ask for the municipality and problem before the exact address.
- Keep service coverage and availability explicit. Never infer guaranteed arrival times, prices or reviews.
- Reuse the shared CSS in assets/styles.css. The spacing scale follows the 4px base and semantic radius roles from Meta Astryx (@astryxdesign/core 0.7.31). The site uses native HTML controls and has no React runtime.
- Use .btn-cta for calls and .btn-whatsapp for messages. Keep header controls at 44px and primary actions at least 48px tall. Keep visible keyboard focus and respect reduced motion.
- Use aria-current for the selected language and page. Browser preference may affect ordering only. Only one header panel may be open. Escape restores focus to its trigger.
- Check 320, 390, 960 and 1366px. Test opening and closing menus, changing language, following a service link and checking both contact destinations without starting a call or sending a message. Recheck the 960px breakpoint while a menu is open.
