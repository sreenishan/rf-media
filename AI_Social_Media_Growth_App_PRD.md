# AI Social Media Growth & Revenue Platform
## Product Requirements Document (PRD) and Development Blueprint

**Working name:** Social Growth AI (placeholder)  
**Product:** A SaaS website/app that helps businesses and creators analyze, plan, create, schedule, publish, and improve social media content with AI.  
**Initial market hypothesis:** Small businesses, creators, freelancers, and small marketing teams.  
**Currency:** INR for initial pricing examples. Pricing, timelines, and revenue examples are hypotheses, not guarantees.

---

## 1. Vision and positioning

**Positioning:** “Your AI social media growth assistant: analyze, plan, publish, learn, and improve.”

The product should go beyond caption generation. Its core loop is:

**Audit → Strategy → Create → Schedule/Publish → Measure → Recommend → Improve**

Help users:
- Understand account and post performance.
- Build an audience-relevant content strategy.
- Create and edit content.
- Schedule and publish through supported official integrations.
- Estimate better posting windows from their own data.
- Grow authentic reach, engagement, leads, and sales.
- Measure outcomes and receive actionable recommendations.
- Reduce time and cost spent on social media management.

Never promise guaranteed followers, virality, or sales. Distinguish measured platform data from estimates.

## 2. Target customers

- Local businesses: clinics, salons, restaurants, gyms, retail, education providers.
- Small businesses and startups.
- Creators and personal brands.
- Freelancers and social media consultants.
- Small agencies managing multiple client accounts.

Typical customer needs:
- “Why is my account not growing?”
- “What should I post this week?”
- “When should I publish?”
- “How do I turn engagement into enquiries?”
- “Is my content working?”
- “Can I manage several accounts from one dashboard?”

Start with self-managed small businesses and creators. Add agency/white-label features after validating the core product.

## 3. Product principles

1. Authentic growth only: no fake followers, spam, mass-following, or deceptive engagement.
2. Human approval: AI content is editable; auto-publishing is opt-in.
3. Platform compliance: official APIs and approved integrations only.
4. Explain recommendations with evidence, limitations, and confidence.
5. Privacy by design and minimum permissions.
6. Prioritize useful workflows over excessive features.
7. Measure outcomes, and label incomplete attribution.

## 4. Product tiers

### Content Automation
- Brand profile and tone
- AI captions, hooks, ideas, and scripts
- Content calendar
- Drafts and approvals
- Scheduling/publishing where supported
- Basic analytics

### Growth Intelligence
Includes Content Automation, plus:
- Account/content audit
- Audience and engagement analysis
- Best-time-to-post estimates
- Content pillar recommendations
- Public competitor/content benchmarking where permitted
- Growth action plan
- Performance-based recommendations

### Revenue Intelligence
Includes Growth Intelligence, plus:
- Lead and campaign tracking
- CTA/offer recommendations
- Link-in-bio or campaign tracking
- UTM support
- Conversion reporting
- Team/client workspaces
- Advanced reports

Confirm API capabilities for each platform before committing to a feature.

## 5. Functional requirements

### 5.1 Authentication and onboarding
- Email/password and supported OAuth sign-in.
- Email verification, password reset, optional MFA.
- Create workspace; define business/category, audience, goals, language, tone, website, products/services, CTAs, and terms to avoid.
- Connect social accounts and explain requested permissions.
- Import available analytics and run an initial audit.
- Progressive onboarding; users can complete later.

### 5.2 Workspace and brand profile
Fields:
- Workspace/business name and category
- Website and optional location
- Target audience and goals (awareness, engagement, followers, leads, sales, retention)
- Brand voice and preferred languages
- Products/services and differentiators
- Offers and CTA preferences
- Words/topics to avoid
- Optional logo, colors, and brand assets
- Compliance notes/disclaimers

Use this profile as AI context; allow users to edit all generated output.

### 5.3 Social account connections
- Official OAuth/API integrations.
- Show platform, account type, permissions, connection state, and last sync.
- Re-authentication when access expires or is revoked.
- Multiple accounts where platform terms allow.
- Store platform identifiers, not passwords.
- Disconnect/revoke tokens and delete stored credentials.
- Explain unsupported analytics or publishing formats.

Platforms to evaluate: Instagram, Facebook Pages, LinkedIn, YouTube, TikTok, Pinterest, X. Their API access, publishing eligibility, permissions, and review requirements differ. Verify current official documentation.

### 5.4 Account and content audit
Analyze available data:
- Profile completeness, bio/value proposition, CTA, destination link
- Posting consistency and format mix
- Content pillars/topics
- Engagement and reach/impression trends
- Follower growth where available
- Audience activity where available
- Content performance outliers
- Brand consistency and accessibility basics
- Conversion path and offer clarity

Report:
- Summary, strengths, opportunities
- Evidence and metrics
- Recommended action, priority, effort, confidence
- Data coverage and unavailable metrics

If using an account score, expose its components and methodology. Do not treat it as definitive.

### 5.5 Content strategy and calendar
- Recommend content pillars based on goals, audience, category, and past results.
- Generate weekly/monthly plans.
- Each planned post has date/time, platform/account, pillar, objective, format, topic/hook, CTA, and status.
- Allow editing, approval, campaigns, and seasonal planning.
- Flag duplicate ideas and calendar gaps.

Example pillars: education, product/service explanation, customer proof, behind-the-scenes, offers, community.

### 5.6 AI content studio
Generate or assist with:
- Captions, hooks, short-video scripts, carousel outlines, headlines
- Hashtag and CTA suggestions
- Content repurposing and platform-specific variations
- Blog/email-to-social transformations
- Image-generation prompts (optional)
- Alt-text/accessibility suggestions where supported

Controls: platform, format, goal, audience, tone, language, length, CTA, and include/exclude terms.

Requirements:
- Editable output, draft saving, version history, partial regeneration.
- Meter AI usage.
- Do not invent testimonials, statistics, endorsements, or product claims.
- Flag regulated or unsupported claims for human review.
- Label AI-assisted content.

### 5.7 Media library
- Upload and organize images/videos/logos by folder, campaign, and tags.
- Preview assets and validate platform file limits, dimensions, aspect ratio, and formats.
- Show errors before scheduling.
- Support asset deletion and reasonable retention.
- Optional duplicate detection and usage history.

### 5.8 Calendar and publishing
Views: month, week, list.  
States: idea, draft, review, approved, scheduled, publishing, published, failed, cancelled.

Features:
- Filter by account, platform, campaign, pillar, and status.
- Reschedule and publish now where supported.
- Display timezone clearly.
- Approval flow for teams.
- Retry failed posts with explanation.
- Save platform post ID, URL, and publication history.
- Never claim a post was published if the platform did not confirm it.
- If direct publishing is unsupported, use a compliant reminder/export workflow.

Publishing must use official platform integrations. Queue jobs should be durable, idempotent, observable, and retry with backoff.

### 5.9 Best-time-to-post prediction
Use account-specific historical data when available:
- Post timestamps, reach/impressions, engagement, video views/watch time
- Audience activity windows
- Format, pillar, weekday, and account timezone

Method:
1. Normalize timestamps to account timezone.
2. Group by weekday/time window.
3. Compare a defined metric with minimum sample thresholds.
4. Separate formats when enough data exists.
5. Account for recency, sample size, and outliers.
6. Show recommended windows, alternatives, sample count, and confidence.
7. Update as new data arrives.

UI must explain “why this time.” If data is insufficient, show “not enough data yet.” Begin with transparent heuristics and evolve toward account-specific models. Do not claim false precision.

### 5.10 Analytics
Metrics where accessible:
- Posts published
- Reach/impressions
- Engagements and defined engagement rate
- Follower change
- Video views/watch time
- Profile visits and link clicks
- Leads/conversions if tracked

Views: workspace, account, post, campaign, date range, format, content pillar.

Requirements:
- Define formulas and platform-specific differences.
- Show source and last-sync time.
- Do not combine unlike metrics without labels.
- Distinguish platform-reported, calculated, and estimated data.
- Export CSV/PDF.
- Explain notable changes.

### 5.11 Growth coach
Generate prioritized, specific recommendations. Each has:
- Title and explanation
- Evidence/metrics
- Expected direction of impact (not a guarantee)
- Priority, effort, confidence
- Suggested next step
- Status: new, accepted, completed, dismissed

Examples: improve profile CTA, test a format, strengthen a proven pillar, rewrite a weak hook, test a high-performing time, add a lead-focused post. Avoid generic or repetitive advice.

### 5.12 Competitor/public insights
- User adds public handles or URLs.
- Analyze only permitted public data.
- Compare public cadence, visible themes, and engagement where available.
- Never imply access to private analytics or demographics.
- Timestamp results and explain limitations.
- Suggest topic gaps without copying competitor content.

### 5.13 Leads and revenue tracking
- Campaign link builder and UTM parameters.
- Compliant click tracking and optional CRM/lead form integration.
- Track campaign, post, CTA, clicks, leads, qualified leads, and sales/revenue where entered or integrated.
- Funnel: reach → clicks → leads → sales.
- Clearly state attribution limitations; do not claim causality without evidence.

### 5.14 Notifications
In-app/email initially; optional push later:
- Approval/rejection
- Published/failed
- Account reconnection
- Weekly report
- AI usage limit
- Billing status

### 5.15 Team/agency features (later)
- Workspace invitations and roles: owner, admin, editor, approver, analyst, client
- Account-level permissions
- Client workspaces, approvals, agency dashboard
- White-label reports and audit log

### 5.16 Billing
Illustrative price hypotheses:
- Starter: ₹499–₹799/month
- Growth: ₹1,499–₹2,499/month
- Agency: ₹4,999+/month
- Annual discounts and optional AI-credit add-ons

Validate prices with interviews and willingness-to-pay tests. Plans can differ by connected accounts, scheduled posts, AI limits, analytics history, seats, exports, and client workspaces.

Billing requirements: checkout, status, receipts, upgrade/downgrade, cancellation, failed-payment handling, usage limits, grace periods, and tax review.

## 6. Website/app screens

### Public website
- Landing page
- Features
- Use cases/industries
- Pricing
- Demo/sample report
- FAQ
- Sign up/sign in
- Privacy policy, terms, data disclosures
- Contact/support

### Authenticated app
- Onboarding
- Workspace dashboard
- Account connections
- Account audit
- Growth action plan
- Content strategy
- AI content studio
- Media library
- Content calendar
- Post editor/preview
- Publishing queue/history
- Analytics overview and post analytics
- Best-time insights
- Competitor insights
- Campaigns and links
- Leads/revenue
- Reports
- Team/approvals
- Billing/usage
- Notifications/settings
- Help/support

### Dashboard layout
Top metrics: connected accounts, posts published, reach/impressions, engagement rate, follower change, clicks/leads if enabled.

Sections: next best actions, upcoming content, performance trend, best-time recommendations, recent post results, account warnings. Keep it compact, responsive, and action-oriented.

## 7. User journeys

### Solo business owner
Sign up → brand profile → connect account → audit → action plan → 7-day plan → edit/approve → schedule → review weekly analytics → apply recommendations.

### Content workflow
Select account/platform → choose goal/pillar/format/tone → generate → edit → add media → preview → save/approve → schedule/publish → review results.

### Agency
Create agency workspace → add client workspaces → authorize client accounts → assign roles → create content → obtain approval → publish → report/export.

## 8. Suggested technical architecture

This is a suggested baseline; adapt to the existing repository and team.

### Frontend
- React + TypeScript
- Vite or Next.js
- Accessible responsive component system
- Schema-based form validation
- Query/cache layer for server state
- Charts library
- Separate UI state from server state

### Backend
MVP options: Supabase (PostgreSQL, Auth, Storage, RLS) or a dedicated backend with PostgreSQL.

Server-side services:
- OAuth exchange/refresh
- Social API calls
- Publishing jobs
- Analytics sync
- AI provider calls
- Billing webhooks
- Authorization and audit logs

Never expose social tokens, AI keys, or payment secrets in browser code.

### Background jobs
Use durable queues for scheduled publishing, analytics sync, retries, reports, token refresh, and webhook processing. Jobs must be idempotent, observable, and retry with backoff.

### Storage and AI
- PostgreSQL application data
- Object storage for user media/reports
- Encrypted secret storage for OAuth tokens
- Provider-agnostic AI service
- Versioned prompts and schema-validated structured output
- Brand context, usage metering, cost controls, and safety checks
- Avoid unnecessary sensitive data in logs

### Deployment
- Separate local, staging, and production
- Separate databases and OAuth apps where required
- CI checks, migrations, rollback plan
- Error/performance monitoring
- Backups and restore tests
- Feature flags for unverified integrations

## 9. Initial data model

Use UUIDs, timestamps, and workspace-based tenant isolation. Finalize names/types during implementation.

- `users`: id, email, display_name, created_at, updated_at
- `workspaces`: id, name, owner_user_id, plan_id, timestamps
- `workspace_members`: id, workspace_id, user_id, role, status, created_at
- `brand_profiles`: id, workspace_id, business_name, category, website, audience_description, goals JSON, tone, languages JSON, products_services JSON, avoid_terms JSON, brand_assets JSON, updated_at
- `social_accounts`: id, workspace_id, platform, platform_account_id, username, account_type, connection_status, granted_scopes JSON, encrypted_access_token, encrypted_refresh_token, token_expires_at, last_sync_at, timestamps
- `content_pillars`: id, workspace_id, name, description, objective, active, created_at
- `content_items`: id, workspace_id, social_account_id, campaign_id, content_pillar_id, title, caption, media_asset_ids JSON, format, platform_payload JSON, status, scheduled_at, published_at, platform_post_id, published_url, created_by, approved_by, timestamps
- `content_versions`: id, content_item_id, version_number, content_snapshot JSON, created_by, created_at
- `media_assets`: id, workspace_id, storage_path, file_name, mime_type, size_bytes, width, height, duration_seconds, tags JSON, created_by, created_at
- `analytics_snapshots`: id, workspace_id, social_account_id, content_item_id, metric_name, metric_value, metric_unit, period_start, period_end, source, fetched_at
- `audit_reports`: id, workspace_id, social_account_id, report_json, score_components JSON, data_coverage JSON, generated_at
- `recommendations`: id, workspace_id, social_account_id, title, description, evidence_json, priority, effort, confidence, status, created_at, completed_at
- `campaigns`: id, workspace_id, name, objective, start_date, end_date, status, created_at
- `tracked_links`: id, workspace_id, campaign_id, content_item_id, destination_url, tracking_code, utm_parameters JSON, created_at
- `leads`: id, workspace_id, campaign_id, tracked_link_id, source, status, value_amount, currency, created_at
- `subscriptions`: id, workspace_id, provider, provider_customer_id, provider_subscription_id, plan_id, status, current_period_start, current_period_end, timestamps
- `usage_events`: id, workspace_id, user_id, event_type, quantity, metadata JSON, occurred_at
- `notifications`: id, workspace_id, user_id, type, payload JSON, read_at, created_at
- `audit_logs`: id, workspace_id, actor_user_id, action, resource_type, resource_id, metadata JSON, created_at

Database controls: enforce tenant isolation with RLS or equivalent, index workspace/account/status/time fields, encrypt sensitive values, and define retention/deletion.

## 10. API/service boundaries

Illustrative REST endpoints:
- `GET/POST /api/workspaces`
- `GET/PUT /api/workspaces/:id/brand`
- `GET /api/social-accounts`
- `POST /api/social-accounts/:platform/connect`
- `GET /api/social-accounts/:id/status`
- `POST /api/social-accounts/:id/sync`
- `DELETE /api/social-accounts/:id`
- `POST /api/audits`
- `GET /api/audits/:id`
- `GET /api/recommendations`
- `PATCH /api/recommendations/:id`
- `POST /api/content/generate`
- `GET/POST /api/content`
- `GET/PATCH /api/content/:id`
- `POST /api/content/:id/approve`
- `POST /api/content/:id/schedule`
- `POST /api/content/:id/publish`
- `POST /api/content/:id/cancel`
- `GET /api/analytics/overview`
- `GET /api/analytics/accounts/:id`
- `GET /api/analytics/posts/:id`
- `GET /api/analytics/best-time`
- `POST /api/reports`
- `GET /api/reports/:id`
- `GET /api/billing/usage`
- `POST /api/billing/checkout`
- `POST /api/billing/webhook`

Every endpoint must validate authentication, workspace membership, role permissions, input schema, rate limits, and tenant ownership.

## 11. AI generation and quality

Provide model context:
- Brand profile, audience, goal, platform, format, pillar, tone, language, CTA, prohibited terms, approved examples, and user instructions.

Structured output fields can include:
- hook
- caption
- script
- CTA
- hashtags
- accessibility_text
- rationale
- platform_notes
- review_flags

Validate output schemas. Check relevance, brand voice, CTA clarity, unsupported claims, repetition, platform constraints, and need for human review. Allow partial regeneration and editing.

## 12. Security, privacy, and compliance

- Review applicable privacy/data-protection requirements, including India requirements, with qualified counsel.
- Publish privacy policy, terms, retention, and deletion practices.
- Use OAuth and least-privilege scopes.
- Encrypt tokens in transit and at rest; never store social passwords.
- Enforce workspace/role access.
- Secure secrets and validate webhooks/payment callbacks.
- Rate-limit and prevent abuse.
- Avoid secrets in logs.
- Provide disconnect, export, and deletion.
- Do not use customer content to train third-party models unless clearly disclosed and consented.
- Review platform developer policies before launching integrations.

## 13. Non-functional requirements

- Responsive desktop/tablet/mobile web UI.
- Accessibility and keyboard navigation.
- Clear loading, empty, error, and retry states.
- Pagination for large datasets.
- Background sync that does not block UI.
- Monitor latency, job failures, publish failures, and AI costs.
- Automated tests for critical paths.
- Export/deletion support.
- Configurable platform limits rather than hard-coded assumptions.

## 14. MVP scope

### Must-have
1. Authentication and workspaces.
2. Brand profile.
3. One or two social integrations selected after API feasibility review.
4. Account connection status.
5. Basic audit.
6. Editable AI content generation.
7. Drafts and content calendar.
8. Scheduling/publishing for supported formats.
9. Basic analytics.
10. Transparent best-time recommendations.
11. Weekly action recommendations.
12. Pilot/billing and usage controls.
13. Privacy, disconnect, and deletion workflows.
14. Staging and production environments.

### Defer
- All platforms at once
- Unreviewed autonomous posting
- Guaranteed growth claims
- Private competitor analytics
- Complex CRM/attribution
- White-label agency suite
- Native apps before validating responsive web
- Large-scale AI video generation before cost/quality testing

## 15. Roadmap

### Phase 0 — Discovery (1–2 weeks; estimate)
- Interview 15–25 potential users.
- Learn current tools, spend, pain points, and platform priorities.
- Verify API feasibility and publishing requirements.
- Test willingness to pay.
- Select one segment and prototype.

### Phase 1 — MVP (6–10 weeks; estimate)
- Auth/workspaces/brand profile
- Selected social OAuth
- Audit
- AI content studio
- Draft/calendar
- Publishing queue
- Basic analytics and best-time insights
- Pilot billing/usage
- Staging, monitoring, and tests

### Phase 2 — Growth Intelligence
- Better recommendations and content pillar analytics
- Campaigns, reports, public insights, weekly digest
- Additional integrations

### Phase 3 — Revenue Intelligence
- UTM/link tracking, leads, CRM integrations
- Conversion reporting, campaign ROI
- Team approvals and agency workspaces

### Phase 4 — Scale
- White-label reports, advanced roles, more platforms
- Native mobile apps if validated
- Advanced prediction models, localization, multi-currency

## 16. Acceptance criteria

### Authentication
- User can register, verify, sign in, reset password, and sign out.
- Cross-workspace access is denied.

### Social accounts
- OAuth only stores authorized tokens.
- Expired/revoked access is detected.
- Disconnect invalidates/removes stored credentials.

### AI content
- Generate, edit, save, and retrieve drafts.
- Brand profile and format are respected.
- Unsupported claims are flagged.
- Usage limits are enforced.

### Publishing
- Correct timezone is used.
- Retries cannot publish duplicates.
- Unsupported formats are blocked or routed to compliant reminder workflow.
- Failures show an explanation and retry path.

### Analytics and predictions
- Source and sync timestamp are shown.
- Formulas and periods are clear.
- Missing metrics are not fabricated.
- Best-time insights show sample count/confidence and an insufficient-data state.

### Billing
- Webhooks are authenticated and idempotent.
- Subscription state controls access.
- Cancellation and payment failure are tested.

## 17. Business model and metrics

Revenue options:
- Monthly/annual subscriptions
- AI-credit add-ons
- Premium analytics and reports
- Agency/client workspace plans
- White-label reporting
- Optional setup or strategy services
- Transparent partner/referral revenue

Illustrative gross subscription arithmetic (not a forecast; excludes costs, taxes, fees, churn, refunds):
- 100 customers × ₹999/month = ₹99,900/month
- 300 customers × ₹1,499/month = ₹4,49,700/month
- 1,000 customers × ₹1,499/month = ₹14,99,000/month

Metrics:
- Visitor-to-signup conversion
- Signup-to-account-connect conversion
- Activation: first audit plus first draft/scheduled post
- Weekly active workspaces
- Posts created/published
- Recommendation completion
- Trial-to-paid conversion
- MRR and average revenue/workspace
- Gross margin, CAC, churn, retention
- Support load
- Publishing success rate
- AI cost per active workspace

## 18. Go-to-market

1. Pick one initial segment.
2. Recruit 10–20 design partners.
3. Run a guided pilot in exchange for structured feedback.
4. Demonstrate a real audit and a 7-day content plan.
5. Publish educational content and practical examples.
6. Partner with freelancers, small agencies, and business communities.
7. Introduce referrals after retention is proven.
8. Use case studies only with permission and verifiable metrics.
9. Avoid “guaranteed viral growth” or “guaranteed sales” claims.

Suggested landing-page statement:
“Understand what works, plan better content, publish consistently, and turn social media activity into measurable business outcomes—with AI assistance.”

## 19. Risks and mitigations

| Risk | Mitigation |
|---|---|
| API limits or policy changes | Verify early; official APIs; platform adapters |
| Generic AI output | Brand context, performance feedback, editing |
| Unrealistic growth expectations | Transparent evidence; no guarantees |
| High AI/infrastructure cost | Usage limits, model routing, cost monitoring |
| Low retention | Weekly action plans and measurable workflows |
| Publishing failures | Durable queue, idempotency, retries, alerts |
| Security/privacy incident | Least privilege, encryption, tenant isolation |
| Incomplete competitor data | Public-data labels and limitations |
| Attribution uncertainty | UTM tracking and clear caveats |

## 20. Instructions for an AI coding agent

Treat this file as the product source of truth.

Before coding:
1. Inspect the repository, framework, routes, components, auth, database, and deployment.
2. Preserve working infrastructure; do not rewrite without reason.
3. Produce an implementation plan and list dependencies.
4. Verify official platform API documentation and feasibility.
5. Identify security, privacy, and tenant-isolation requirements.
6. Implement one end-to-end journey at a time.

During development:
- Use typed models and schema validation.
- Keep secrets server-side.
- Add migrations and tests.
- Implement loading, empty, success, and error states.
- Use demo data only in development/staging.
- Feature-flag unverified integrations.
- Document assumptions and API limitations.

Before marking complete:
- Run unit, integration, and end-to-end tests.
- Test desktop/mobile layouts and permission boundaries.
- Verify retry and error paths.
- Confirm metric formulas, sources, and timestamps.
- Verify staging before production.
- Report changed files, migrations, tests, limitations, and manual verification steps.

Do not claim an integration, publication, metric, or prediction works until it has been tested in the relevant platform and environment.

## 21. Immediate next steps

1. Choose the initial customer segment.
2. Choose the first platform based on demand and API feasibility.
3. Validate with interviews and prototype testing.
4. Finalize MVP and plan limits.
5. Set up repository and staging.
6. Build onboarding → account connection → audit → content draft → scheduling → analytics.
7. Pilot and measure activation, retention, and willingness to pay.
8. Expand after repeat usage is demonstrated.

---

**Disclaimer:** This is a development blueprint, not legal, tax, or platform-policy advice. Confirm current platform API rules, privacy requirements, payment rules, and applicable laws before launch. Pricing, timelines, and revenue examples are illustrative and must be validated.
