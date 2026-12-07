# Email and reminder scenarios

Backend email jobs run in the backend service. Reminder and retry schedulers check approximately once per minute. Immediate notifications are triggered by the corresponding user action; queued notifications are retried by the scheduler.

## Reminder cycles

All date gates below use the current date in **Asia/Kolkata (IST)**. A reminder is eligible **on its due date** (`today >= due_date`) and remains eligible after that date until its cycle stops. Repeat timestamps are stored and compared in UTC.

| Email | Recipient and start condition | Repeat and stop condition |
| --- | --- | --- |
| RACM submission reminder | Process owner, or assigned coordinator for coordinator-assigned RACMs. Starts on `control_forms.due_date` while the RACM is active and still awaiting submission. | Uses the RACM's Daily, Weekly, or Monthly frequency (1, 7, or 30 days). With `REMINDER_FINAL_AFTER=3`, three regular reminders are followed by a final reminder. The final reminder closes this cycle. Bulk due-date updates and approver rejection reset the cycle. |
| Ineffective RACM reminder | Process owner, or assigned coordinator for coordinator-assigned RACMs. Starts on `ineffective_due_date` while the approved RACM is Not Effective and is awaiting an owner response/resubmission. | Repeats every `INEFFECTIVE_REMINDER_INTERVAL_DAYS` (currently 2 days). With the automatic-failure schema installed, three regular reminders are followed by a final reminder, which closes the cycle. An approved response stops this reminder; a rejected response resets its due date and reminder cycle. Without the schema, the final-reminder tracking is unavailable and this reminder can continue indefinitely. |
| Pending RACM approval reminder | Assigned approver. Starts on `approver_due_date` while status is `sent for approval`. This also covers a no-submission/no-further-submission declaration awaiting the approver's conclusion. | Repeats every `APPROVER_REMINDER_INTERVAL_DAYS` (currently 2 days). There is no final reminder limit; it stops when the RACM leaves `sent for approval`, normally after the approver records a conclusion. |
| Mitigation/compensatory response review reminder | Assigned approver. Starts on `deficiency_review_due_date` while a submitted response is `submitted_for_review` and no no-further-submission declaration is active. | Repeats every `DEFICIENCY_REVIEW_REMINDER_INTERVAL_DAYS` (currently 2 days). There is no final reminder limit; it stops when the response leaves `submitted_for_review`. |

### Due dates and final reminders

- Normal submission reminders use the RACM's `due_date`; the first can be sent on that date. The frequency is read from the RACM, not from an environment variable. A blank or unrecognized frequency currently falls back to daily.
- When a RACM is sent for approval, `approver_due_date` is set to IST today plus `APPROVER_DUE_DAYS` (currently 3 days). The first approver reminder can be sent on that due date.
- When a RACM is marked Not Effective, `ineffective_due_date` is set to IST today plus `INEFFECTIVE_DUE_DAYS` (currently 2 days). The first owner reminder can be sent on that due date.
- When a mitigation/compensatory response is submitted, `deficiency_review_due_date` is set to IST today plus `DEFICIENCY_REVIEW_DUE_DAYS` (currently 2 days). The first approver review reminder can be sent on that date.
- `REMINDER_FINAL_AFTER=3` means three regular messages, then the next eligible message is final. The final message is counted separately and is sent only after a successful normal reminder send.
- After a final submission or ineffective reminder, the cycle is closed. If the automatic-failure schema is installed, no submission or no-further-submission declaration within `RACM_AUTO_FAIL_AFTER_FINAL_REMINDER_DAYS` (currently 1 day) causes the RACM to become Failed/read-only. The automatic-failure worker checks about once per minute. A no-further-submission declaration prevents automatic failure but still requires an approver conclusion.
- A normal RACM rejection resets its submission reminder count and final marker. A Not Effective decision starts the separate ineffective-response cycle. An approver's rejection of a mitigation/compensatory response resets that ineffective cycle with a new due date.

### Retry and stop details

- Process-owner reminders stop for inactive RACMs, closed design conclusions, RACMs awaiting approver review, or RACMs with a no-further-submission declaration. Not Effective owner work uses its separate reminder cycle.
- If the submission reminder recipient address is invalid, the next trigger is moved forward but the send count is not increased. A failed mail send is retried on the next scheduler pass.
- An invalid approver address advances its reminder timestamp by the configured interval before another attempt. An invalid ineffective-reminder address is currently retried on each scheduler pass without incrementing the send count.
- A failed send for approver, ineffective, or deficiency-review reminders does not advance its timestamp, so it is retried on the next scheduler pass.
- All scheduled email jobs run through one shared PostgreSQL advisory lock, so two backend instances cannot process separate email jobs at the same time. A process-local FIFO also prevents overlapping job runs and skips duplicate ticks for a job that is already queued or running.
- Every SMTP send makes an initial attempt plus three retries, with 1-, 2-, and 4-second retry delays. Emails are serialized across backend instances and held for a five-second cooldown before the caller proceeds to the next email. A send that still fails remains pending for the job's next scheduler pass.
- Coordinator-facing work is queued before process-owner notifications. For coordinator-assigned RACMs, approval/rejection notices and submission/ineffective reminders go to the assigned coordinator first, then fall back to a valid process-owner address if the coordinator address is missing or invalid. Coordinator-assigned records are processed before unassigned records in the submission and ineffective reminder cycles.
- Action-triggered notices without a persisted pending/sent flag (for example, forgot-password, RACM decision, and some deficiency-response notices) receive the same SMTP retries but are not automatically re-enqueued after all attempts fail. Durable retries for those events require a database outbox.

## Other email scenarios

| Scenario | Trigger and recipient | Content / behavior |
| --- | --- | --- |
| New account welcome | Sent on account creation; pending sends are retried by a one-minute job. | Role-specific login credentials and portal link. Welcome messages do not include a video URL. |
| Forgot password | User requests a password reset; sent immediately to the account email. | Temporary password. The email currently does not include a sign-in URL. |
| RACM activated | A process-owner RACM becomes active; a one-minute job sends once to its owner. | Business process, due date, and RACM link. Default messages also include control number, unit, and financial year. Company coordinators can configure the message per unit with template variables. |
| RACM deactivated | A process-owner RACM becomes inactive; a one-minute job sends to its owner. | Control number, process, sub-process, unit, financial year, and description when available. |
| RACM sent for approval | Triggered by submission; sent to the assigned approver. | Business process, financial year, submitter, approver due date, and RACM link. |
| RACM approved or rejected | Triggered by the approver decision; sent to the process owner, or the assigned coordinator for coordinator-assigned RACMs. | Conclusion or rejection reason, business process, financial year, and RACM link. Not Effective decisions explain the required response; a closed declaration says the cycle is closed. |
| No submission / no further submission declaration | Triggered by the declaration; sent to the approver. | Declaration type, declarer, RACM business process and financial year, optional comment, and a prompt to record a conclusion. |
| Mitigation/compensatory response submitted | Triggered by submission; sent to the approver. | Response type, submitter, and response details. |
| Mitigation/compensatory response reviewed | Triggered by approver review; sent to the response submitter, with the counterpart and configured communication-matrix recipients copied. | Decision, approver comment, RACM details, and a resubmission instruction when rejected. |
| RACM change request | A pending request notifies the coordinator; after review, the requester receives the outcome. A one-minute job retries queued notifications. | Request ID, RACM details, unit name, number of requested/approved/rejected fields, reason or coordinator comment, and RACM link. |
| Account removal | Triggered when a coordinator removes an account. | Notice that the account was removed. |
| Website issue / suggestion | Triggered by the user submitting a query. | Submitter email and explanation are sent to the site-admin query queue. |

## Content audit notes

- The submission reminder query previously omitted `control_forms.financial_year`, causing the shared RACM details formatter to show `N/A`. It now selects the control's financial year.
- Approver and deficiency-review reminders previously omitted company/unit IDs from their query rows, so configured communication-matrix CC recipients could not be resolved. Both fields are now selected.
- Coordinator-assigned ineffective reminders now route to the assigned coordinator even if the RACM also retains a process-owner email.
- Deficiency-review and deficiency-response emails now include the RACM's business process, financial year, and control number. Inactive notices now pass through the unit, financial year, control number, sub-process, and description already present in the query.
- Change-request notifications now show the unit's display name when available instead of only its internal unit ID.
- Welcome emails no longer include a role-specific manual-video URL. They use `FRONTEND_URL` as a fallback for the portal address; a shared video URL can be added when provided.
- Unit-role reassignment no longer sends a separate notification email. New account creation still sends its role-specific welcome email.
- Existing saved coordinator email templates remain under the coordinator's control. The editor supports `controlNumber`, `unitName`, and `financialYear`; saved templates must include those variables if the coordinator wants them displayed.
- All application email paths use the shared SMTP sender, so action-triggered messages follow the same retry, one-at-a-time, and cooldown rules as reminders.
