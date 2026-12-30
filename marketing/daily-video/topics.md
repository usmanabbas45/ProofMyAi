# Daily video topics

One 30-40 second vertical short per day. Each topic must show a real screen (use "width": 520 in shots.json for dense cards, and "crop" in spec.json to zoom into wide ones) from the app (demo project) and only claim what the product really does. Narrator is an AI voice, always labelled "AI voice" on screen; no AI face pretending to be a real person.

Mark a topic `[x] YYYY-MM-DD` when its video is made. Pick the first unchecked one.

- [x] 2026-12-20 Your own help pages disagree (30 vs 14 days), so your bot can't be right. Screens: conflict box, fix list.
- [x] 2026-12-21 n8n says "success" but processed zero orders. Same-time-last-week check: a quiet Sunday is fine, an empty Tuesday noon is not. Screens: /workflows, an incident.
- [x] 2026-12-22 Test records: send one known record through the workflow, alert if it never comes out. Screens: /workflows#test-records card (two sample records added to the demo DB before capture: one "Came through", one "Lost").
- [x] 2026-12-23 Your bot invented a discount code (STUDENT15) that doesn't exist. Screens: audit answer "made up", evidence quote.
- [x] 2026-12-24 "Stated as fact": a wrong answer said with total confidence is the dangerous kind. Screens: audit filter "Stated as fact".
- [x] 2026-12-25 Your returns page changed. ProofMyAI re-checks the last 7 days of answers against the new version. Screens: knowledge base article with re-check result (set pending_content on the demo returns article, capture, click "Update to v2", capture again).
- [x] 2026-12-26 An AI agent stuck in a loop on the same tool while reporting "success". Screens: /agents run demo-run-4 opened (before: click "demo-run-4"), loop incident.
- [x] 2026-12-27 Approve risky agent actions (refunds, emails) with one click. Screens: /approvals.
- [x] 2026-12-28 Customer data is masked before any AI check (emails, phones, cards). Screens: /settings #privacy of the new account's own project ("own": true, the demo has masking off), plus a sample message run through the real redactPII.
- [x] 2026-12-29 Agencies: a monthly accuracy report under your own agency's name. Screens: /value full page (set report_brand = 'Your Agency' on the demo project first; label the numbers as sample data).
- [x] 2026-12-30 The angry customer your bot never handed to a human. Screens: audit with "query": "?v=should_escalate", text "clearing your browser cache"; filter tabs.
- [ ] Google Sheet broke with #REF! and nobody noticed. Screens: /sheets.
- [ ] Your chatbot was down for 20 minutes at night. Screens: /uptime.
- [ ] Free n8n workflow checker, no signup. Screens: /tools/n8n-workflow-checker.
