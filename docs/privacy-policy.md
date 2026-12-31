# Privacy Policy Administration

The public policy is available at `/privacy-policy`. Its built-in wording documents the storefront behavior found in this repository. Authorized administrators can maintain business details, section overrides, the publication state, and revision history from **Admin → Privacy Policy**.

## Initial setup

1. Apply `database/migrations/privacy_policy.sql` to the Supabase project used by both backends.
2. Deploy the customer and admin backends and frontends.
3. Configure `NEXT_PUBLIC_CUSTOMER_API_URL` or `NEXT_PUBLIC_APP_URLS_JSON` for the customer frontend so its server-rendered policy can load the public policy settings.
4. Configure `NEXT_PUBLIC_SITE_URL` for the customer and admin frontends to emit an absolute canonical URL and enable the admin's direct preview link.
5. In **Admin → Privacy Policy**, verify the legal business name, full registered address, privacy contact, grievance officer details, effective date, and last-updated date. Publish only after those details and the wording have been reviewed by the business and qualified Indian counsel.

The migration creates a single published settings row with only the brand and existing support contact details identified in the project. Legal identity, registered address, and grievance details remain blank and appear as confirmation placeholders until supplied.

## Editing and revisions

Administrators and managers who pass the existing admin API authorization can update the contact fields and enter plain-text replacement wording for individual sections. Leave a section's replacement blank to retain its built-in project-specific text. HTML is not accepted or rendered. Save the settings to publish or unpublish; the public route reflects the saved state. Each database write records the previous version (or initial version) in `privacy_policy_revisions`. The admin screen shows the newest 30 revisions; older rows remain in the database.

If policy settings cannot be fetched, the public route displays the built-in wording and a visible configuration warning. If the policy is explicitly unpublished, the route shows an unpublished notice and the configured privacy contact.

## Business and legal review checklist

- Replace all legal-entity, address, privacy-contact, grievance-officer, and effective-date placeholders.
- Confirm actual enabled third-party services, hosting locations, retention periods, and support channels.
- Confirm the commencement and applicability of the Digital Personal Data Protection Act, 2023, Digital Personal Data Protection Rules, 2025, Information Technology Act, 2000 and applicable rules, and Consumer Protection (E-Commerce) Rules, 2020 with qualified counsel.
- Keep optional marketing consent separate from account, payment, and order processing. No newsletter integration or optional marketing-consent control was found in the reviewed storefront.
- The existing contact form does not submit requests. Privacy requests should currently be sent to the configured privacy contact email.

This implementation is a technical starting point, not a compliance determination or legal advice.
