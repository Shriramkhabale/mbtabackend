# MB Mitra Jobs

MB Mitra Jobs is a verified-listing module within MB Mitra One. It uses the existing retailer accounts and signed session tokens; it does not create separate user credentials.

## Manual jobs and publication

Jobs are stored in the `Job` collection. Admins create drafts, submit them for verification, approve/reject them, and publish approved records as a separate action. Retailer APIs return only published jobs whose official last date has not passed. Edits to published records return them to verification. Expiry and manual close/extension actions are recorded in `JobAuditLog`.

The admin API is under `/api/mb-mitra-jobs/admin`. Retailers can select Admin-entered jobs or published FreeJobAlert RSS jobs from `/api/mb-mitra-jobs`; the retailer page also has a separate live SarkariMap option backed by `/api/job-updates/jobs`. SarkariMap uses the server-side `SarkariMap_API` key and returns only open provider listings.

Staff permissions are granular: `jobs.view`, `jobs.create`, `jobs.edit`, `jobs.verify`, `jobs.publish`, `jobs.extend`, `jobs.close`, `jobs.sources`, and `jobs.settings`. The `jobs.manage` permission grants the full Jobs capability set; the `jobs` parent marker only groups the staff permissions in the admin UI. Admins authenticated as `admin` have full access. Staff receive a signed `staff`-role token—not an `admin`-role token—so this Jobs integration does not grant access to existing admin-only APIs. The Jobs API rechecks that staff account and its current permissions.

## RSS source requirements

RSS sources are disabled unless an admin confirms permission. The default interval is 60 minutes. Feed import stores the title, short summary, article link, and publication date. An additional, separate source setting is required before reading FreeJobAlert article pages for structured factual fields such as category, organization/department, vacancies, state, eligibility, age, fee, dates, and official notice/application links. Full article text and images are not copied. New feed entries are persisted as `pending_verification`, use the source article URL as provenance, and are never verified or published automatically. Admins must check all extracted facts and links against the official notice before approval.

The feed permission and the article-details permission are confirmed separately in RSS source settings. Article-page requests are limited to the validated feed host, use pinned public DNS, do not follow redirects, and have response-size and timeout limits. A third-party scraper/API link is not treated as authorization to fetch source data.

Feed and article-page failures are recorded in `JobIngestionRunLog`; duplicate source/title fingerprints are ignored. If a details request fails, the job remains queued and the next source check can retry it. Existing pending RSS entries with missing details are enriched during the next check without replacing non-empty admin-entered values. Requests require HTTPS, reject redirects, cap response size, resolve hosts to public IP addresses, and pin the validated host address.

To enable FreeJobAlert listings, an admin must add `https://www.freejobalert.com/feed/` under the RSS sources tab, confirm the permitted feed use, and enable the source. To fetch article-page job facts, the admin must separately confirm that permission and select **Check now** (or wait for the next scheduled poll). Imported items enter the verification queue and appear to retailers only after an admin verifies and publishes them. The retailer source selector separates those published entries from manually entered jobs.

## Scheduled processing and operations

After MongoDB connects, the backend starts an in-process scheduler. It checks due RSS sources once per minute, expires published listings every 15 minutes, and runs configured last-date reminders every 15 minutes. Expiry and reminder dispatch are idempotent. If the service is deployed with multiple backend replicas, use a shared worker/lease strategy or run the scheduler in a single designated worker process.

The RSS and expiry workers require no additional secrets. The existing `JWT_KEY` must be configured for signed admin/staff and retailer sessions. SarkariMap calls use `SarkariMap_API` from the backend environment; keep this key server-side.

Feed execution and failure metrics are available to authorized Jobs admins in the RSS source manager. Configure automated MongoDB backups and production alerting through the hosting/database provider; this code does not perform infrastructure-level backups.

## API outline

- `GET /api/mb-mitra-jobs` — published jobs with text, qualification, state, department, category, last-date, and bookmark filters.
- `GET /api/mb-mitra-jobs?source=admin|freejobalert` — published, active jobs limited to the selected local source.
- `GET /api/job-updates/jobs` — open SarkariMap jobs using the server-configured API key.
- `GET /api/mb-mitra-jobs/:id` — published job details.
- `PUT|DELETE /api/mb-mitra-jobs/:id/bookmark` and `GET /api/mb-mitra-jobs/bookmarks` — retailer bookmarks.
- `/api/mb-mitra-jobs/admin/jobs` — draft, review, verification, publication, close, extension, and audit history.
- `/api/mb-mitra-jobs/admin/sources` — authorized RSS source management and manual source checks.
- `/api/mb-mitra-jobs/admin/runs` — recent feed-run records.
- `/api/mb-mitra-jobs/admin/settings` — job alert and last-date reminder settings.
